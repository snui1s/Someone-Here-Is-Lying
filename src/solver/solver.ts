import type { Mode, PlayerId, PublicGame, Role } from '../engine/types.ts'
import { isWolf, ROLE_SETS } from '../engine/game.ts'
import { featuresOf, type Features } from './features.ts'
import { WEIGHTS } from './weights.ts'

/** Roles indexed by player id. */
export type Assignment = readonly Role[]
export type Special = Exclude<Role, 'villager'>

export interface Weights {
  readonly solo: Readonly<Record<Special, readonly number[]>>
  /** Seer with each wolf, bodyguard with each wolf, and the two wolves together. */
  readonly seerWolf: readonly number[]
  readonly guardWolf: readonly number[]
  readonly pack: readonly number[]
}

/** The wolves, in the order `ROLE_SETS` lists them. Two plain wolves are interchangeable. */
export type Pack = readonly PlayerId[]

/** Who holds each special role. Everyone else is a villager. */
export interface Seats {
  readonly pack: Pack
  readonly seer: PlayerId
  readonly jester: PlayerId
  readonly bodyguard: PlayerId | null
}

export const packRoles = (mode: Mode) => ROLE_SETS[mode].filter(isWolf) as ('wolf' | 'cub')[]
const seatsIn = (mode: Mode): PlayerId[] => ROLE_SETS[mode].map((_, id) => id)

function allPacks(mode: Mode): Pack[] {
  const ids = seatsIn(mode)
  const [first, second] = packRoles(mode)
  if (second === undefined) return ids.map((id) => [id])
  return ids.flatMap((a) => ids.filter((b) => (first === second ? b > a : b !== a)).map((b) => [a, b]))
}

const others = (mode: Mode, pack: Pack) => seatsIn(mode).filter((id) => !pack.includes(id))

function* seatings(mode: Mode, pack: Pack, seers: readonly PlayerId[], jesters: readonly PlayerId[], guards: readonly (PlayerId | null)[]): Generator<Seats> {
  for (const seer of seers) for (const jester of jesters) {
    if (jester === seer) continue
    for (const bodyguard of guards) if (bodyguard === null || (bodyguard !== seer && bodyguard !== jester)) yield { pack, seer, jester, bodyguard }
  }
}

export function toAssignment(mode: Mode, seats: Seats): Assignment {
  const roles = ROLE_SETS[mode].map((): Role => 'villager')
  packRoles(mode).forEach((role, i) => (roles[seats.pack[i]!] = role))
  roles[seats.seer] = 'seer'
  roles[seats.jester] = 'jester'
  if (seats.bodyguard !== null) roles[seats.bodyguard] = 'bodyguard'
  return roles
}

export function allAssignments(mode: Mode): Assignment[] {
  return allPacks(mode).flatMap((pack) => {
    const free = others(mode, pack)
    return [...seatings(mode, pack, free, free, mode === 'easy' ? [null] : free)].map((s) => toAssignment(mode, s))
  })
}

/** Which seats the public record leaves open, once the wolves are assumed. */
export interface Openings {
  readonly pack: Pack
  readonly seers: readonly PlayerId[]
  readonly jesters: readonly PlayerId[]
  readonly guards: readonly (PlayerId | null)[]
}

/**
 * What must hold if these were the wolves, or null if they cannot be. The wolves alone decide
 * when the game ends, apart from a jester voted out, so the other roles can be checked one by one.
 */
function openingsFor(game: PublicGame, pack: Pack): Openings | null {
  const roles = packRoles(game.mode)
  const cub = roles.indexOf('cub') < 0 ? null : pack[roles.indexOf('cub')]!
  const alive = new Set(game.players.map((p) => p.id))
  const free = others(game.mode, pack)
  let jesters: readonly PlayerId[] = free
  let guards: readonly (PlayerId | null)[] = game.mode === 'easy' ? [null] : free
  const left = () => pack.filter((id) => alive.has(id)).length
  const wolvesHold = () => left() > 0 && left() * 2 >= alive.size

  for (const [index, event] of game.events.entries()) {
    const next = game.events[index + 1]
    const ends = next?.type === 'gameOver'
    if (event.type === 'dawn') {
      if (event.died === null) guards = guards.filter((id) => id !== null && alive.has(id))
      else {
        if (pack.includes(event.died)) return null
        alive.delete(event.died)
      }
      if (ends !== wolvesHold()) return null
    }
    if (event.type === 'vote') {
      if (event.eliminated === null) {
        if (ends) return null
        continue
      }
      const out = event.eliminated
      if (event.wolf !== pack.includes(out)) return null
      alive.delete(out)
      // Only a cub takes someone along, and it always does.
      if ((next?.type === 'drag') !== (out === cub)) return null
      if (out === cub) continue
      const decided = left() === 0 || wolvesHold()
      if (decided && !ends) return null
      if (!decided) jesters = ends ? jesters.filter((id) => id === out) : jesters.filter((id) => id !== out)
    }
    if (event.type === 'drag') {
      if (pack.includes(event.victim)) return null
      alive.delete(event.victim)
      if (ends !== (left() === 0 || wolvesHold())) return null
    }
  }
  return jesters.length > 0 && guards.length > 0 ? { pack, seers: free, jesters, guards } : null
}

