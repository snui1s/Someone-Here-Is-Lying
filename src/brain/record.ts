import type { PlayerId, Reason, SpeechIntent } from '../engine/types.ts'
import { attackedBy, isMild, speaksFor, strikes, struckBy, turnsOn, type Facts } from './facts.ts'
import { peopleIn } from './thread.ts'

/*
 * What really happened, for whoever is about to hold it against somebody. A charge is only as good
 * as the memory behind it, and everyone at the table heard the same things.
 */

/** Goes after somebody, in whatever way. A pointed question is as good as an accusation. */
const goesAfter = (intent: SpeechIntent, id: PlayerId): boolean => strikes(intent, id) && !isMild(intent)

/** Where in the talk `by` first went after `id` that day. -1 when they never did. */
export const openedOn = (facts: Facts, by: PlayerId, id: PlayerId, day: number): number => facts.said.findIndex((s) => s.day === day && s.speaker === by && goesAfter(s.intent, id))

/** Where in the talk `by` first gave the name of `id` that day, if only because one of two had to be. -1 when they never did. */
export const namedOn = (facts: Facts, by: PlayerId, id: PlayerId, day: number): number =>
  facts.said.findIndex((s) => s.day === day && s.speaker === by && (goesAfter(s.intent, id) || (s.intent.type === 'accuse' && s.intent.target === id)))

/** Whether `by` went after `id` that day before `id` said a word against them. */
export function startedOn(facts: Facts, by: PlayerId, id: PlayerId, day: number): boolean {
  const [theirs, answer] = [openedOn(facts, by, id, day), openedOn(facts, id, by, day)]
  return theirs >= 0 && (answer < 0 || theirs < answer)
}

/** Reasons that give none. */
const EMPTY: readonly Reason['kind'][] = ['gut', 'friend', 'crowd']
/** Whether `by` had anything to go on against `id` that day, whenever they came out with it. */
export const gaveReason = (facts: Facts, by: PlayerId, id: PlayerId, day: number): boolean =>
  facts.said.some((s) => s.day === day && s.speaker === by && s.intent.type !== 'defend' && 'reason' in s.intent && s.intent.target === id && !EMPTY.includes(s.intent.reason.kind))

/** Whether `by` had a hand in going after `id` that day, in words or with a vote. */
export const tookPart = (facts: Facts, by: PlayerId, id: PlayerId, day: number): boolean =>
  facts.said.some((s) => s.day === day && s.speaker === by && (s.intent.type === 'accuse' || s.intent.type === 'vote') && s.intent.target === id)

/** Whether `by` went after anybody else than `id` that day, before it came to the vote. */
export const lookedElsewhere = (facts: Facts, by: PlayerId, id: PlayerId, day: number): boolean =>
  facts.said.some((s) => s.day === day && s.speaker === by && s.intent.type !== 'vote' && !isMild(s.intent) && struckBy(s.intent).some((other) => other !== id))

/** Whether `by` spoke up for `id` that day when somebody else had already gone after them. Before that there is nothing to defend anyone from. */
export function cameToTheRescue(facts: Facts, by: PlayerId, id: PlayerId, day: number): boolean {
  const attack = facts.said.findIndex((s) => s.day === day && s.speaker !== by && goesAfter(s.intent, id))
  return attack >= 0 && facts.said.slice(attack).some((s) => s.day === day && s.speaker === by && s.intent.type === 'defend' && s.intent.target === id)
}

/** Whether the last word `by` had on `id` was a kind one. */
export function madeUpWith(facts: Facts, by: PlayerId, id: PlayerId): boolean {
  const last = facts.said.findLast((s) => s.speaker === by && (goesAfter(s.intent, id) || speaksFor(s.intent, id) || (s.intent.type === 'accept' && s.intent.target === id)))?.intent
  return last !== undefined && !goesAfter(last, id)
}

/** Whether having stood up for `id` on an earlier day is no matter any more: they are no known wolf, and nobody has gone after them today. */
export const isOldNews = (facts: Facts, id: PlayerId, day: number): boolean =>
  day < facts.today && !facts.caught.has(id) && !facts.said.some((s) => s.day === facts.today && goesAfter(s.intent, id))

/** The day on which `id` said they knew who it was, if they have not come out with a name since. */
export function keepsName(facts: Facts, id: PlayerId): number | null {
  const at = facts.said.findLastIndex((s) => s.speaker === id && s.intent.type === 'withhold')
  const isOut = facts.said.slice(at + 1).some((s) => s.speaker === id && s.intent.type !== 'question' && attackedBy(s.intent) !== null)
  return at < 0 || isOut ? null : facts.said[at]!.day
}

/** Whether `id` has told the table that they are the cub, which may still be true, and has not taken it back. */
export const hasConfessed = (facts: Facts, id: PlayerId): boolean => facts.threats.has(id) && facts.held.get(id)?.role === 'cub' && facts.dragged.size === 0

/** Someone who was voted out yesterday without taking along whoever they had sworn to. Null when that one is gone as well, so that there is nobody to point at. */
export function emptyThreat(facts: Facts): { readonly by: PlayerId; readonly whom: PlayerId } | null {
  // Someone went down with them, so they were what they said.
  if ([...facts.dragged.values()].includes(facts.today - 1)) return null
  for (const [by, whom] of facts.threats) {
    const left = facts.caught.get(by) ?? facts.expelled.get(by)
    if (left === facts.today - 1 && facts.alive.includes(whom)) return { by, whom }
  }
  return null
}

/** The friend who turned on `id` today without being provoked, and has not heard a word about it since. Once a day is enough. */
export function jiltedBy(facts: Facts, id: PlayerId): PlayerId | null {
  const friend = facts.friendOf.get(id)
  // Whoever turned on their friend first has nothing to complain about.
  if (friend === undefined || !facts.alive.includes(friend) || !facts.forsaken.has(id)) return null
  const today = facts.said.filter((s) => s.day === facts.today)
  // Wondering about a role is not yet turning on anybody.
  const blow = today.findLastIndex((s) => s.speaker === friend && s.intent.type !== 'dispute' && turnsOn(s.intent, id))
  if (blow < 0 || startedOn(facts, id, friend, facts.today)) return null
  const isSettled = today.some((s, at) => s.speaker === id && s.intent.type !== 'vote' && ((at > blow && peopleIn(s.intent).includes(friend)) || ('reason' in s.intent && s.intent.reason.kind === 'betrayed_me')))
  return isSettled ? null : friend
}
