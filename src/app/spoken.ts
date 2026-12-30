import { isWolf } from '../engine/game.ts'
import type { GameState, PlayerId, Speech } from '../engine/types.ts'
import type { PlayedGame, Thought } from '../sim/play.ts'

/** One line of the game, and what was behind it. */
export interface Spoken {
  readonly event: Speech
  readonly text: string
  readonly mind: Thought
}

/** Every line of the game, oldest first. Lines, their events and the thoughts behind them were recorded together, in the same order. */
export function spokenIn({ state, lines, thoughts }: PlayedGame): Spoken[] {
  const minds = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  return state.events.filter((e): e is Speech => e.type === 'speech').map((event, i) => ({ event, text: lines[i]!.text, mind: minds[i]! }))
}

export const isWolfIn = (state: GameState, id: PlayerId): boolean => isWolf(state.players[id]!.role)
export const wasVotedOut = (state: GameState, id: PlayerId, day: number): boolean => state.events.some((e) => e.type === 'vote' && e.day === day && e.eliminated === id)