export const openingsOf = (game: PublicGame): Openings[] =>
  allPacks(game.mode).flatMap((pack) => openingsFor(game, pack) ?? [])

/** Whether the public record allows these roles at all. */
export function isPossible(game: PublicGame, roles: Assignment): boolean {
  return openingsOf(game).some(({ pack, seers, jesters, guards }) =>
    [...seatings(game.mode, pack, seers, jesters, guards)].some((seats) => toAssignment(game.mode, seats).every((role, id) => role === roles[id])),
  )
}

const dot = (weights: readonly number[], values: readonly number[]) => {
  let sum = 0
  for (let i = 0; i < weights.length; i++) sum += weights[i]! * values[i]!
  return sum
}

/** Log-likelihoods, up to a constant, split so that each pack needs working out only once. */
export interface Scores {
  pack(pack: Pack): number
  seer(id: PlayerId, pack: Pack): number
  jester(id: PlayerId): number
  bodyguard(id: PlayerId | null, pack: Pack): number
}

export function scorer(mode: Mode, features: Features, weights: Weights): Scores {
  const solo = (role: Special) => features.solo.map((v) => dot(weights.solo[role], v))
  const table = (rows: readonly (readonly (readonly number[])[])[], w: readonly number[]) => rows.map((row) => row.map((v) => dot(w, v)))
  const roles = packRoles(mode)
  const wolves = roles.map(solo)
  const [seer, jester, bodyguard] = [solo('seer'), solo('jester'), solo('bodyguard')]
  const seerWolf = table(features.seerWolf, weights.seerWolf)
  const guardWolf = table(features.guardWolf, weights.guardWolf)
  const together = table(features.pack, weights.pack)
  return {
    pack: (pack) => pack.reduce((sum, id, i) => sum + wolves[i]![id]!, 0) + (pack.length > 1 ? together[pack[0]!]![pack[1]!]! : 0),
    seer: (id, pack) => pack.reduce((sum, wolf) => sum + seerWolf[id]![wolf]!, seer[id]!),
    jester: (id) => jester[id]!,
    bodyguard: (id, pack) => (id === null ? 0 : pack.reduce((sum, wolf) => sum + guardWolf[id]![wolf]!, bodyguard[id]!)),
  }
}

interface Ranked {
  readonly roles: Assignment
  readonly score: number
}

/** The best explanations of the public record, best first. */
export function rank(game: PublicGame, howMany: number): Ranked[] {
  const scores = scorer(game.mode, featuresOf(game), WEIGHTS[game.mode])
  const top: { seats: Seats; score: number }[] = []
  for (const { pack, seers, jesters, guards } of openingsOf(game)) {
    const base = scores.pack(pack)
    const seer = new Map(seers.map((id) => [id, scores.seer(id, pack)]))
    const guard = new Map(guards.map((id) => [id, scores.bodyguard(id, pack)]))
    for (const seats of seatings(game.mode, pack, seers, jesters, guards)) {
      const score = base + seer.get(seats.seer)! + scores.jester(seats.jester) + guard.get(seats.bodyguard)!
      if (top.length === howMany && score <= top.at(-1)!.score) continue
      const at = top.findIndex((t) => t.score < score)
      top.splice(at < 0 ? top.length : at, 0, { seats, score })
      if (top.length > howMany) top.pop()
    }
  }
  return top.map(({ seats, score }) => ({ roles: toAssignment(game.mode, seats), score }))
}

export interface Solution {
  readonly best: Assignment
  /** Score distance between first and second place. */
  readonly gap: number
}

export function solve(game: PublicGame): Solution {
  if (game.events.at(-1)?.type !== 'gameOver') throw new Error('the game is not finished')
  const [first, second] = rank(game, 2)
  if (!first) throw new Error('the public record allows no assignment')
  return { best: first.roles, gap: second ? first.score - second.score : Infinity }
}
