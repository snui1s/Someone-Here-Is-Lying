import type { PlayerId, SpeechIntent } from '../engine/types.ts'
import type { Facts, Said } from './facts.ts'

/**
 * Today's first word that may have been said only to see who jumps: a name held back, or a name
 * thrown out, `about`, to see who goes along. Whether it was a trap, nobody else can tell.
 */
export interface Lure {
  readonly by: PlayerId
  /** Position in `facts.said`. */
  readonly at: number
  readonly about: PlayerId | null
}

export function lureOn(facts: Pick<Facts, 'said'>, day: number): Lure | null {
  const at = facts.said.findIndex((s) => s.day === day && (s.intent.type === 'withhold' || s.intent.type === 'float'))
  if (at < 0) return null
  const { speaker, intent } = facts.said[at]!
  return { by: speaker, at, about: intent.type === 'float' ? intent.target : null }
}

/**
 * A name was held back: denies what nobody has said, or flies at whoever kept it. Asking for it is only sensible.
 * A name was thrown out: goes along without a reason of their own.
 */
const isSting = ({ speaker, intent }: Said, { by, about }: Lure): boolean =>
  speaker !== by && speaker !== about &&
  (about === null
    ? (intent.type === 'deny' && intent.accuser === null) || (intent.type === 'accuse' && intent.target === by && intent.reason.kind === 'withheld')
    : intent.type === 'accuse' && intent.target === about && intent.reason.kind === 'gut')

/** Everyone who jumped, in the order they gave themselves away. */
export function bitesOn(facts: Facts, day: number): { readonly by: PlayerId; readonly at: number }[] {
  const lure = lureOn(facts, day)
  if (lure === null) return []
  const found = new Map<PlayerId, number>()
  facts.said.forEach((s, at) => {
    if (at > lure.at && s.day === day && !found.has(s.speaker) && isSting(s, lure)) found.set(s.speaker, at)
  })
  return [...found].map(([by, at]) => ({ by, at }))
}

/** The line in which somebody said today that it had been a trap. */
export const sprungOn = (facts: Facts, day: number): Said | null => facts.said.find((s) => s.day === day && (s.intent.type === 'spring' || s.intent.type === 'unmask')) ?? null

/** Everyone who found something odd about whom `guard` says to have saved. Only the wolves know whom they went for. */
export function doubtersOfSave(facts: Facts, guard: PlayerId, day: number): PlayerId[] {
  const told = facts.said.findIndex((s) => s.day === day && s.speaker === guard && s.intent.type === 'claim_guard')
  if (told < 0) return []
  return [...new Set(facts.said.slice(told).flatMap((s) => ((s.intent.type === 'accuse' || s.intent.type === 'question') && s.intent.target === guard && s.intent.reason.kind === 'odd_save' ? [s.speaker] : [])))]
}

/** Whether someone denied it because a name had been held back. It is nerves then, and no way of asking for votes. */
export function wasStung(facts: Facts, said: Said): boolean {
  const lure = lureOn(facts, said.day)
  return lure !== null && lure.about === null && facts.said.indexOf(said) > lure.at && isSting(said, lure)
}
