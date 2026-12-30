import { isWolf } from '../engine/game.ts'
import type { Difficulty, Role } from '../engine/types.ts'

/** The viewer names these. Whoever is left over is a villager, so those are worth nothing. */
export type KeyRole = Exclude<Role, 'villager'>

/** What finding each player with that role is worth. A whole game adds up to 100. The cub is worth least, since the game itself announces one that is voted out. */
export const POINTS: Readonly<Record<Difficulty, Readonly<Record<KeyRole, number>>>> = {
  easy: { wolf: 40, cub: 0, seer: 30, bodyguard: 0, jester: 30 },
  normal: { wolf: 20, cub: 0, seer: 20, bodyguard: 20, jester: 20 },
  hard: { wolf: 30, cub: 10, seer: 20, bodyguard: 20, jester: 20 },
}

/** What the guess about each player earned. The wrong kind of wolf still found the right side, and earns half. */
export function pointsFor(roles: readonly Role[], guess: readonly Role[], difficulty: Difficulty): number[] {
  return roles.map((role, id) => {
    if (role === 'villager') return 0
    const worth = POINTS[difficulty][role]
    if (guess[id] === role) return worth
    return isWolf(role) && isWolf(guess[id]!) ? worth / 2 : 0
  })
}
