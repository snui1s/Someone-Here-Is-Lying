// Simulates raw games per difficulty and prints win, pass and length statistics.
// node scripts/report.ts [games]          every difficulty, in parallel
// node scripts/report.ts [games] normal   one difficulty
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Difficulty, GameState } from '../src/engine/types.ts'
import { judge } from '../src/sim/curate.ts'
import { playGame } from '../src/sim/play.ts'

const games = Number(process.argv[2] ?? 1000)
const level = process.argv[3] as Difficulty | undefined

const percent = (n: number, of: number) => (of === 0 ? '-' : `${((n / of) * 100).toFixed(1)}%`)
const mean = (states: GameState[]) => (states.reduce((sum, s) => sum + s.day, 0) / states.length).toFixed(2)
const wins = (states: GameState[]) =>
  (['wolf', 'village', 'jester'] as const).map((w) => `${w} ${percent(states.filter((s) => s.winner === w).length, states.length)}`).join('  ')

function report(difficulty: Difficulty): string {
  const all: GameState[] = []
  const kept: GameState[] = []
  const rejected: Record<string, number> = { too_few_votes: 0, truth_not_first: 0, gap_out_of_range: 0 }
  for (let i = 0; i < games; i++) {
    const { state } = playGame(`report-${i}`, difficulty)
    const verdict = judge(state, difficulty)
    all.push(state)
    if (verdict.passed) kept.push(state)
    else rejected[verdict.why]!++
  }
  return [
    `[${difficulty}] finished ${all.filter((s) => s.phase === 'over').length}/${games}, mean days ${mean(all)}`,
    `  wins, all games:    ${wins(all)}`,
    `  wins, passed games: ${wins(kept)} (n=${kept.length}, mean days ${mean(kept)})`,
    `  passed ${percent(kept.length, games)}  rejected: ${Object.entries(rejected).map(([k, n]) => `${k} ${percent(n, games)}`).join('  ')}`,
  ].join('\n')
}

if (level) console.log(report(level))
else {
  const run = promisify(execFile)
  const self = fileURLToPath(import.meta.url)
  const parts = await Promise.all((['easy', 'normal', 'hard'] as const).map((d) => run(process.execPath, [self, String(games), d])))
  console.log(parts.map((p) => p.stdout.trim()).join('\n'))
}
