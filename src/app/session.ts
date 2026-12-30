import type { Personality } from '../brain/personality.ts'
import { stressOf } from '../brain/stress.ts'
import { peopleIn, spokenOf } from '../brain/thread.ts'
import { isWolf, publicGame, ROLE_SETS } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, FriendPair, PlayerId, Role, Round, SpeechIntent, Vote, Winner } from '../engine/types.ts'
import { curate, MAX_ATTEMPTS } from '../sim/curate.ts'
import type { PlayedGame, Thought } from '../sim/play.ts'
import { callsThem } from '../speech/voices.ts'
import { findClues, type Clue } from './clues.ts'
import { duelsOf, feudOf, type Duel, type Feud } from './duel.ts'
import { plansOf } from './plan.ts'
import { tricksOf } from './trick.ts'
import { doubtsOf, type Doubt } from './doubt.ts'
import { pointsFor } from './score.ts'
import { tiesOf, type Tie } from './ties.ts'
import { twistsOf, type Twist } from './twist.ts'

/** What someone said as they left. Null stands where a name was, and must never be filled in here. */
type LastWords = readonly (string | null)[] | null

/** One thing the audience sees happen. */
export type FeedItem =
  | { readonly kind: 'meeting' }
  /** A line of the night chat. Null stands where a name was. It must never say who the wolves are or whom they name. `voice` only tells two of them apart, and is null where there is one. */
  | { readonly kind: 'whisper'; readonly day: number; readonly alone: boolean; readonly voice: 1 | 2 | null; readonly words: readonly (string | null)[] }
  | { readonly kind: 'dawn'; readonly day: number; readonly died: PlayerId | null; readonly lastWords: LastWords }
  | {
      readonly kind: 'speech'
      readonly day: number
      readonly round: Round
      readonly speaker: PlayerId
      readonly text: string
      /** The earlier line this one answers, when others have spoken in between. */
      readonly answers: { readonly speaker: PlayerId; readonly text: string } | null
      readonly vote: PlayerId | null
      /** Percentage points of stress gained since the speaker last spoke. Zero when it fell. */
      readonly rise: number
      /** Lost control with this line. */
      readonly snapped: boolean
      /** Whom this line casts suspicion on, as everyone could tell when it was said. */
      readonly doubts: Doubt | null
      /** Why everyone looked up at this line, as far as they could tell when it was said. */
      readonly twist: Twist | null
    }
  | { readonly kind: 'vote'; readonly day: number; readonly votes: readonly Vote[]; readonly eliminated: PlayerId | null; readonly guilty: boolean | null; readonly lastWords: LastWords }
  | { readonly kind: 'drag'; readonly day: number; readonly by: PlayerId; readonly victim: PlayerId; readonly lastWords: LastWords }
  | { readonly kind: 'over' }

export interface TimelineEntry {
  readonly kind: Thought['kind'] | 'dawn' | 'result'
  readonly day: number
  readonly player: PlayerId | null
  readonly target: PlayerId | null
  /** What everyone heard, for speech and declared votes. */
  readonly text: string | null
  readonly thought: string | null
  /** What the one who left said then, with the killer's name back in. */
  readonly lastWords: string | null
  /** From 0 to 1. Null where nobody acted. */
  readonly stress: number | null
  readonly clue: boolean
}

export interface Reveal {
  /** Out of 100. */
  readonly score: number
  /** What the guess about each player added to it. */
  readonly points: readonly number[]
  readonly won: boolean
  readonly winner: Winner
  readonly roles: readonly Role[]
  readonly guess: readonly Role[]
  readonly clues: readonly Clue[]
  readonly duels: readonly Duel[]
  /** The two who were at each other for days, if any were. */
  readonly feud: Feud | null
  readonly timeline: readonly TimelineEntry[]
  /** The night chat with its names back in. */
  readonly chat: readonly { readonly day: number; readonly by: PlayerId; readonly text: string }[]
}

/** Temperament in percent. It is drawn apart from the roles, so it may be shown during the game. */
export type Traits = Readonly<Record<'boldness' | 'paranoia' | 'talkative' | 'deceit' | 'wit', number>>

/** Everything the UI may hold. The secrets stay inside `submit` until it is called. */
export interface Session {
  readonly seed: string
  readonly difficulty: Difficulty
  readonly players: readonly { readonly id: PlayerId; readonly name: string; readonly traits: Traits }[]
  readonly friends: readonly FriendPair[]
  readonly roleCounts: Readonly<Record<Role, number>>
  readonly feed: readonly FeedItem[]
  /** Stress in percent, by feed position and then player. Worked out from public events and temperament only. */
  readonly stress: readonly (readonly number[])[]
  /** Who has stood for or against whom, going by the first `count` items of the feed. */
  ties(count: number): readonly Tie[]
  submit(guess: readonly Role[]): Reveal
}

export type OpenedCase =
  | { readonly found: true; readonly session: Session }
  | { readonly found: false; readonly attempts: number }

