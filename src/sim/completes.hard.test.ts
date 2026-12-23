import { expect, it } from 'vitest'
import { playGame } from './play.ts'

it('1000 hard games all reach an end', () => {
  for (let i = 0; i < 1000; i++) expect(playGame(`t${i}`, 'hard').state.phase).toBe('over')
}, 120_000)
