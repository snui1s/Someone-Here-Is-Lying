import { createRng } from '../engine/rng.ts'
import { ROLE_SETS } from '../engine/game.ts'
import type { Difficulty } from '../engine/types.ts'

/** Every value is in [0, 1]. */
export interface Personality {
  readonly boldness: number
  readonly paranoia: number
  readonly talkative: number
  /** How readily they lie. */
  readonly deceit: number
  /** How well they play: reading the table, using their role and minding their tongue. It makes nobody honest or a liar. */
  readonly wit: number
  /** Seeds this character's stable likes and dislikes. */
  readonly quirk: number
}

/** The harder the game, the sharper the people in it. */
const WITS: Readonly<Record<Difficulty, readonly [number, number]>> = { easy: [0, 0.6], normal: [0, 1], hard: [0.4, 1] }

/** Drawn from its own streams, so personality can never hint at a role. */
export function createPersonalities(seed: string, difficulty: Difficulty): Personality[] {
  const rng = createRng(seed, 'personality')
  const wits = createRng(seed, 'wit')
  const [low, high] = WITS[difficulty]
  return Array.from({ length: ROLE_SETS[difficulty].length }, () => {
    const boldness = rng()
    const paranoia = rng()
    const talkative = rng()
    const deceit = difficulty === 'hard' ? 0.5 + rng() * 0.5 : rng()
    return { boldness, paranoia, talkative, deceit, wit: low + wits() * (high - low), quirk: rng() }
  })
}
