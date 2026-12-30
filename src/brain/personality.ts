import { createRng } from '../engine/rng.ts'
import { ROLE_SETS } from '../engine/game.ts'
import type { Difficulty } from '../engine/types.ts'
import { leaned, TABLES, tableMoodOf } from './table.ts'

/** Every value but `temper` is in [0, 1]. */
export interface Personality {
  readonly boldness: number
  readonly paranoia: number
  readonly talkative: number
  /** How readily they lie. */
  readonly deceit: number
  /** How well they play: reading the table, using their role and minding their tongue. It makes nobody honest or a liar. */
  readonly wit: number
  /** How hard words land on them, 1 being as usual. It is the same for everyone at one table. */
  readonly temper: number
  /** Seeds this character's stable likes and dislikes. */
  readonly quirk: number
}

/** From here on someone plays with a plan, and is not taken in by the obvious. */
export const SHARP = 0.6
/** Below this, they give things away. */
export const SLOW = 0.35
/** Few are this sharp. They also reckon with what others think that they think. */
export const CUNNING = 0.85

/** The harder the game, the sharper the people in it. */
const WITS: Readonly<Record<Difficulty, readonly [number, number]>> = { easy: [0, 0.6], normal: [0, 1], hard: [0.4, 1] }

/** Drawn from its own streams, so personality can never hint at a role. The mood of the table colours everyone's. */
export function createPersonalities(seed: string, difficulty: Difficulty): Personality[] {
  const rng = createRng(seed, 'personality')
  const wits = createRng(seed, 'wit')
  const [low, high] = WITS[difficulty]
  const mood = tableMoodOf(seed)
  return Array.from({ length: ROLE_SETS[difficulty].length }, () => {
    const boldness = leaned(mood, 'boldness', rng())
    const paranoia = leaned(mood, 'paranoia', rng())
    const talkative = leaned(mood, 'talkative', rng())
    const deceit = difficulty === 'hard' ? 0.5 + rng() * 0.5 : rng()
    return { boldness, paranoia, talkative, deceit, wit: low + wits() * (high - low), temper: TABLES[mood].temper, quirk: rng() }
  })
}
