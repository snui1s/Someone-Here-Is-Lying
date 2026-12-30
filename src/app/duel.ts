import { readFacts } from '../brain/facts.ts'
import { bitesOn, calledOut, doubtersOfSave } from '../brain/lures.ts'
import { SHARP } from '../brain/personality.ts'
import { clashesBetween, STING, type Clash } from '../brain/rival.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { PlayerId, PublicEvent, SpeechIntent } from '../engine/types.ts'
import type { PlayedGame } from '../sim/play.ts'

/**
 * One line of a duel, and what was behind it. `press` is the bad cop's part. `turn` puts the trap in front of somebody else, and `see` is said to whoever did that. The last five belong to plans that run
 * overnight: what gave the idea, blaming someone for a death, falling for that, coming back to a word left behind, and turning it on whoever left it. `counter` is also said to whoever saw through a trap, and `parry` is what they make of that. `pick` is a name given because one of two had to be.
 */
export interface Beat {
  readonly player: PlayerId
  readonly move: 'set' | 'smell' | 'bite' | 'spring' | 'press' | 'turn' | 'see' | 'spark' | 'push' | 'follow' | 'collect' | 'counter' | 'parry' | 'pick' | 'answer'
  readonly text: string
  readonly thought: string
  /** When it happened, for a plan that runs overnight. */
  readonly when?: { readonly day: number; readonly atNight: boolean }
}

/** A trap from beginning to end. Built from the thoughts behind the game, so nothing of it may be shown before the answer is in. */
export interface Duel {
  readonly day: number
  /** A name held back, a name thrown out, a save with the wrong name, two wolves playing good cop and bad cop, a kill to have someone blamed, a word left behind, words put in someone's mouth, a choice between two names, asking around before telling what one knows, or letting someone take credit for a while. */
  readonly kind: 'withheld' | 'floated' | 'saved' | 'cops' | 'framed' | 'word' | 'quote' | 'choice' | 'sounding' | 'thief'
  readonly by: PlayerId
  /** Whose name was used, if anyone's. */
  readonly about: PlayerId | null
  readonly beats: readonly Beat[]
  readonly ending:
    /** `out` tells whether the table voted them out the same day, and `pushedBy` who had turned it on them. */
    | { readonly how: 'sprung'; readonly target: PlayerId; readonly wolf: boolean; readonly out: boolean; readonly pushedBy: PlayerId | null }
    /** Whoever laid it let `spared` go, and turned on the one who had pushed them. */
    | { readonly how: 'turned'; readonly target: PlayerId; readonly wolf: boolean; readonly out: boolean; readonly spared: PlayerId }
    /** Nobody jumped, and whoever laid it turned on the one who had seen through it. */
    | { readonly how: 'read'; readonly target: PlayerId; readonly wolf: boolean; readonly out: boolean }
    /** What became of words put in someone's mouth about `about`. `answer` is null when they never came to it. */
    | { readonly how: 'quoted'; readonly about: PlayerId; readonly answer: 'along' | 'corrected' | null; readonly wolf: boolean; readonly out: boolean }
    /** `wolves` are those among the two `names` who were. */
    | { readonly how: 'chosen'; readonly names: readonly [PlayerId, PlayerId]; readonly pick: PlayerId | null; readonly wolves: readonly PlayerId[]; readonly wolf: boolean }
    /** `target` tells whether `about` was a wolf, `wolf` whether the one asked was, and `knew` whether it was asked by a seer who then told what they had seen. */
    | { readonly how: 'sounded'; readonly about: PlayerId; readonly answer: 'for' | 'against' | 'nothing' | null; readonly knew: boolean; readonly wolf: boolean; readonly target: boolean }
    /** `told` is whether the real one came forward the same day. */
    | { readonly how: 'robbed'; readonly wolf: boolean; readonly told: boolean; readonly out: boolean }
    /** Somebody jumped, and nothing was made of it. */
    | { readonly how: 'missed' }
    | { readonly how: 'nobody' }
    /** Whoever laid it told the truth in the end, on that day. */
    | { readonly how: 'owned'; readonly day: number }
    | { readonly how: 'rescued'; readonly out: boolean }
    /** `caught` is a wolf who had pushed the blame and was voted out over it all. */
    | { readonly how: 'blamed'; readonly victim: PlayerId; readonly out: boolean; readonly caught: PlayerId | null }
    /** `died` is what became of whoever left the word, null when a vote or the end of the game came first. `out` is what the next vote did to the one they named, null when there was none. */
    | { readonly how: 'heeded'; readonly died: boolean | null; readonly wolf: boolean; readonly out: boolean | null }
}

