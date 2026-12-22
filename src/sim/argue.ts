import { answersTo, readFacts, unanswered } from '../brain/facts.ts'
import type { Personality } from '../brain/personality.ts'
import type { Rng } from '../engine/rng.ts'
import type { PlayerId, PublicGame } from '../engine/types.ts'

/** How many lines an open argument runs, given how many are still in the game. */
export const argumentLength = (round: 'clash' | 'rebuttal', living: number): number => (round === 'clash' ? living : Math.max(2, living - 1))

const MAX_TURNS = 3

/**
 * Who speaks up next. People under attack and people who were just answered come first, so
 * quarrels run back and forth. Uses only what everyone heard and how talkative each one is.
 */
export function nextToArgue(
  game: PublicGame,
  day: number,
  personalities: readonly Personality[],
  spoken: readonly PlayerId[],
  rng: Rng,
): PlayerId {
  const facts = readFacts(game)
  const free = facts.alive.filter((id) => id !== spoken.at(-1))
  const rested = free.filter((id) => spoken.filter((s) => s === id).length < MAX_TURNS)
  const candidates = rested.length > 0 ? rested : free
  const weights = candidates.map((id) => {
    const attacks = unanswered(facts, id, day).length
    const urge = attacks > 0 ? 3 + attacks : answersTo(facts, id, day).length > 0 ? 2.5 : 0.4
    return urge * (0.6 + personalities[id]!.talkative * 0.8)
  })
  let roll = rng() * weights.reduce((a, b) => a + b, 0)
  return candidates.find((_, i) => (roll -= weights[i]!) < 0) ?? candidates.at(-1)!
}
