import { isWolf } from '../engine/game.ts'
import type { PlayerId, PlayerView, Reason } from '../engine/types.ts'
import { accusersOf, type Facts } from './facts.ts'

/* Plans that are laid on one day and collected on the next, read back from the public record. */

/** "If I die tonight, look at `about`." */
export interface Word {
  readonly by: PlayerId
  readonly about: PlayerId
  readonly day: number
}

/** The word somebody left behind on that day. */
export function wordOn(facts: Facts, day: number): Word | null {
  const said = facts.said.find((s) => s.day === day && s.intent.type === 'bequeath')
  return said?.intent.type === 'bequeath' ? { by: said.speaker, about: said.intent.target, day } : null
}

/** Yesterday's word, and whether the night made it count. Null when a vote took either of them first. */
export function wordSince(facts: Facts, today: number): (Word & { readonly died: boolean }) | null {
  const word = wordOn(facts, today - 1)
  if (word === null || !facts.alive.includes(word.about)) return null
  const died = victimOn(facts, today) === word.by
  return died || facts.alive.includes(word.by) ? { ...word, died } : null
}

const victimOn = (facts: Facts, day: number): PlayerId | null => facts.victims.find((v) => v.day === day)?.victim ?? null

/** Whether someone who left word that night was gone the next morning. */
export const cameTrue = (facts: Facts, by: PlayerId, day: number): boolean => victimOn(facts, day + 1) === by

/** Whom somebody's death on the night before `day` points at: the one they left word about, the one still here whom they last went after, or else the one who got their vote. */
function blamedFor(facts: Facts, victim: PlayerId, day: number, aloud: boolean): PlayerId | null {
  const word = wordOn(facts, day - 1)
  if (word?.by === victim) return facts.alive.includes(word.about) ? word.about : null
  const accused = facts.said.flatMap((s) => (s.day === day - 1 && s.speaker === victim && s.intent.type === 'accuse' && facts.alive.includes(s.intent.target) ? [s.intent.target] : []))
  const voted = facts.votes.find((v) => v.day === day - 1 && v.voter === victim)?.target
  return accused.at(-1) ?? (!aloud && voted !== undefined && facts.alive.includes(voted) ? voted : null)
}

/** Someone who says they can see or guard dies for that, whomever they were after. */
const hasPower = (facts: Facts, id: PlayerId): boolean => ['seer', 'bodyguard'].includes(facts.held.get(id)?.role ?? 'villager')

/**
 * Whom the pack can have blamed for the death of `victim` on the night before `view.day`. It comes to the
 * same thing at night, when they weigh it, and in the morning, when they make use of it. Null when the death
 * would point at the pack, and when whoever dies matters for another reason, for then nobody thinks of the blame.
 * With `aloud` only what the victim said counts. A mere vote is worth using, not worth killing for.
 */
export function frameOf(facts: Facts, view: PlayerView, victim: PlayerId, aloud = true): PlayerId | null {
  const yesterday = view.day - 1
  const pack = [view.self, ...(view.pack ?? [])]
  const blamed = blamedFor(facts, victim, view.day, aloud)
  // Having a jester voted out would hand the win to somebody else.
  if (view.mode === 'easy' || blamed === null || pack.includes(blamed) || facts.jesterClaimers.has(blamed)) return null
  // After a night without a death the pack comes back for whoever got away.
  if (hasPower(facts, victim) || (yesterday > 0 && victimOn(facts, yesterday) === null)) return null
  // A word left behind outweighs whatever else they said that day.
  if (wordOn(facts, yesterday)?.by === victim) return blamed
  const isOnTrail = pack.some((wolf) => accusersOf(facts, wolf, yesterday).includes(victim) || facts.votes.some((v) => v.day === yesterday && v.voter === victim && v.target === wolf))
  return isOnTrail ? null : blamed
}

export interface Frame {
  readonly victim: PlayerId
  readonly onto: PlayerId
  /** What there is to say about it. */
  readonly reason: Reason
}

/** The pack's own work, the morning after. */
export function frameLaid(facts: Facts, view: PlayerView): Frame | null {
  const victim = victimOn(facts, view.day)
  if (!isWolf(view.role) || victim === null || victim !== view.lastAttack) return null
  const onto = frameOf(facts, view, victim, false)
  if (onto === null) return null
  const word = wordOn(facts, view.day - 1)
  const spoke = facts.said.some((s) => s.speaker === victim && s.intent.type === 'accuse' && s.intent.target === onto)
  return { victim, onto, reason: word?.by === victim ? { kind: 'left_word', day: word.day, by: victim } : { kind: spoke ? 'victim_suspected' : 'victim_voted', day: view.day, victim } }
}

/** Whether a reason holds the death of this player against somebody. */
export const isBlameFor = (reason: Reason, victim: PlayerId): boolean =>
  ((reason.kind === 'victim_suspected' || reason.kind === 'victim_voted') && reason.victim === victim) || (reason.kind === 'left_word' && reason.by === victim)

export interface Push extends Frame {
  readonly by: PlayerId
  /** Position in `facts.said`. */
  readonly at: number
}

/** The first line of the day to hold last night's death against somebody, or against `onto`. Anyone may say it, and whoever arranged the death would like to. */
export function pushOn(facts: Facts, day: number, onto?: PlayerId): Push | null {
  const victim = victimOn(facts, day)
  if (victim === null) return null
  const at = facts.said.findIndex((s) => s.day === day && ((s.intent.type === 'accuse' && !s.intent.links) || s.intent.type === 'question') && (onto === undefined || s.intent.target === onto) && isBlameFor(s.intent.reason, victim))
  const said = facts.said[at]
  if (said === undefined || (said.intent.type !== 'accuse' && said.intent.type !== 'question')) return null
  return { victim, onto: said.intent.target, reason: said.intent.reason, by: said.speaker, at }
}

/**
 * Whether being first with it says anything: only when the victim had gone after that very player the day before, and there
 * was no better reason to kill them. Wolves are first about one and a half times as often as others then, and hardly more often otherwise.
 */
export function isTooHandy(facts: Facts, { victim, onto, reason }: Push, day: number): boolean {
  // Anyone may look up how the dead had voted.
  if (reason.kind === 'victim_voted') return false
  if (hasPower(facts, victim)) return false
  const word = wordOn(facts, day - 1)
  return (word?.by === victim && word.about === onto) || facts.said.some((s) => s.day === day - 1 && s.speaker === victim && s.intent.type === 'accuse' && s.intent.target === onto)
}

/** Who has said today that the death points at somebody all too well, by speaking up for them or by turning on whoever pushed it. */
export const doubtersOfPush = (facts: Facts, day: number): PlayerId[] => {
  const victim = victimOn(facts, day)
  // Whoever keeps at it is still one person.
  return victim === null ? [] : [...new Set(facts.said.flatMap((s) => (s.day === day && 'reason' in s.intent && ((s.intent.type === 'defend' && isBlameFor(s.intent.reason, victim)) || s.intent.reason.kind === 'quick_to_blame') ? [s.speaker] : [])))]
}