type Speech = Extract<PublicEvent, { type: 'speech' }>
const aboutOf = (intent: SpeechIntent): PlayerId | null => (intent.type === 'side' ? intent.with : 'target' in intent ? intent.target : null)
const kindOf = (intent: SpeechIntent): Duel['kind'] =>
  intent.type === 'withhold' ? 'withheld' : intent.type === 'float' ? 'floated' : intent.type === 'claim_guard' ? 'saved' : 'cops'

const isReadBack = (i: SpeechIntent): i is Extract<SpeechIntent, { type: 'question' | 'accuse' }> => (i.type === 'question' || i.type === 'accuse') && i.reason.kind === 'read_bait'

export function duelsOf({ state, lines, thoughts }: PlayedGame): Duel[] {
  const facts = readFacts(publicGame(state))
  // Lines, their events and the thoughts behind them were recorded together, in the same order.
  const minds = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  const spoken = state.events.filter((e): e is Speech => e.type === 'speech').map((event, i) => ({ event, text: lines[i]!.text, mind: minds[i]! }))
  const wolf = (id: PlayerId) => isWolf(state.players[id]!.role)
  const wasVotedOut = (id: PlayerId, day: number) => state.events.some((e) => e.type === 'vote' && e.day === day && e.eliminated === id)

  return spoken.flatMap((set, at): Duel[] => {
    if (set.mind.ploy?.move !== 'set' || set.event.intent.type === 'bequeath' || set.event.intent.type === 'question') return []
    const { day, speaker: by, intent } = set.event
    const kind = kindOf(intent)
    const about = aboutOf(intent)
    const beat = ({ event, text, mind }: (typeof spoken)[number], move: Beat['move']): Beat => ({ player: event.speaker, move, text, thought: mind.text })
    if (kind === 'cops') {
      const bad = spoken.slice(0, at).findLast(({ event: e }) => e.day === day && e.speaker !== by && wolf(e.speaker) && (e.intent.type === 'accuse' || e.intent.type === 'press') && e.intent.target === about)
      const isPart = ({ event: e, mind }: (typeof spoken)[number]) => e.day === day && e.speaker === by && mind.ploy?.move === 'set' && aboutOf(e.intent) === about
      // A rescue and a word against the bad cop later on belong to one and the same act.
      if (!bad || spoken.slice(0, at).some(isPart)) return []
      const pair = [by, bad.event.speaker]
      const later = spoken.slice(at + 1).flatMap((line): Beat[] => {
        const { day: when, intent: i, speaker } = line.event
        // It takes the votes to see it, so whoever does may only say so the next day.
        const sees = when <= day + 1 && !pair.includes(speaker) && (i.type === 'question' || i.type === 'accuse') && i.reason.kind === 'double_act' && i.reason.day === day && i.reason.over === about && pair.includes(i.target) && pair.includes(i.reason.with)
        return isPart(line) ? [beat(line, 'set')] : sees ? [{ ...beat(line, 'see'), ...(when !== day && { when: { day: when, atNight: false } }) }] : []
      })
      return [{ day, kind, by, about, beats: [beat(bad, 'press'), beat(set, 'set'), ...later], ending: { how: 'rescued', out: wasVotedOut(about!, day) } }]
    }
    const bites = kind === 'saved' ? [] : bitesOn(facts, day)
    const jumped = new Set(kind === 'saved' ? doubtersOfSave(facts, by, day) : bites.map((b) => b.by))
    const rest = spoken.slice(at + 1).filter(({ event }) => event.day === day)
    const isJump = ({ event: { speaker, intent: i } }: (typeof spoken)[number]) =>
      jumped.has(speaker) &&
      (kind === 'floated' ? i.type === 'accuse' && i.target === about && i.reason.kind === 'gut'
        : kind === 'saved' ? (i.type === 'accuse' || i.type === 'question') && i.target === by && i.reason.kind === 'odd_save'
        : (i.type === 'deny' && (i.accuser === null || i.stung === true)) || (i.type === 'accuse' && i.target === by && i.reason.kind === 'withheld'))
    const seen = new Set<PlayerId>()
    /** Somebody turned this trap on another, or was told that they did. */
    const turnOf = (i: SpeechIntent): 'turn' | 'see' | null =>
      !('reason' in i) || !('by' in i.reason) || i.reason.by !== by ? null : i.type === 'question' && i.reason.kind === 'meant_you' ? 'turn' : calledOut(i) !== null ? 'see' : null
    const told = new Set<string>()
    const bitten = new Set<PlayerId>()
    /** Whoever was asked how they had seen through it. */
    let reader: PlayerId | null = null
    const beats = rest.flatMap((line): Beat[] => {
      const { speaker, intent: i } = line.event
      const turn = kind === 'saved' ? null : turnOf(i)
      if (turn !== null && !told.has(`${turn}${speaker}`)) {
        told.add(`${turn}${speaker}`)
        return [beat(line, turn)]
      }
      if (kind === 'withheld' && isReadBack(i) && speaker === by && !told.has('back')) {
        told.add('back')
        reader = i.target
        return [beat(line, 'counter')]
      }
      if (speaker === reader && !told.has('parry') && !isJump(line)) {
        told.add('parry')
        return [beat(line, 'parry')]
      }
      if (speaker === by) return i.type === 'spring' || i.type === 'unmask' || i.type === 'set_right' ? [beat(line, 'spring')] : []
      // Somebody may see through it and fall for it later all the same.
      if (seen.has(speaker) && !(isJump(line) && !bitten.has(speaker))) return []
      const move = isJump(line) ? 'bite' : line.mind.ploy?.move === 'smell' && line.mind.ploy.with === by ? 'smell' : null
      if (move === null) return []
      seen.add(speaker)
      if (move === 'bite') bitten.add(speaker)
      return [beat(line, move)]
    })
    const spring = rest.find(({ event }) => event.speaker === by && (event.intent.type === 'spring' || event.intent.type === 'unmask'))?.event.intent
    const owned = spoken.slice(at + 1).find(({ event }) => event.speaker === by && event.intent.type === 'set_right')
    const fateOf = (target: PlayerId) => ({ target, wolf: wolf(target), out: wasVotedOut(target, day) })
    const blamed = new Set(rest.flatMap(({ event }) => (event.speaker === by ? [calledOut(event.intent)] : [])))
    const spared = bites.find((b) => b.pushedBy !== null && blamed.has(b.pushedBy))
    const ending: Duel['ending'] =
      spring && 'target' in spring ? { how: 'sprung', ...fateOf(spring.target), pushedBy: bites.find((b) => b.by === spring.target)?.pushedBy ?? null }
      : spared ? { how: 'turned', ...fateOf(spared.pushedBy!), spared: spared.by }
      : owned && kind === 'saved' ? { how: 'owned', day: owned.event.day }
      : reader !== null && jumped.size === 0 ? { how: 'read', ...fateOf(reader) }
      : { how: jumped.size > 0 ? 'missed' : 'nobody' }
    return [{ day, kind, by, about, beats: [beat(set, 'set'), ...beats], ending }]
  })
}

