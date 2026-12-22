import type { Mode } from '../engine/types.ts'
import type { Weights } from './solver.ts'
import { easyWeights } from './weights.easy.ts'
import { hardWeights } from './weights.hard.ts'
import { normalWeights } from './weights.normal.ts'

export const WEIGHTS: Readonly<Record<Mode, Weights>> = { easy: easyWeights, normal: normalWeights, hard: hardWeights }
