import { createRng } from '../engine/rng.ts'
import { ROLE_SETS } from '../engine/game.ts'
import type { Difficulty } from '../engine/types.ts'

/** Every value is in [0, 1]. */
export interface Personality {
  readonly boldness: number
  readonly paranoia: number
  readonly talkative: number
  readonly deceit: number
  /** Seeds this character's stable likes and dislikes. */
  readonly quirk: number
}

/** Drawn from its own stream, so personality can never hint at a role. */
export function createPersonalities(seed: string, difficulty: Difficulty): Personality[] {
  const rng = createRng(seed, 'personality')
  return Array.from({ length: ROLE_SETS[difficulty].length }, () => {
    const boldness = rng()
    const paranoia = rng()
    const talkative = rng()
    const deceit = difficulty === 'hard' ? 0.5 + rng() * 0.5 : rng()
    return { boldness, paranoia, talkative, deceit, quirk: rng() }
  })
}
