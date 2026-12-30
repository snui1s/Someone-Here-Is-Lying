import { expect, it } from 'vitest'
import { playGame } from './play.ts'

// A thousand games in four parts, so that a slow machine does not run out of time halfway through.
it.each([0, 250, 500, 750])('250 normal games from %i on all reach an end', (from) => {
  for (let i = from; i < from + 250; i++) expect(playGame(`t${i}`, 'normal').state.phase).toBe('over')
}, 120_000)
