import type { PlayerId } from '../engine/types.ts'
import { attackedBy, isMild, type Facts } from './facts.ts'
import { peopleIn } from './thread.ts'

/**
 * Two people on opposite sides over somebody all day, who never had a word against each other, and
 * voted as one in the end. A pack that plays good cop and bad cop looks like this. So do two honest
 * people who happen to differ, about half as often.
 */
export interface DoubleAct {
  readonly day: number
  readonly attacker: PlayerId
  /** Stood up for `over` out of the blue, and gave no reason. */
  readonly rescuer: PlayerId
  readonly over: PlayerId
}

const known = new WeakMap<Facts, readonly DoubleAct[]>()
export function doubleActs(facts: Facts): readonly DoubleAct[] {
  const found = known.get(facts) ?? [...new Set(facts.said.map((s) => s.day))].flatMap((day) => (day === 0 ? [] : actsOn(facts, day)))
  known.set(facts, found)
  return found
}

function actsOn(facts: Facts, day: number): DoubleAct[] {
  const today = facts.said.filter((s) => s.day === day)
  const votes = new Map(today.flatMap((s) => (s.intent.type === 'vote' ? [[s.speaker, s.intent.target] as const] : [])))
  // Nobody has voted as one yet.
  if (votes.size < 2) return []
  const talk = today.filter((s) => s.intent.type !== 'vote')
  const wentAt = (a: PlayerId, b: PlayerId) => talk.some((s) => s.speaker === a && attackedBy(s.intent) === b && !isMild(s.intent))
  const areFriends = (a: PlayerId, b: PlayerId) => facts.friendOf.get(a) === b
  return talk.flatMap(({ speaker: rescuer, intent }, at) => {
    if (intent.type !== 'defend' || intent.reason.kind !== 'gut') return []
    const over = intent.target
    const before = talk.slice(0, at)
    // Among friends it is no mystery why.
    if (areFriends(rescuer, over) || before.some((s) => s.speaker === rescuer && peopleIn(s.intent).includes(over))) return []
    const attackers = new Set(before.flatMap((s) => ((s.intent.type === 'accuse' || s.intent.type === 'press') && s.intent.target === over ? [s.speaker] : [])))
    return [...attackers].flatMap((attacker) => {
      const vote = votes.get(rescuer)
      const isAct = attacker !== rescuer && vote !== undefined && vote !== over && votes.get(attacker) === vote && !areFriends(attacker, rescuer) && !wentAt(attacker, rescuer) && !wentAt(rescuer, attacker)
      return isAct ? [{ day, attacker, rescuer, over }] : []
    })
  })
}

/** Everyone this player did that with, on which day and over whom. */
export const actsOf = (facts: Facts, id: PlayerId): { readonly day: number; readonly with: PlayerId; readonly over: PlayerId }[] =>
  doubleActs(facts).flatMap(({ day, attacker, rescuer, over }) => (attacker === id ? [{ day, with: rescuer, over }] : rescuer === id ? [{ day, with: attacker, over }] : []))
