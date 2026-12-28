import { describe, expect, it } from 'vitest'
import type { Difficulty } from '../engine/types.ts'
import * as say from '../speech/phrases.ts'
import { spend } from '../speech/recorded.ts'

const LEVELS = ['easy', 'normal', 'hard'] as const
const GAMES = 100
const CHARGE = new Set<string>([...say.NOTICED.voted_for, ...say.POINT.voted_for, ...say.OUSTED.noticed, ...say.OUSTED.point])

/** How often each game says out loud that somebody voted for an innocent. */
const charges = (level: Difficulty) => Array.from({ length: GAMES }, (_, i) => spend(`stale${i}`, level).lines.filter(({ phrases }) => phrases.some((phrase) => CHARGE.has(phrase))).length)

describe('a charge that fits half the table', () => {
  it.each(LEVELS)('is heard a few times a game at most, in %s', (level) => {
    const times = charges(level)
    expect(times.reduce((sum, n) => sum + n, 0) / GAMES).toBeGreaterThan(0.2)
    expect(times.filter((n) => n > 3).length / GAMES).toBeLessThan(0.03)
  })
})