export function countRoles(roles: readonly (Role | null)[]): Record<Role, number> {
  const counts: Record<Role, number> = { wolf: 0, cub: 0, seer: 0, bodyguard: 0, jester: 0, villager: 0 }
  for (const role of roles) if (role) counts[role]++
  return counts
}

export const roleCountsFor = (difficulty: Difficulty) => countRoles(ROLE_SETS[difficulty])

export function openCase(seed: string, difficulty: Difficulty, maxAttempts = MAX_ATTEMPTS): OpenedCase {
  const result = curate(seed, difficulty, maxAttempts)
  if (!result.found) return result
  const { game } = result
  const roleCounts = roleCountsFor(difficulty)
  const { feed, stress, heard } = showOf(game, voicesOf(game, seed))
  let answered = false

  return {
    found: true,
    session: {
      seed,
      difficulty,
      players: game.state.players.map(({ id, name }) => ({ id, name, traits: traitsOf(game.personalities[id]!) })),
      friends: game.state.friends,
      roleCounts,
      feed,
      stress,
      ties: (count) => tiesOf(game.state.events.slice(0, heard[count - 1])),
      submit(guess) {
        if (answered) throw new Error('an answer was already submitted')
        const counts = countRoles(guess)
        if (guess.length !== game.state.players.length || Object.entries(roleCounts).some(([role, n]) => counts[role as Role] !== n)) {
          throw new Error('the answer must use every role exactly as often as the game does')
        }
        answered = true
        return revealOf(game, guess, difficulty)
      },
    },
  }
}

const percent = (share: number) => Math.round(share * 100)

const traitsOf = ({ boldness, paranoia, talkative, deceit, wit }: Personality): Traits => ({
  boldness: percent(boldness),
  paranoia: percent(paranoia),
  talkative: percent(talkative),
  deceit: percent(deceit),
  wit: percent(wit),
})

interface Show {
  readonly feed: readonly FeedItem[]
  /** By feed position: everyone's stress, and how many public events have happened. */
  readonly stress: readonly (readonly number[])[]
  readonly heard: readonly number[]
}

/** Which wolf goes by which number at night. A coin decides, so the numbers follow neither the seats nor the roles. Empty for a wolf without a partner. */
function voicesOf({ state }: PlayedGame, seed: string): ReadonlyMap<PlayerId, 1 | 2> {
  const pack = state.players.flatMap(({ id, role }) => (isWolf(role) ? [id] : []))
  if (pack.length < 2) return new Map()
  const [first, second] = createRng(seed, 'night-voices')() < 0.5 ? pack : pack.toReversed()
  return new Map([[first!, 1], [second!, 2]])
}

/** The night chat is no public event, so it goes in between without moving anyone's stress. */
function showOf(game: PlayedGame, voices: ReadonlyMap<PlayerId, 1 | 2>): Show {
  const levels = stressLevels(game)
  const items = feedOf(game, levels)
  const show = [{ item: { kind: 'meeting' } as FeedItem, heard: 0 }]
  items.forEach((item, index) => {
    if (item.kind === 'dawn') {
      const tonight = game.whispers.filter((w) => w.day === item.day)
      const alone = new Set(tonight.map((w) => w.by)).size === 1
      for (const { by, words } of tonight) show.push({ item: { kind: 'whisper', day: item.day, alone, voice: voices.get(by) ?? null, words: words.map((w) => (typeof w === 'number' ? null : w)) }, heard: index })
    }
    show.push({ item, heard: index + 1 })
  })
  return { feed: show.map((s) => s.item), stress: show.map((s) => levels[s.heard]!), heard: show.map((s) => s.heard) }
}

/** One row for the meeting, then one after each event. Players who have left keep their last level. */
function stressLevels({ state, personalities }: PlayedGame): number[][] {
  const game = publicGame(state)
  const rows = [personalities.map(() => 0)]
  const gone = new Set<PlayerId | null>()
  game.events.forEach((event, index) => {
    if (event.type === 'dawn') gone.add(event.died)
    if (event.type === 'vote') gone.add(event.eliminated)
    if (event.type === 'drag') gone.add(event.victim)
    const soFar = { ...game, events: game.events.slice(0, index + 1) }
    rows.push(personalities.map((p, id) => (gone.has(id) ? rows[index]![id]! : percent(stressOf(soFar, id, p)))))
  })
  return rows
}

interface Said {
  readonly day: number
  readonly speaker: PlayerId
  readonly intent: SpeechIntent
  readonly text: string
}
/** Further back than this many lines, the chat has moved on. */
const REACH = 6

/** The line that `now` answers: by someone it speaks to, and about the one who answers. Null when that is plain from the line right above. */
function answeredBy(before: readonly Said[], { day, speaker, intent }: Omit<Said, 'text'>): Said | null {
  if (intent.type === 'vote') return null
  const to = [...spokenOf(intent), ...(intent.type === 'accuse' && intent.answers !== undefined ? [intent.answers] : [])]
  const recent = before.slice(-REACH).filter((line) => line.day === day)
  if (recent.length === 0 || to.includes(recent.at(-1)!.speaker)) return null
  return recent.findLast((line) => to.includes(line.speaker) && peopleIn(line.intent).includes(speaker)) ?? null
}

