import type { Mode } from '../engine/types.ts'
import type { Weights } from './solver.ts'
import { easyWeights } from './weights.easy.ts'
import { fullWeights } from './weights.full.ts'

export const WEIGHTS: Readonly<Record<Mode, Weights>> = { easy: easyWeights, full: fullWeights }
