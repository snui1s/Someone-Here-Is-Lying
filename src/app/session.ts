import type { Personality } from '../brain/personality.ts'
import { stressOf } from '../brain/stress.ts'
import { publicGame, ROLE_SETS } from '../engine/game.ts'
import type { Difficulty, PlayerId, Role, Round, Vote, Winner } from '../engine/types.ts'
import { curate, MAX_ATTEMPTS } from '../sim/curate.ts'
import type { PlayedGame, Thought } from '../sim/play.ts'
import { findClues, type Clue } from './clues.ts'

/** One thing the audience sees happen. */
export type FeedItem =
  | { readonly kind: 'meeting' }
  | { readonly kind: 'dawn'; readonly day: number; readonly died: PlayerId | null }
  | {
      readonly kind: 'speech'
      readonly day: number
      readonly round: Round
      readonly speaker: PlayerId
      readonly text: string
      readonly vote: PlayerId | null
      /** Percentage points of stress gained since the speaker last spoke. Zero when it fell. */
      readonly rise: number
    }
  | { readonly kind: 'vote'; readonly day: number; readonly votes: readonly Vote[]; readonly eliminated: PlayerId | null; readonly guilty: boolean | null }
  | { readonly kind: 'drag'; readonly day: number; readonly by: PlayerId; readonly victim: PlayerId }
  | { readonly kind: 'over' }

export interface TimelineEntry {
  readonly kind: Thought['kind'] | 'dawn' | 'result'
  readonly day: number
  readonly player: PlayerId | null
  readonly target: PlayerId | null
  /** What everyone heard, for speech and declared votes. */
  readonly text: string | null
  readonly thought: string | null
  /** From 0 to 1. Null where nobody acted. */
  readonly stress: number | null
  readonly clue: boolean
}

export interface Reveal {
  readonly correct: number
  readonly won: boolean
  readonly winner: Winner
  readonly roles: readonly Role[]
  readonly guess: readonly Role[]
  readonly clues: readonly Clue[]
  readonly timeline: readonly TimelineEntry[]
}

/** Temperament in percent. It is drawn apart from the roles, so it may be shown during the game. */
export type Traits = Readonly<Record<'boldness' | 'paranoia' | 'talkative' | 'deceit', number>>

/** Everything the UI may hold. The secrets stay inside `submit` until it is called. */
export interface Session {
  readonly seed: string
  readonly difficulty: Difficulty
  readonly players: readonly { readonly id: PlayerId; readonly name: string; readonly traits: Traits }[]
  readonly roleCounts: Readonly<Record<Role, number>>
  readonly feed: readonly FeedItem[]
  /** Stress in percent, by feed position and then player. Worked out from public events and temperament only. */
  readonly stress: readonly (readonly number[])[]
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
  const stress = stressLevels(game)
  let answered = false

  return {
    found: true,
    session: {
      seed,
      difficulty,
      players: game.state.players.map(({ id, name }) => ({ id, name, traits: traitsOf(game.personalities[id]!) })),
      roleCounts,
      feed: feedOf(game, stress),
      stress,
      submit(guess) {
        if (answered) throw new Error('an answer was already submitted')
        const counts = countRoles(guess)
        if (guess.length !== game.state.players.length || Object.entries(roleCounts).some(([role, n]) => counts[role as Role] !== n)) {
          throw new Error('the answer must use every role exactly as often as the game does')
        }
        answered = true
        return revealOf(game, guess)
      },
    },
  }
}

const percent = (share: number) => Math.round(share * 100)

const traitsOf = ({ boldness, paranoia, talkative, deceit }: Personality): Traits => ({
  boldness: percent(boldness),
  paranoia: percent(paranoia),
  talkative: percent(talkative),
  deceit: percent(deceit),
})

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

function feedOf({ state, lines }: PlayedGame, stress: readonly (readonly number[])[]): FeedItem[] {
  let line = 0
  const lastSpoke = new Map<PlayerId, number>()
  const riseOf = (speaker: PlayerId, now: number) => {
    const before = lastSpoke.get(speaker) ?? 0
    lastSpoke.set(speaker, now)
    return Math.max(0, now - before)
  }
  const feed = state.events.map((event, index): FeedItem => {
    switch (event.type) {
      case 'dawn':
        return { kind: 'dawn', day: event.day, died: event.died }
      case 'speech':
        return {
          kind: 'speech',
          day: event.day,
          round: event.round,
          speaker: event.speaker,
          text: lines[line++]!.text,
          vote: event.intent.type === 'vote' ? event.intent.target : null,
          rise: riseOf(event.speaker, stress[index + 1]![event.speaker]!),
        }
      case 'vote':
        return { kind: 'vote', day: event.day, votes: event.votes, eliminated: event.eliminated, guilty: event.wolf }
      case 'drag':
        return { kind: 'drag', day: event.day, by: event.by, victim: event.victim }
      case 'gameOver':
        return { kind: 'over' }
    }
  })
  return [{ kind: 'meeting' }, ...feed]
}

function revealOf(game: PlayedGame, guess: readonly Role[]): Reveal {
  const { state } = game
  const roles = state.players.map((p) => p.role)
  const correct = roles.filter((role, id) => role === guess[id]).length
  const clues = findClues(publicGame(state), roles)
  return { correct, won: correct === roles.length, winner: state.winner!, roles, guess: [...guess], clues, timeline: timelineOf(game, clues) }
}

function timelineOf({ state, lines, thoughts }: PlayedGame, clues: readonly Clue[]): TimelineEntry[] {
  const marked = new Set(clues.flatMap((c) => c.events))
  const entries: TimelineEntry[] = []
  let line = 0
  // Lines and the thoughts behind them were recorded together, in the same order.
  const spoken = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  const push = (t: Thought, clue: boolean, text: string | null = null) =>
    entries.push({ kind: t.kind, day: t.day, player: t.player, target: t.target ?? null, text, thought: t.text, stress: t.stress, clue })

  state.events.forEach((event, index) => {
    const clue = marked.has(index)
    if (event.type === 'dawn') {
      for (const kind of ['kill', 'guard', 'inspect'] as const) for (const t of thoughts) if (t.kind === kind && t.day === event.day) push(t, false)
      entries.push({ kind: 'dawn', day: event.day, player: null, target: event.died, text: null, thought: null, stress: null, clue })
    }
    if (event.type === 'speech') {
      push(spoken[line]!, clue, lines[line]!.text)
      line++
    }
    if (event.type === 'drag') for (const t of thoughts) if (t.kind === 'drag' && t.day === event.day) push(t, clue)
    if (event.type === 'vote') {
      entries.push({ kind: 'result', day: event.day, player: null, target: event.eliminated, text: null, thought: null, stress: null, clue })
    }
  })
  return entries
}