function feedOf({ state, lines, lastWords }: PlayedGame, stress: readonly (readonly number[])[]): FeedItem[] {
  const said: Said[] = []
  const doubts = doubtsOf(state.events)
  const twists = twistsOf(state.events)
  const lastSpoke = new Map<PlayerId, number>()
  const riseOf = (speaker: PlayerId, now: number) => {
    const before = lastSpoke.get(speaker) ?? 0
    lastSpoke.set(speaker, now)
    return Math.max(0, now - before)
  }
  const wordsAt = (index: number): LastWords => lastWords.find((l) => l.event === index)?.words ?? null
  return state.events.map((event, index): FeedItem => {
    switch (event.type) {
      case 'dawn':
        return { kind: 'dawn', day: event.day, died: event.died, lastWords: wordsAt(index) }
      case 'speech': {
        const { text } = lines[said.length]!
        const answered = answeredBy(said, event)
        said.push({ day: event.day, speaker: event.speaker, intent: event.intent, text })
        return {
          kind: 'speech',
          day: event.day,
          round: event.round,
          speaker: event.speaker,
          text,
          answers: answered && { speaker: answered.speaker, text: answered.text },
          vote: event.intent.type === 'vote' ? event.intent.target : null,
          snapped: event.intent.type === 'snap',
          doubts: doubts[index] ?? null,
          twist: twists[index] ?? null,
          rise: riseOf(event.speaker, stress[index + 1]![event.speaker]!),
        }
      }
      case 'vote':
        return { kind: 'vote', day: event.day, votes: event.votes, eliminated: event.eliminated, guilty: event.wolf, lastWords: wordsAt(index) }
      case 'drag':
        return { kind: 'drag', day: event.day, by: event.by, victim: event.victim, lastWords: wordsAt(index) }
      case 'gameOver':
        return { kind: 'over' }
    }
  })
}

function revealOf(game: PlayedGame, guess: readonly Role[], difficulty: Difficulty): Reveal {
  const { state } = game
  const roles = state.players.map((p) => p.role)
  const points = pointsFor(roles, guess, difficulty)
  const clues = findClues(publicGame(state), roles)
  return { score: points.reduce((sum, p) => sum + p, 0), points, won: roles.every((role, id) => role === guess[id]), winner: state.winner!, roles, guess: [...guess], clues, duels: [...duelsOf(game), ...plansOf(game), ...tricksOf(game)].sort((a, b) => a.day - b.day), feud: feudOf(game), timeline: timelineOf(game, clues), chat: chatOf(game) }
}

const chatOf = ({ state, whispers }: PlayedGame): Reveal['chat'] =>
  whispers.map(({ day, by, words }) => ({ day, by, text: words.map((w) => (typeof w === 'number' ? state.players[w]!.name : w)).join('') }))

function timelineOf({ state, lines, thoughts, lastWords }: PlayedGame, clues: readonly Clue[]): TimelineEntry[] {
  const marked = new Set(clues.flatMap((c) => c.events))
  const entries: TimelineEntry[] = []
  let line = 0
  // Lines and the thoughts behind them were recorded together, in the same order.
  const spoken = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  const wordsAt = (index: number, day: number): string | null => {
    const last = lastWords.find((l) => l.event === index)
    if (!last) return null
    const killer = thoughts.find((t) => t.kind === 'kill' && t.day === day)!.player
    return last.words.map((word) => word ?? callsThem(last.speaker, killer, state.players[killer]!.name)).join('')
  }
  const push = (t: Thought, clue: boolean, text: string | null = null, words: string | null = null) =>
    entries.push({ kind: t.kind, day: t.day, player: t.player, target: t.target ?? null, text, thought: t.text, lastWords: words, stress: t.stress, clue })

  state.events.forEach((event, index) => {
    const clue = marked.has(index)
    if (event.type === 'dawn') {
      for (const kind of ['kill', 'guard', 'inspect'] as const) for (const t of thoughts) if (t.kind === kind && t.day === event.day) push(t, false)
      entries.push({ kind: 'dawn', day: event.day, player: null, target: event.died, text: null, thought: null, lastWords: wordsAt(index, event.day), stress: null, clue })
    }
    if (event.type === 'speech') {
      push(spoken[line]!, clue, lines[line]!.text)
      line++
    }
    if (event.type === 'drag') for (const t of thoughts) if (t.kind === 'drag' && t.day === event.day) push(t, clue, null, wordsAt(index, event.day))
    if (event.type === 'vote') {
      entries.push({ kind: 'result', day: event.day, player: null, target: event.eliminated, text: null, thought: null, lastWords: wordsAt(index, event.day), stress: null, clue })
    }
  })
  return entries
}
