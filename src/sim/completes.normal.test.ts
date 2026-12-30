import { expect, it } from 'vitest'
import { gamesOf } from '../testing.ts'

// A thousand games in four parts, so that a slow machine does not run out of time halfway through.
it.each([0, 250, 500, 750])('250 normal games from %i on all reach an end', (from) => {
  for (const { state } of gamesOf('t', 250, from)('normal')) expect(state.phase).toBe('over')
}, 120_000)
