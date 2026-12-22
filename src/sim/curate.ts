import { publicGame } from '../engine/game.ts'
import type { Difficulty, GameState } from '../engine/types.ts'
import { solve } from '../solver/solver.ts'
import { playGame, type PlayedGame } from './play.ts'

const MIN_VOTES = 2
export const MAX_ATTEMPTS = 300

/**
 * Allowed distance [min, max) between the best and second-best explanation, in log-likelihood.
 * 2 means the truth is about 7 times likelier than the runner-up, 0.7 about twice.
 */
export const GAP_RANGE: Readonly<Record<Difficulty, readonly [number, number]>> = {
  easy: [2, Infinity],
  normal: [2, Infinity],
  hard: [0.7, 2],
}

export type Verdict =
  | { readonly passed: true; readonly gap: number }
  | { readonly passed: false; readonly why: 'too_few_votes' | 'truth_not_first' | 'gap_out_of_range' }

export function judge(state: GameState, difficulty: Difficulty): Verdict {
  if (state.events.filter((e) => e.type === 'vote').length < MIN_VOTES) return { passed: false, why: 'too_few_votes' }
  // The solver works from the public game alone. The truth is only compared afterwards.
  const { ranking, gap } = solve(publicGame(state))
  if (!ranking[0]!.roles.every((role, id) => role === state.players[id]!.role)) {
    return { passed: false, why: 'truth_not_first' }
  }
  const [min, max] = GAP_RANGE[difficulty]
  return gap >= min && gap < max ? { passed: true, gap } : { passed: false, why: 'gap_out_of_range' }
}

export type Curated =
  | { readonly found: true; readonly attempts: number; readonly gameSeed: string; readonly gap: number; readonly game: PlayedGame }
  | { readonly found: false; readonly attempts: number }

/** Limited by attempts, never by time, so a seed gives the same game on any machine. */
export function curate(seed: string, difficulty: Difficulty, maxAttempts = MAX_ATTEMPTS): Curated {
  for (let attempts = 1; attempts <= maxAttempts; attempts++) {
    const gameSeed = `${seed}#${attempts}`
    const game = playGame(gameSeed, difficulty)
    const verdict = judge(game.state, difficulty)
    if (verdict.passed) return { found: true, attempts, gameSeed, gap: verdict.gap, game }
  }
  return { found: false, attempts: maxAttempts }
}
