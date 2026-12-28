import { readFacts } from '../brain/facts.ts'
import { bitesOn, doubtersOfSave } from '../brain/lures.ts'
import { SHARP } from '../brain/personality.ts'
import { clashesBetween, STING, type Clash } from '../brain/rival.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { PlayerId, PublicEvent, SpeechIntent } from '../engine/types.ts'
import type { PlayedGame } from '../sim/play.ts'

/**
 * One line of a duel, and what was behind it. `press` is the bad cop's part. The last five belong to plans that run
 * overnight: what gave the idea, blaming someone for a death, falling for that, coming back to a word left behind, and turning it on whoever left it.
 */
export interface Beat {
  readonly player: PlayerId
  readonly move: 'set' | 'smell' | 'bite' | 'spring' | 'press' | 'spark' | 'push' | 'follow' | 'collect' | 'counter'
  readonly text: string
  readonly thought: string
  /** When it happened, for a plan that runs overnight. */
  readonly when?: { readonly day: number; readonly atNight: boolean }
}

/** A trap from beginning to end. Built from the thoughts behind the game, so nothing of it may be shown before the answer is in. */
export interface Duel {
  readonly day: number
  /** A name held back, a name thrown out, a save with the wrong name, two wolves playing good cop and bad cop, a kill to have someone blamed, or a word left behind. */
  readonly kind: 'withheld' | 'floated' | 'saved' | 'cops' | 'framed' | 'word'
  readonly by: PlayerId
  /** Whose name was used, if anyone's. */
  readonly about: PlayerId | null
  readonly beats: readonly Beat[]
  readonly ending:
    /** `out` tells whether the table voted them out the same day. */
    | { readonly how: 'sprung'; readonly target: PlayerId; readonly wolf: boolean; readonly out: boolean }
    /** Somebody jumped, and nothing was made of it. */
    | { readonly how: 'missed' }
    | { readonly how: 'nobody' }
    | { readonly how: 'rescued'; readonly out: boolean }
    /** `caught` is a wolf who had pushed the blame and was voted out over it all. */
    | { readonly how: 'blamed'; readonly victim: PlayerId; readonly out: boolean; readonly caught: PlayerId | null }
    /** `died` is what became of whoever left the word, null when a vote or the end of the game came first. `out` is what the next vote did to the one they named, null when there was none. */
    | { readonly how: 'heeded'; readonly died: boolean | null; readonly wolf: boolean; readonly out: boolean | null }
}

type Speech = Extract<PublicEvent, { type: 'speech' }>
const kindOf = (intent: SpeechIntent): Duel['kind'] =>
  intent.type === 'withhold' ? 'withheld' : intent.type === 'float' ? 'floated' : intent.type === 'claim_guard' ? 'saved' : 'cops'

export function duelsOf({ state, lines, thoughts }: PlayedGame): Duel[] {
  const facts = readFacts(publicGame(state))
  // Lines, their events and the thoughts behind them were recorded together, in the same order.
  const minds = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  const spoken = state.events.filter((e): e is Speech => e.type === 'speech').map((event, i) => ({ event, text: lines[i]!.text, mind: minds[i]! }))
  const wolf = (id: PlayerId) => isWolf(state.players[id]!.role)
  const wasVotedOut = (id: PlayerId, day: number) => state.events.some((e) => e.type === 'vote' && e.day === day && e.eliminated === id)

  return spoken.flatMap((set, at): Duel[] => {
    if (set.mind.ploy?.move !== 'set' || set.event.intent.type === 'bequeath') return []
    const { day, speaker: by, intent } = set.event
    const kind = kindOf(intent)
    const about = 'target' in intent ? intent.target : null
    const beat = ({ event, text, mind }: (typeof spoken)[number], move: Beat['move']): Beat => ({ player: event.speaker, move, text, thought: mind.text })
    if (kind === 'cops') {
      const bad = spoken.slice(0, at).findLast(({ event: e }) => e.day === day && e.speaker !== by && wolf(e.speaker) && (e.intent.type === 'accuse' || e.intent.type === 'press') && e.intent.target === about)
      return bad ? [{ day, kind, by, about, beats: [beat(bad, 'press'), beat(set, 'set')], ending: { how: 'rescued', out: wasVotedOut(about!, day) } }] : []
    }
    const jumped = new Set(kind === 'saved' ? doubtersOfSave(facts, by, day) : bitesOn(facts, day).map((b) => b.by))
    const rest = spoken.slice(at + 1).filter(({ event }) => event.day === day)
    const isJump = ({ event: { speaker, intent: i } }: (typeof spoken)[number]) =>
      jumped.has(speaker) &&
      (kind === 'floated' ? i.type === 'accuse' && i.target === about && i.reason.kind === 'gut'
        : kind === 'saved' ? (i.type === 'accuse' || i.type === 'question') && i.target === by && i.reason.kind === 'odd_save'
        : (i.type === 'deny' && i.accuser === null) || (i.type === 'accuse' && i.target === by && i.reason.kind === 'withheld'))
    const seen = new Set<PlayerId>()
    const beats = rest.flatMap((line): Beat[] => {
      const { speaker, intent: i } = line.event
      if (speaker === by) return i.type === 'spring' || i.type === 'unmask' ? [beat(line, 'spring')] : []
      if (seen.has(speaker)) return []
      const move = isJump(line) ? 'bite' : line.mind.ploy?.move === 'smell' && line.mind.ploy.with === by ? 'smell' : null
      if (move === null) return []
      seen.add(speaker)
      return [beat(line, move)]
    })
    const spring = rest.find(({ event }) => event.speaker === by && (event.intent.type === 'spring' || event.intent.type === 'unmask'))?.event.intent
    const ending: Duel['ending'] =
      spring && 'target' in spring ? { how: 'sprung', target: spring.target, wolf: wolf(spring.target), out: wasVotedOut(spring.target, day) } : { how: jumped.size > 0 ? 'missed' : 'nobody' }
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
