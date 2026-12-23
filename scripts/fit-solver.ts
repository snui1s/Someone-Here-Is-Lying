// Learns how strongly each public behaviour points at each role, then writes src/solver/weights.<level>.ts.
// Training seeds start with "fit-", so they never overlap the games players see or the report uses.
// node scripts/fit-solver.ts [games]          every level, in parallel
// node scripts/fit-solver.ts [games] normal   one level
import { execFile } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { publicGame } from '../src/engine/game.ts'
import type { Difficulty } from '../src/engine/types.ts'

const GAMES = Number(process.argv[2] ?? 4000)
const LEVELS = ['easy', 'normal', 'hard'] as const
const STEPS = 150
const RATE = 0.08
const L2 = 0.0005
const SPECIAL = ['wolf', 'cub', 'seer', 'bodyguard', 'jester'] as const

const fileFor = (level: Difficulty) => new URL(`../src/solver/weights.${level}.ts`, import.meta.url)
const zeros = (n: number) => Array<number>(n).fill(0)
const table = (names: readonly string[], row: readonly number[]) => `[${row.map((x, i) => `/* ${names[i]} */ ${x.toFixed(3)}`).join(', ')}]`

async function fit(level: Difficulty): Promise<void> {
  const { playGame } = await import('../src/sim/play.ts')
  const { featuresOf, GUARD_WOLF, PACK, SEER_WOLF, SOLO } = await import('../src/solver/features.ts')
  const { openingsOf, packRoles, scorer } = await import('../src/solver/solver.ts')

  const blank = () => ({
    solo: { wolf: zeros(SOLO.length), cub: zeros(SOLO.length), seer: zeros(SOLO.length), bodyguard: zeros(SOLO.length), jester: zeros(SOLO.length) },
    seerWolf: zeros(SEER_WOLF.length),
    guardWolf: zeros(GUARD_WOLF.length),
    pack: zeros(PACK.length),
  })
  type Table = ReturnType<typeof blank>
  const rows = (t: Table) => [...SPECIAL.map((r) => t.solo[r]), t.seerWolf, t.guardWolf, t.pack]
  const roles = packRoles(level)

  const samples = Array.from({ length: GAMES }, (_, i) => {
    const { state } = playGame(`fit-${i}`, level)
    const game = publicGame(state)
    const seat = (role: string) => state.players.findIndex((p) => p.role === role)
    const wolves = state.players.filter((p) => p.role === 'wolf').map((p) => p.id)
    return {
      features: featuresOf(game),
      openings: openingsOf(game),
      truth: { pack: roles.map((role, k) => (role === 'cub' ? seat('cub') : wolves[k]!)), seer: seat('seer'), jester: seat('jester'), guard: level === 'easy' ? null : seat('bodyguard') },
    }
  })

  /** Conditional logit by full-batch Adam: raise the truth's share among all possible assignments. */
  const [weights, m, v] = [blank(), blank(), blank()]
  for (let step = 1; step <= STEPS; step++) {
    const gradient = blank()
    let loss = 0
    for (const { features, openings, truth } of samples) {
      const size = features.solo.length
      const s = scorer(level, features, weights)
      const add = (row: number[], values: readonly number[], share: number) => {
        for (let i = 0; i < row.length; i++) row[i]! += (values[i]! * share) / GAMES
      }
      const place = (pack: readonly number[], seer: readonly number[], jester: readonly number[], guard: readonly number[], share: number) => {
        pack.forEach((id, k) => add(gradient.solo[roles[k]!], features.solo[id]!, share))
        if (pack.length > 1) add(gradient.pack, features.pack[pack[0]!]![pack[1]!]!, share)
        for (let id = 0; id < size; id++) {
          if (seer[id]) add(gradient.solo.seer, features.solo[id]!, seer[id]!)
          if (jester[id]) add(gradient.solo.jester, features.solo[id]!, jester[id]!)
          if (guard[id]) add(gradient.solo.bodyguard, features.solo[id]!, guard[id]!)
          for (const wolf of pack) {
            if (seer[id]) add(gradient.seerWolf, features.seerWolf[id]![wolf]!, seer[id]!)
            if (guard[id]) add(gradient.guardWolf, features.guardWolf[id]![wolf]!, guard[id]!)
          }
        }
      }

      const best = s.pack(truth.pack) + s.seer(truth.seer, truth.pack) + s.jester(truth.jester) + s.bodyguard(truth.guard, truth.pack)
      // Shares are measured against the truth, then divided by their total.
      const shares = openings.map(({ pack, seers, jesters, guards }) => {
        const base = s.pack(pack) - best
        const seer = zeros(size)
        const jester = zeros(size)
        const guard = zeros(size)
        const likes = guards.map((id) => Math.exp(s.bodyguard(id, pack)))
        const fools = jesters.map((id) => Math.exp(s.jester(id)))
        let total = 0
        for (const a of seers) {
          const forSeer = Math.exp(base + s.seer(a, pack))
          for (let j = 0; j < jesters.length; j++) {
            const b = jesters[j]!
            if (b === a) continue
            for (let g = 0; g < guards.length; g++) {
              const c = guards[g]!
              if (c !== null && (c === a || c === b)) continue
              const p = forSeer * fools[j]! * likes[g]!
              total += p
              seer[a]! += p
              jester[b]! += p
              if (c !== null) guard[c]! += p
            }
          }
        }
        return { pack, seer, jester, guard, total }
      })
      const all = shares.reduce((sum, x) => sum + x.total, 0)
      loss += Math.log(all)
      // Truth minus expectation is the gradient of the log-likelihood.
      for (const x of shares) {
        const part = (row: readonly number[]) => row.map((p) => -p / all)
        if (x.total > all * 1e-6) place(x.pack, part(x.seer), part(x.jester), part(x.guard), -x.total / all)
      }
      const only = (id: number | null) => Array.from({ length: size }, (_, k) => (k === id ? 1 : 0))
      place(truth.pack, only(truth.seer), only(truth.jester), only(truth.guard), 1)
    }
    const [w, g, m1, v1] = [rows(weights), rows(gradient), rows(m), rows(v)]
    w.forEach((row, r) => row.forEach((_, i) => {
      const slope = g[r]![i]! - L2 * row[i]!
      m1[r]![i] = 0.9 * m1[r]![i]! + 0.1 * slope
      v1[r]![i] = 0.99 * v1[r]![i]! + 0.01 * slope * slope
      row[i]! += (RATE * m1[r]![i]! / (1 - 0.9 ** step)) / (Math.sqrt(v1[r]![i]! / (1 - 0.99 ** step)) + 1e-8)
    }))
    if (step % 50 === 0) console.log(`${level} step ${step} loss ${(loss / GAMES).toFixed(3)}`)
  }

  writeFileSync(fileFor(level), `// Generated by scripts/fit-solver.ts. Do not edit.
import type { Weights } from './solver.ts'

export const ${level}Weights: Weights = {
  solo: {
${SPECIAL.map((r) => `    ${r}: ${table(SOLO, weights.solo[r])},`).join('\n')}
  },
  seerWolf: ${table(SEER_WOLF, weights.seerWolf)},
  guardWolf: ${table(GUARD_WOLF, weights.guardWolf)},
  pack: ${table(PACK, weights.pack)},
}
`)
}

const only = process.argv[3] as Difficulty | undefined
if (only) await fit(only)
else {
  // The solver imports every level's weights, so each file must exist before the first fit.
  for (const level of LEVELS) if (!existsSync(fileFor(level))) throw new Error(`missing ${fileURLToPath(fileFor(level))}`)
  const run = promisify(execFile)
  const done = await Promise.all(LEVELS.map((level) => run(process.execPath, [fileURLToPath(import.meta.url), String(GAMES), level])))
  console.log(done.map((d) => d.stdout.trim()).join('\n'))
}
