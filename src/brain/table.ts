import { createRng, pick } from '../engine/rng.ts'

/** What kind of evening it is. Everyone at the table leans the same way, each from where they stand. */
export type TableMood = 'playful' | 'earnest' | 'hot' | 'wary' | 'mellow'

interface Table {
  /** Where the evening draws everyone's temper. */
  readonly lean: { readonly boldness: number; readonly paranoia: number; readonly talkative: number }
  /** How hard words land here, 1 being as usual. */
  readonly temper: number
  /** Lines more or fewer than usual in an open argument. */
  readonly pace: number
  /** How often someone gasps at big news, and teases a friend who had nothing to say. */
  readonly gasps: number
  readonly teases: number
}

export const TABLES: Readonly<Record<TableMood, Table>> = {
  playful: { lean: { boldness: 0.65, paranoia: 0.2, talkative: 0.95 }, temper: 0.8, pace: 1, gasps: 0.6, teases: 0.5 },
  earnest: { lean: { boldness: 0.55, paranoia: 0.5, talkative: 0.45 }, temper: 0.9, pace: 0, gasps: 0.25, teases: 0.05 },
  hot: { lean: { boldness: 0.95, paranoia: 0.8, talkative: 0.7 }, temper: 1.4, pace: 2, gasps: 0.5, teases: 0.1 },
  wary: { lean: { boldness: 0.15, paranoia: 0.9, talkative: 0.3 }, temper: 0.9, pace: -2, gasps: 0.2, teases: 0.05 },
  mellow: { lean: { boldness: 0.25, paranoia: 0.15, talkative: 0.5 }, temper: 0.7, pace: -1, gasps: 0.35, teases: 0.3 },
}
export const MOODS = Object.keys(TABLES) as readonly TableMood[]

/** Drawn from its own stream, before anyone has a role, so it tells nothing about who the wolves are. */
export const tableMoodOf = (seed: string): TableMood => pick(createRng(seed, 'mood'), MOODS)

/** How far the table pulls people away from their own temper. Two people at one table still differ more than two tables do. */
const PULL = 0.4

/** A trait of one person, once the evening has had its effect. */
export const leaned = (mood: TableMood, trait: keyof Table['lean'], own: number): number => own + (TABLES[mood].lean[trait] - own) * PULL
