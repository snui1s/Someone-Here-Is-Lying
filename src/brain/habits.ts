import type { PlayerId, Reason } from '../engine/types.ts'
import { attackedBy, isMild, struckBy, type Facts } from './facts.ts'
import { cameToTheRescue, lookedElsewhere } from './record.ts'

/** Attacks on one player in a day before it looks like an obsession. */
const OBSESSED = 3

const known = new WeakMap<Facts, ReadonlyMap<PlayerId, readonly Reason[]>>()

/**
 * Odd ways of talking that anyone could point at, by player. They need no vote and no death,
 * so there is something to argue about from the first day.
 */
export function habitsOf(facts: Facts, id: PlayerId): readonly Reason[] {
  let all = known.get(facts)
  if (!all) {
    all = readHabits(facts)
    known.set(facts, all)
  }
  return all.get(id) ?? []
}

function readHabits(facts: Facts): Map<PlayerId, Reason[]> {
  const habits = new Map<PlayerId, Reason[]>()
  const note = (id: PlayerId, reason: Reason) => habits.set(id, [...(habits.get(id) ?? []), reason])
  const favours = new Map<PlayerId, Set<PlayerId>>()
  const firstVictim = facts.victims.find((v) => v.day === 1)?.victim

  const byDay = new Map<number, Facts['said'][number][]>()
  for (const s of facts.said) {
    const key = s.day * 100 + s.speaker
    const lines = byDay.get(key)
    if (lines) lines.push(s)
    else byDay.set(key, [s])
  }

  for (const lines of byDay.values()) {
    const { day, speaker } = lines[0]!
    const attacks: PlayerId[] = []
    const accused: PlayerId[] = []
    const pointed: PlayerId[] = []
    const vouchedFor = new Set<PlayerId>()
    const pal = facts.friendOf.get(speaker)
    let shielded = false
    for (const { intent } of lines) {
      // A name given because one of two had to be says nothing about whom they are after.
      const isForced = intent.type === 'accuse' && isMild(intent)
      if (!isForced && (intent.type === 'accuse' || intent.type === 'question' || intent.type === 'press')) attacks.push(intent.target)
      if (!isForced && intent.type === 'accuse') accused.push(intent.target)
      if (intent.type !== 'vote' && !isMild(intent)) pointed.push(...struckBy(intent))
      const friend = intent.type === 'defend' ? intent.target : intent.type === 'side' ? intent.with : null
      if (friend !== null) favours.set(speaker, (favours.get(speaker) ?? new Set()).add(friend))
      // Among friends it is no mystery why, so it is held against them in another way.
      if (friend !== null && friend === pal) shielded ||= intent.type === 'side' || (intent.type === 'defend' && (intent.reason.kind === 'gut' || intent.reason.kind === 'friend'))
      else if (intent.type === 'defend' && intent.reason.kind === 'gut') vouchedFor.add(intent.target)
    }
    if (day === 0) {
      const chased = lines.some(({ intent }) => firstVictim !== undefined && intent.type !== 'side' && attackedBy(intent) === firstVictim)
      if (chased) note(speaker, { kind: 'asked_victim', day, victim: firstVictim! })
      continue
    }
    if (attacks.length >= OBSESSED && attacks.every((id) => id === attacks[0]) && !lookedElsewhere(facts, speaker, attacks[0]!, day)) note(speaker, { kind: 'hounded', day, against: attacks[0]! })
    for (const id of vouchedFor) if (cameToTheRescue(facts, speaker, id, day)) note(speaker, { kind: 'vouched', day, for: id })
    if (shielded) note(speaker, { kind: 'shielded', day, for: pal! })
    const [from] = accused
    const to = accused.at(-1)
    if (from !== undefined && to !== undefined && from !== to && pointed.indexOf(from) < pointed.indexOf(to)) note(speaker, { kind: 'switched', day, from, to })
    if (!lines.some(({ intent }) => intent.type === 'accuse') && dodged(facts, speaker, day)) note(speaker, { kind: 'dodged', day })
  }

  for (const [id, friends] of favours) for (const friend of friends) if (friend !== facts.friendOf.get(id) && favours.get(friend)?.has(id) && !haveClashed(facts, id, friend)) note(id, { kind: 'cosy', with: friend })
  return habits
}

/** Whether either of them has ever gone after the other. A mere question is no attack. */
const haveClashed = (facts: Facts, a: PlayerId, b: PlayerId): boolean =>
  facts.said.some(({ speaker, intent }) => intent.type !== 'question' && ((speaker === a && attackedBy(intent) === b) || (speaker === b && attackedBy(intent) === a)))

/** Asked an open question that day, and gave an answer that names nobody. */
function dodged(facts: Facts, id: PlayerId, day: number): boolean {
  const today = facts.said.filter((s) => s.day === day)
  const asked = today.findIndex((s) => s.intent.type === 'question' && s.intent.target === id && s.intent.reason.kind === 'gut')
  return asked >= 0 && today.slice(asked).some((s) => s.speaker === id && s.intent.type === 'deny')
}

/** Whom a habit involves besides the player it belongs to. */
export function involves(habit: Reason, id: PlayerId): boolean {
  switch (habit.kind) {
    case 'hounded':
      return habit.against === id
    case 'vouched':
    case 'shielded':
      return habit.for === id
    case 'cosy':
      return habit.with === id
    case 'switched':
      return habit.from === id || habit.to === id
    case 'asked_victim':
      return habit.victim === id
    default:
      return false
  }
}
