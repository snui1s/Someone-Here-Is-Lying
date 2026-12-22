import { describe, expect, it } from 'vitest'
import { publicGame } from '../engine/game.ts'
import { solve } from '../solver/solver.ts'
import { curate, GAP_RANGE, judge } from './curate.ts'
import { playGame } from './play.ts'

const DIFFICULTIES = ['easy', 'normal', 'hard'] as const

describe('judge', () => {
  it.each(DIFFICULTIES)('passes a %s game only when every rule holds', (difficulty) => {
    let passed = 0
    for (let i = 0; i < 150; i++) {
      const { state } = playGame(`j${i}`, difficulty)
      const { ranking, gap } = solve(publicGame(state))
      const right = ranking[0]!.roles.every((role, id) => role === state.players[id]!.role)
      const votes = state.events.filter((e) => e.type === 'vote').length
      const [min, max] = GAP_RANGE[difficulty]
      const expected = right && votes >= 2 && gap >= min && gap < max
      expect(judge(state, difficulty).passed).toBe(expected)
      if (expected) passed++
    }
    expect(passed).toBeGreaterThan(0)
  })

  it('never accepts a tie for first place', () => {
    for (const [min] of Object.values(GAP_RANGE)) expect(min).toBeGreaterThan(0)
  })

  it('hard games have a smaller gap than normal ones', () => {
    expect(GAP_RANGE.hard[1]).toBeLessThanOrEqual(GAP_RANGE.normal[0])
  })
})

describe('curate', () => {
  it.each(DIFFICULTIES)('finds a passing %s game and always the same one', (difficulty) => {
    const first = curate('hello', difficulty)
    expect(first.found).toBe(true)
    expect(curate('hello', difficulty)).toEqual(first)
    if (first.found) expect(judge(first.game.state, difficulty).passed).toBe(true)
  })

  it('returns a simulated game untouched', () => {
    const result = curate('untouched', 'normal')
    if (!result.found) throw new Error('expected a game')
    expect(result.game).toEqual(playGame(result.gameSeed, 'normal'))
  })

  it('reports failure at the attempt limit instead of loosening the rules', () => {
    expect(curate('hello', 'normal', 0)).toEqual({ found: false, attempts: 0 })
    const { attempts } = curate('hello', 'normal')
    expect(curate('hello', 'normal', attempts - 1)).toEqual({ found: false, attempts: attempts - 1 })
  })
})
