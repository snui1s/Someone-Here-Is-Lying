import type { Mode, PlayerId, PublicGame, Role } from '../engine/types.ts'
import { featuresOf, type Features } from './features.ts'
import { WEIGHTS } from './weights.ts'

/** Roles indexed by player id. */
export type Assignment = readonly Role[]

export interface Weights {
  readonly solo: Readonly<Record<Exclude<Role, 'villager'>, readonly number[]>>
  readonly seerWolf: readonly number[]
  readonly guardWolf: readonly number[]
}

/** Who holds each special role. Everyone else is a villager. */
export interface Seats {
  readonly wolf: PlayerId
  readonly seer: PlayerId
  readonly bodyguard: PlayerId | null
  readonly jester: PlayerId
}

function allSeats(mode: Mode): Seats[] {
  const ids = [0, 1, 2, 3, 4, 5, 6, 7]
  const except = (...taken: PlayerId[]) => ids.filter((id) => !taken.includes(id))
  return ids.flatMap((wolf) =>
    except(wolf).flatMap((seer) =>
      except(wolf, seer).flatMap((jester): Seats[] =>
        mode === 'easy' ? [{ wolf, seer, jester, bodyguard: null }] : except(wolf, seer, jester).map((bodyguard) => ({ wolf, seer, jester, bodyguard })),
      ),
    ),
  )
}

function toAssignment(seats: Seats): Assignment {
  const roles = Array<Role>(8).fill('villager')
  roles[seats.wolf] = 'wolf'
  roles[seats.seer] = 'seer'
  if (seats.bodyguard !== null) roles[seats.bodyguard] = 'bodyguard'
  roles[seats.jester] = 'jester'
  return roles
}

export const allAssignments = (mode: Mode): Assignment[] => allSeats(mode).map(toAssignment)

/** Whether the public record allows these roles at all. */
export function isPossible(game: PublicGame, roles: Assignment): boolean {
  const alive = new Set(game.players.map((p) => p.id))
  for (const [index, event] of game.events.entries()) {
    const endsGame = game.events[index + 1]?.type === 'gameOver'
    if (event.type === 'dawn') {
      if (event.died === null) {
        const guard = roles.indexOf('bodyguard')
        if (!alive.has(guard)) return false
      } else {
        if (roles[event.died] === 'wolf') return false
        alive.delete(event.died)
      }
    }
    if (event.type === 'vote' && event.eliminated !== null) {
      alive.delete(event.eliminated)
      const role = roles[event.eliminated]
      const leavesTwo = alive.size === 2
      if (endsGame) {
        if (role !== 'wolf' && role !== 'jester' && !leavesTwo) return false
      } else if (role === 'wolf' || role === 'jester') return false
    }
    // Two left with the wolf among them always ends the game, and nothing else does at night.
    if (event.type === 'dawn' && endsGame !== (alive.size === 2)) return false
  }
  return true
}

const dot = (weights: readonly number[], values: readonly number[]) =>
  weights.reduce((sum, w, i) => sum + w * values[i]!, 0)

/** Scores seats as a log-likelihood, up to a constant. */
export function scorer(features: Features, weights: Weights): (seats: Seats) => number {
  const solo = (role: Exclude<Role, 'villager'>) => features.solo.map((v) => dot(weights.solo[role], v))
  const wolf = solo('wolf')
  const seer = solo('seer')
  const bodyguard = solo('bodyguard')
  const jester = solo('jester')
  const seerWolf = features.seerWolf.map((row) => row.map((v) => dot(weights.seerWolf, v)))
  const guardWolf = features.guardWolf.map((row) => row.map((v) => dot(weights.guardWolf, v)))
  return (s) =>
    wolf[s.wolf]! +
    seer[s.seer]! +
    seerWolf[s.seer]![s.wolf]! +
    (s.bodyguard === null ? 0 : bodyguard[s.bodyguard]! + guardWolf[s.bodyguard]![s.wolf]!) +
    jester[s.jester]!
}

export function possibleSeats(game: PublicGame): Seats[] {
  return allSeats(game.mode).filter((seats) => isPossible(game, toAssignment(seats)))
}

interface Ranked {
  readonly roles: Assignment
  readonly score: number
}

export interface Solution {
  /** Every possible assignment, best first. */
  readonly ranking: readonly Ranked[]
  /** Score distance between first and second place. */
  readonly gap: number
}

export function solve(game: PublicGame): Solution {
  if (game.events.at(-1)?.type !== 'gameOver') throw new Error('the game is not finished')
  const score = scorer(featuresOf(game), WEIGHTS[game.mode])
  const ranking = possibleSeats(game)
    .map((seats) => ({ roles: toAssignment(seats), score: score(seats) }))
    .sort((a, b) => b.score - a.score)
  const [first, second] = ranking
  if (!first) throw new Error('the public record allows no assignment')
  return { ranking, gap: second ? first.score - second.score : Infinity }
}
