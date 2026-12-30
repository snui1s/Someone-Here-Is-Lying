import { describe, expect, it } from 'vitest'
import { ROLE_SETS } from '../engine/game.ts'
import type { Difficulty, Role } from '../engine/types.ts'
import { pointsFor } from './score.ts'

const total = (points: readonly number[]) => points.reduce((a, b) => a + b, 0)
const LEVELS: readonly Difficulty[] = ['easy', 'normal', 'hard']
/** The same roles, with the players at these two places trading theirs. */
const traded = (roles: readonly Role[], a: number, b: number) => roles.map((role, id) => (id === a ? roles[b]! : id === b ? roles[a]! : role))

describe('points', () => {
  it.each(LEVELS)('add up to 100 for a full answer on %s', (level) => {
    expect(total(pointsFor(ROLE_SETS[level], ROLE_SETS[level], level))).toBe(100)
  })

  it.each(LEVELS)('are never given for a villager on %s, since those are whoever is left over', (level) => {
    const points = pointsFor(ROLE_SETS[level], ROLE_SETS[level], level)
    ROLE_SETS[level].forEach((role, id) => expect(points[id]! > 0).toBe(role !== 'villager'))
  })

  it('go down by the role that was missed', () => {
    const roles = ROLE_SETS.hard
    const [seer, villager] = [roles.indexOf('seer'), roles.indexOf('villager')]
    const points = pointsFor(roles, traded(roles, seer, villager), 'hard')
    expect(points[seer]).toBe(0)
    expect(points[villager]).toBe(0)
    expect(total(points)).toBe(80)
  })

  it('are worth more for the wolf than for the cub, whom the game may announce', () => {
    const points = pointsFor(ROLE_SETS.hard, ROLE_SETS.hard, 'hard')
    expect(points[ROLE_SETS.hard.indexOf('wolf')]).toBeGreaterThan(points[ROLE_SETS.hard.indexOf('cub')]!)
  })

  it('are halved for taking the wolf for the cub and the other way round', () => {
    const roles = ROLE_SETS.hard
    const [wolf, cub] = [roles.indexOf('wolf'), roles.indexOf('cub')]
    const points = pointsFor(roles, traded(roles, wolf, cub), 'hard')
    expect(points[wolf]).toBe(15)
    expect(points[cub]).toBe(5)
    expect(total(points)).toBe(80)
  })
})