/** Two people who would not let go of each other, and what they did, day by day. */
export interface Feud {
  readonly pair: readonly [PlayerId, PlayerId]
  readonly clashes: readonly Clash[]
}

/** The longest rivalry of the game, and the bitterest of those. It takes a sharp mind to keep one up, and a second day to call it one. */
export function feudOf({ state, personalities }: PlayedGame): Feud | null {
  if (state.mode === 'easy') return null
  const { said } = readFacts(publicGame(state))
  const daysOf = (clashes: readonly Clash[]) => new Set(clashes.map((clash) => clash.day)).size
  const pain = (clashes: readonly Clash[]) => clashes.reduce((sum, { how }) => sum + STING[how], 0)
  const feuds = state.players.flatMap(({ id: a, role }) =>
    state.players.flatMap(({ id: b, role: other }): Feud[] => {
      // Two wolves at each other's throats are only putting on a show.
      if (b <= a || (isWolf(role) && isWolf(other)) || Math.max(personalities[a]!.wit, personalities[b]!.wit) < SHARP) return []
      const clashes = clashesBetween(said, a, b, state.day + 1)
      return daysOf(clashes) > 1 ? [{ pair: [a, b], clashes }] : []
    }),
  )
  return feuds.sort((a, b) => daysOf(b.clashes) - daysOf(a.clashes) || pain(b.clashes) - pain(a.clashes))[0] ?? null
}
