import { readFacts, type Facts } from './brain/facts.ts'
import { createPersonalities, type Personality } from './brain/personality.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, publicGame, resolveVote, ROLE_SETS, say } from './engine/game.ts'
import { createRng, type Rng } from './engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PlayerView, PublicEvent, Reason, Round, Speech, SpeechIntent } from './engine/types.ts'
import type { PlayedGame } from './sim/play.ts'
import { storedGames } from './storedGames.ts'

/* What the tests have in common. The game itself uses none of it. */

export const LEVELS = ['easy', 'normal', 'hard'] as const

/** So many whole games per level, unpacked only once however often a test asks for them. */
export function gamesOf(name: string, length: number, from = 0): (level: Difficulty) => PlayedGame[] {
  const cache = new Map<Difficulty, PlayedGame[]>()
  return (level) => {
    const known = cache.get(level) ?? storedGames(name, level, length, from)
    cache.set(level, known)
    return known
  }
}
/** Games that many test files look at, each for something else, so that they need not be played for every one of them. */
export const sharedGames = (length: number) => gamesOf('shared', length)
export const speechesOf = ({ state }: PlayedGame): Speech[] => state.events.filter((e): e is Speech => e.type === 'speech')
/** The same, apart from a gasp or a joke here and there: nobody takes those up. */
export const talkOf = (game: PlayedGame): Speech[] => speechesOf(game).filter((e) => e.intent.type !== 'react')
/** Everyone who has left by then. */
export const goneIn = (events: readonly PublicEvent[]): ReadonlySet<PlayerId> =>
  new Set(events.flatMap((e) => { const id = e.type === 'dawn' ? e.died : e.type === 'vote' ? e.eliminated : e.type === 'drag' ? e.victim : null; return id === null ? [] : [id] }))
/** What the table knew just before event number `at`. */
export function factsBefore({ state }: PlayedGame, at: number): Facts {
  const game = publicGame(state)
  const events = state.events.slice(0, at)
  const gone = goneIn(events)
  return readFacts({ ...game, players: game.players.map((p) => ({ ...p, alive: !gone.has(p.id) })), events })
}

export const average = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0) / list.length
/** How many of them pass, from 0 to 1. */
export const share = <T>(all: readonly T[], test: (one: T) => boolean = Boolean): number => all.filter(test).length / all.length
/** Every string anywhere inside. */
export const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [])

/** Someone, and what they say. */
export type Turn = readonly [PlayerId, SpeechIntent]
export const talk = (s: GameState, turns: readonly Turn[], round: Round = 1): GameState => turns.reduce((now, [id, intent]) => say(now, id, round, intent), s)
export const tell = (s: GameState, ...turns: readonly Turn[]): GameState => talk(s, turns)
/** Everyone has called themself a villager, and the first night is about to fall. */
export const met = (roles = ROLE_SETS.normal, mode: Difficulty = 'normal'): GameState =>
  endIntro(talk(createGameWithRoles(mode, roles), roles.map((_, id): Turn => [id, { type: 'introduce', role: 'villager' }]), 'intro'))
export const livingIn = (s: GameState): PlayerId[] => s.players.filter((p) => p.alive).map((p) => p.id)
/** Everyone votes for `who`, but for those who vote for somebody else. */
export function voteOut(s: GameState, who: PlayerId, others: Readonly<Record<number, PlayerId>> = {}): GameState {
  const living = livingIn(s)
  return resolveVote(endDiscussion(s), living.map((voter) => ({ voter, target: others[voter] ?? (voter === who ? living.find((id) => id !== who)! : who) })))
}
/** Everyone votes for their neighbour, so nobody leaves. */
export function tieVote(s: GameState): GameState {
  const living = livingIn(s)
  return resolveVote(endDiscussion(s), living.map((voter, i) => ({ voter, target: living[(i + 1) % living.length]! })))
}

/** Somebody's temperament in the `i`th try, with their wits set to this. */
export const temperOf = (seed: string, mode: Difficulty = 'normal') => (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`${seed}${i}`, mode)[id]!, wit })
export type Choice<T> = (view: PlayerView, personality: Personality, rng: Rng) => T
/** What one character would do in the same spot, over `n` moods and temperaments. They keep the wits they were born with, unless told otherwise. */
export const tries = <T>(seed: string, s: GameState, id: PlayerId, decide: Choice<T>, n: number, { wit, mode = 'normal', stream = 'mood' }: { wit?: number; mode?: Difficulty; stream?: string } = {}): T[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), wit === undefined ? createPersonalities(`${seed}${i}`, mode)[id]! : temperOf(seed, mode)(i, id, wit), createRng(`${seed}${i}`, stream)))

const GUT: Reason = { kind: 'gut' }
export const accuse = (target: PlayerId, reason: Reason = GUT): SpeechIntent => ({ type: 'accuse', target, reason })
export const question = (target: PlayerId, reason: Reason = GUT): SpeechIntent => ({ type: 'question', target, reason })
export const defend = (target: PlayerId): SpeechIntent => ({ type: 'defend', target, reason: GUT })
export const deny = (accuser: PlayerId): SpeechIntent => ({ type: 'deny', accuser })
export const voteFor = (target: PlayerId, reason: Reason = GUT): SpeechIntent => ({ type: 'vote', target, reason, from: null })

/** The same as entries of the event log. */
export const says = (speaker: PlayerId, intent: SpeechIntent, day = 1): Speech => ({ type: 'speech', day, round: 1, speaker, intent })
export const dawn = (day: number, died: PlayerId | null): PublicEvent => ({ type: 'dawn', day, died })
