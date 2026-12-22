import type { PlayerId, SpeechIntent } from '../engine/types.ts'
import { attackedBy, type Facts } from './facts.ts'

/** What the whole table is talking about. */
export interface Topic {
  readonly kind: 'wolf_claim' | 'threat' | 'false_claim' | 'role_claim' | 'attack'
  readonly subject: PlayerId
  /** Whoever raised it. */
  readonly by: PlayerId
  readonly heat: number
  /** Position in `facts.said` of the line that started it. */
  readonly since: number
}

/** From here on a topic outranks anything else someone meant to say. */
export const URGENT = 7
/** A wolf named yesterday is still the first thing on everyone's mind. */
const UNSETTLED = 10
const EXPOSED = 5
/** How much of a topic is left after each further line. */
const COOLING = 0.93

function weightOf(intent: SpeechIntent, rivals: boolean): number {
  switch (intent.type) {
    case 'claim_result':
      return intent.isWolf ? 10 : rivals ? 8 : 5
    case 'threaten':
      return 9
    case 'claim_role':
    case 'claim_guard':
      return 5
    case 'accuse':
      return intent.reason.kind === 'gut' || intent.reason.kind === 'hid_role' ? 1.5 : 3
    case 'press':
      return 2
    case 'dispute':
      return 2
    case 'question':
      return intent.reason.kind === 'gut' || intent.reason.kind === 'hid_role' ? 0.7 : 1.5
    case 'side':
      return 1
    default:
      return 0
  }
}

/** Every topic of the day, hottest first. Uses only what everyone heard. */
export function topicsOf(facts: Facts, day: number): Topic[] {
  const topics = new Map<PlayerId, Topic & { readonly peak: number }>()
  const raise = (kind: Topic['kind'], subject: PlayerId, by: PlayerId, weight: number, since: number) => {
    if (!facts.alive.includes(subject) || weight === 0) return
    const old = topics.get(subject)
    // The heaviest thing said about someone decides what the talk is about. The rest only feeds it.
    const lead = !old || weight > old.peak ? { kind, subject, by, since, peak: weight } : old
    topics.set(subject, { ...lead, heat: (old?.heat ?? 0) + weight })
  }

  const start = facts.said.findIndex((s) => s.day === day)
  const today = start < 0 ? facts.said.length : start
  for (const c of facts.claims) {
    if (c.day >= day || !c.isWolf) continue
    if (facts.notWolf.has(c.target)) raise('false_claim', c.speaker, c.target, EXPOSED, today)
    else raise('wolf_claim', c.target, c.speaker, UNSETTLED, today)
  }
  const claimants = new Set(facts.claims.filter((c) => c.day < day).map((c) => c.speaker))
  facts.said.slice(today).forEach(({ speaker, intent }, offset) => {
    for (const [id, topic] of topics) topics.set(id, { ...topic, heat: topic.heat * COOLING })
    const rivals = [...claimants].some((id) => id !== speaker)
    const weight = weightOf(intent, rivals)
    const target = attackedBy(intent)
    if (intent.type === 'claim_result') claimants.add(speaker)
    if (intent.type === 'claim_result' && intent.isWolf) raise('wolf_claim', intent.target, speaker, weight, today + offset)
    // A threat makes the one who utters it the talk of the table.
    else if (intent.type === 'threaten') raise('threat', speaker, intent.target, weight, today + offset)
    else if (target !== null) raise('attack', target, speaker, weight, today + offset)
    else raise('role_claim', speaker, speaker, weight, today + offset)
  })
  return [...topics.values()].sort((a, b) => b.heat - a.heat)
}

/** How many people have gone after `id` today. A named wolf is never talked out. */
export function voicesAgainst(facts: Facts, id: PlayerId, day: number): number {
  return new Set(facts.said.flatMap((s) => (s.day === day && s.intent.type !== 'vote' && attackedBy(s.intent) === id ? [s.speaker] : []))).size
}

const touches = (intent: SpeechIntent, ids: readonly PlayerId[]): boolean => {
  const named = [
    'target' in intent ? intent.target : null,
    ...(intent.type === 'side' ? [intent.with, intent.against] : []),
    ...(intent.type === 'deny' ? [intent.accuser, ...(intent.also ?? [])] : []),
  ]
  return named.some((id) => id !== null && ids.includes(id))
}

/** Whether `id` has had a say on the topic since it came up. A declared vote is not a say. */
export const weighedIn = (facts: Facts, id: PlayerId, { subject, by, since }: Topic): boolean =>
  facts.said.slice(since).some((s) => s.speaker === id && s.intent.type !== 'vote' && touches(s.intent, [subject, by]))
