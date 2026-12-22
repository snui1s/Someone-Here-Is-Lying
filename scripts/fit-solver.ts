// Learns how strongly each public behaviour points at each role, then writes src/solver/weights.ts.
// Training seeds start with "fit-", so they never overlap the games players see or the report uses.
// node scripts/fit-solver.ts [games per mode]
import { writeFileSync } from 'node:fs'
import { publicGame } from '../src/engine/game.ts'
import type { Mode, Role } from '../src/engine/types.ts'
import { playGame } from '../src/sim/play.ts'
import { featuresOf, GUARD_WOLF, SEER_WOLF, SOLO, type Features } from '../src/solver/features.ts'
import { possibleSeats, scorer, type Seats, type Weights } from '../src/solver/solver.ts'

const GAMES = Number(process.argv[2] ?? 4000)
const STEPS = 150
const RATE = 0.08
const L2 = 0.0005
type Special = Exclude<Role, 'villager'>
const SPECIAL: Special[] = ['wolf', 'seer', 'bodyguard', 'jester']

interface Sample { features: Features; seats: Seats[]; truth: Seats }

function samples(mode: Mode): Sample[] {
  return Array.from({ length: GAMES }, (_, i) => {
    const difficulty = mode === 'easy' ? 'easy' : i % 2 === 0 ? 'normal' : 'hard'
    const { state } = playGame(`fit-${i}`, difficulty)
    const game = publicGame(state)
    const seat = (role: Role) => state.players.findIndex((p) => p.role === role)
    return {
      features: featuresOf(game),
      seats: possibleSeats(game),
      truth: { wolf: seat('wolf'), seer: seat('seer'), bodyguard: mode === 'easy' ? null : seat('bodyguard'), jester: seat('jester') },
    }
  })
}

const zeros = (n: number) => Array<number>(n).fill(0)
const blank = () => ({
  solo: { wolf: zeros(SOLO.length), seer: zeros(SOLO.length), bodyguard: zeros(SOLO.length), jester: zeros(SOLO.length) },
  seerWolf: zeros(SEER_WOLF.length),
  guardWolf: zeros(GUARD_WOLF.length),
})
type Table = ReturnType<typeof blank>
const rows = (t: Table) => [...SPECIAL.map((r) => t.solo[r]), t.seerWolf, t.guardWolf]

/** How much probability each placement holds, summed over assignments that share it. */
interface Shares { solo: Record<Special, number[]>; seerWolf: number[]; guardWolf: number[] }
const noShares = (): Shares => ({
  solo: { wolf: zeros(8), seer: zeros(8), bodyguard: zeros(8), jester: zeros(8) },
  seerWolf: zeros(64),
  guardWolf: zeros(64),
})

function place(into: Shares, s: Seats, p: number): void {
  into.solo.wolf[s.wolf]! += p
  into.solo.seer[s.seer]! += p
  into.seerWolf[s.seer * 8 + s.wolf]! += p
  if (s.bodyguard !== null) {
    into.solo.bodyguard[s.bodyguard]! += p
    into.guardWolf[s.bodyguard * 8 + s.wolf]! += p
  }
  into.solo.jester[s.jester]! += p
}

function addFeatures(into: Table, f: Features, shares: Shares, scale: number): void {
  const add = (row: number[], values: readonly number[], share: number) => {
    if (share === 0) return
    for (let i = 0; i < row.length; i++) row[i]! += values[i]! * share * scale
  }
  for (const role of SPECIAL) shares.solo[role].forEach((p, id) => add(into.solo[role], f.solo[id]!, p))
  shares.seerWolf.forEach((p, k) => add(into.seerWolf, f.seerWolf[k >> 3]![k & 7]!, p))
  shares.guardWolf.forEach((p, k) => add(into.guardWolf, f.guardWolf[k >> 3]![k & 7]!, p))
}

/** Conditional logit by full-batch Adam: raise the truth's share among all possible assignments. */
function fit(data: Sample[], mode: Mode): Weights {
  const weights = blank()
  const m = blank()
  const v = blank()
  for (let step = 1; step <= STEPS; step++) {
    const gradient = blank()
    let loss = 0
    for (const { features, seats, truth } of data) {
      const score = scorer(features, weights)
      const raw = seats.map(score)
      const top = Math.max(...raw)
      const likes = raw.map((x) => Math.exp(x - top))
      const total = likes.reduce((a, b) => a + b, 0)
      loss -= score(truth) - top - Math.log(total)
      // Truth minus expectation is the gradient of the log-likelihood.
      const shares = noShares()
      seats.forEach((seat, i) => place(shares, seat, -likes[i]! / total))
      place(shares, truth, 1)
      addFeatures(gradient, features, shares, 1 / data.length)
    }
    const [w, g, m1, v1] = [rows(weights), rows(gradient), rows(m), rows(v)]
    w.forEach((row, r) => row.forEach((_, i) => {
      const slope = g[r]![i]! - L2 * row[i]!
      m1[r]![i] = 0.9 * m1[r]![i]! + 0.1 * slope
      v1[r]![i] = 0.99 * v1[r]![i]! + 0.01 * slope * slope
      row[i]! += (RATE * m1[r]![i]! / (1 - 0.9 ** step)) / (Math.sqrt(v1[r]![i]! / (1 - 0.99 ** step)) + 1e-8)
    }))
    if (step % 50 === 0) console.log(`${mode} step ${step} loss ${(loss / data.length).toFixed(3)}`)
  }
  return weights
}

const table = (names: readonly string[], row: readonly number[]) =>
  `[${row.map((x, i) => `/* ${names[i]} */ ${x.toFixed(3)}`).join(', ')}]`
const render = (w: Weights) => `{
    solo: {
${SPECIAL.map((r) => `      ${r}: ${table(SOLO, w.solo[r])},`).join('\n')}
    },
    seerWolf: ${table(SEER_WOLF, w.seerWolf)},
    guardWolf: ${table(GUARD_WOLF, w.guardWolf)},
  }`

const only = process.argv[3] as Mode | undefined
for (const mode of only ? [only] : (['easy', 'full'] as const)) {
  const weights = fit(samples(mode), mode)
  writeFileSync(new URL(`../src/solver/weights.${mode}.ts`, import.meta.url), `// Generated by scripts/fit-solver.ts. Do not edit.
import type { Weights } from './solver.ts'

export const ${mode}Weights: Weights = ${render(weights)}
`)
}
