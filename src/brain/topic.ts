import type { PlayerId, SpeechIntent } from '../engine/types.ts'
import { claimedIn, fakeSeers, heldRoles, holdersOf, mayBeSeer, struckBy, strikes, UNIQUE_ROLES, votesWithWolf, type Facts } from './facts.ts'
import { hasConfessed } from './record.ts'
import { wordSince } from './plans.ts'
import { spokenOf } from './thread.ts'

/** What the whole table is talking about. */
export interface Topic {
  readonly kind: 'wolf_claim' | 'seer_proved' | 'fake_seer' | 'jester_claim' | 'retraction' | 'clearing' | 'wolf_vote' | 'wolf_friend' | 'threat' | 'same_role' | 'snapped' | 'slipped' | 'false_claim' | 'role_claim' | 'withheld' | 'floated' | 'left_word' | 'attack'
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
const UNSETTLED = 12
/** Yesterday's vote showed who the real seer was. Nothing else comes up before somebody has said so. */
const PROVED = { unsaid: 60, said: 13 }
const EXPOSED = 8
/** This many people after someone make an inspection that clears them big news. */
const UNDER_FIRE = 2
/** Voted the way yesterday's wolf did. */
const SAME_VOTE = 7.5
/** Friends with yesterday's wolf. */
const CLOSE_TO_WOLF = 5
/** Voting for this one might end the game. */
const RISKY = 9
/** Two players laying claim to one role. */
const CONTESTED = 9
/** Something slipped out that needs explaining. */
const SLIPPED = 8.5
/** Someone said whom to look at if they died, and they did. */
const FULFILLED = 9
/** How much of a topic is left after each further line. */
const COOLING = 0.93

function weightOf(intent: SpeechIntent): number {
  switch (intent.type) {
    case 'claim_result':
      return intent.isWolf ? 14 : 8
    case 'threaten':
      return 9
    // Big enough for the next few people to have a word on it before the talk moves on.
    case 'claim_role':
    case 'claim_guard':
    case 'float':
      return 8
    case 'accuse':
      return intent.reason.kind === 'chose' ? 0.7 : intent.reason.kind === 'gut' || intent.reason.kind === 'hid_role' ? 1.5 : 3
    case 'snap':
    case 'withhold':
    case 'spring':
    case 'unmask':
      return 9
    case 'contest':
      return 3
    case 'bequeath':
      return 5
    case 'press':
      return 2
    case 'dispute':
      return 2
    case 'question':
      return intent.reason.kind === 'gut' || intent.reason.kind === 'hid_role' || intent.reason.kind === 'choose' || intent.reason.kind === 'misquote' || intent.reason.kind === 'sounding' || intent.reason.kind === 'how_saved' || (intent.reason.kind === 'meant_you' && intent.reason.about !== null) ? 0.7 : 1.5
    case 'side':
      return 1
    default:
      return 0
  }
}

const known = new WeakMap<Facts, { readonly day: number; readonly topics: readonly Topic[] }>()

/** Every topic of the day, hottest first. Uses only what everyone heard. */
export function topicsOf(facts: Facts, day: number): readonly Topic[] {
  const last = known.get(facts)
  if (last?.day === day) return last.topics
  const topics = findTopics(facts, day)
  known.set(facts, { day, topics })
  return topics
}

function findTopics(facts: Facts, day: number): Topic[] {
  const topics = new Map<string, Topic & { readonly peak: number }>()
  const raise = (kind: Topic['kind'], subject: PlayerId, by: PlayerId, weight: number, since: number) => {
    if ((!facts.alive.includes(subject) && kind !== 'seer_proved') || weight === 0) return
    // Who holds a role is a matter of its own. Being called a wolf as well does not settle it.
    const key = kind === 'same_role' ? `role:${subject}` : String(subject)
    const old = topics.get(key)
    // The heaviest thing said about someone decides what the talk is about. The rest only feeds it.
    // Whoever says they are the cub is talked about for that and nothing else, whatever an inspection said before or says next.
    const lead = !old || weight > old.peak || kind === 'threat' ? { kind, subject, by, since, peak: kind === 'threat' ? Infinity : weight } : old
    topics.set(key, { ...lead, heat: (old?.heat ?? 0) + weight })
  }

  const start = facts.said.findIndex((s) => s.day === day)
  const today = start < 0 ? facts.said.length : start
  for (const c of facts.standing) {
    if (c.day >= day || !c.isWolf) continue
    if (facts.notWolf.has(c.target)) raise('false_claim', c.speaker, c.target, EXPOSED, today)
    else if (mayBeSeer(facts, c.speaker)) raise('wolf_claim', c.target, c.speaker, UNSETTLED, today)
  }
  const { provenSeer } = facts
  const fakes = fakeSeers(facts)
  if (provenSeer !== null) {
    const hit = facts.standing.find((c) => c.speaker === provenSeer && c.isWolf && facts.caught.get(c.target) === day - 1)
    const said = facts.said.slice(today).some((s) => s.intent.type === 'credit')
    if (hit) raise('seer_proved', provenSeer, hit.target, said ? PROVED.said : PROVED.unsaid, today)
    for (const id of fakes) if (facts.held.get(id)!.since < today) raise('fake_seer', id, provenSeer, CONTESTED, today)
  }
  const word = wordSince(facts, day)
  if (word?.died) raise('left_word', word.about, word.by, FULFILLED, today)
  for (const id of facts.alive) for (const { wolf, day: when } of votesWithWolf(facts, id)) if (when === day - 1) raise('wolf_vote', id, wolf, SAME_VOTE, today)
  for (const [wolf, when] of facts.caught) if (when === day - 1 && facts.friendOf.has(wolf)) raise('wolf_friend', facts.friendOf.get(wolf)!, wolf, CLOSE_TO_WOLF, today)
  for (const role of UNIQUE_ROLES) {
    if (role === 'seer' && provenSeer !== null) continue
    // A proven liar is a matter of its own, not one of two candidates.
    const [first, ...later] = holdersOf(facts, role).filter((id) => facts.held.get(id)!.since < today && !facts.discredited.has(id))
    if (first !== undefined && later.length > 0) raise('same_role', later.at(-1)!, first, CONTESTED, today)
  }
  // Whoever swore to take someone along and is still here has not been forgotten overnight.
  for (const [id, whom] of facts.threats) if (hasConfessed(facts, id) && (facts.held.get(id)?.since ?? Infinity) < today) raise('threat', id, whom, CONTESTED, today)
  const held = heldRoles(facts.said.slice(0, today))
  const attackers = new Map<PlayerId, Set<PlayerId>>()
  const underFire = (id: PlayerId) => (attackers.get(id)?.size ?? 0) >= UNDER_FIRE
  facts.said.slice(today).forEach(({ speaker, intent }, offset) => {
    for (const [id, topic] of topics) topics.set(id, { ...topic, heat: topic.heat * COOLING })
    const weight = weightOf(intent)
    const struck = struckBy(intent)
    const target = struck[0] ?? null
    if (intent.type !== 'vote') for (const id of struck) attackers.set(id, (attackers.get(id) ?? new Set()).add(speaker))
    const role = claimedIn(intent)
    if (role === 'seer' && provenSeer !== null && speaker !== provenSeer) raise('fake_seer', speaker, provenSeer, CONTESTED, today + offset)
    else if (role !== null && held.get(speaker)?.role !== role) {
      const rival = [...held].findLast(([id, h]) => id !== speaker && h.role === role && facts.alive.includes(id) && !facts.discredited.has(id))
      if (rival && UNIQUE_ROLES.includes(role)) raise('same_role', speaker, rival[0], CONTESTED, today + offset)
      if (role === 'jester') raise('jester_claim', speaker, speaker, RISKY, today + offset)
    }
    if (role === 'villager' && UNIQUE_ROLES.includes(held.get(speaker)?.role ?? 'villager')) raise('retraction', speaker, speaker, CONTESTED, today + offset)
    if (role !== null && held.get(speaker)?.role !== role) held.set(speaker, { role, since: today + offset })
    if (intent.type === 'claim_result' && intent.isWolf && mayBeSeer(facts, speaker)) raise('wolf_claim', intent.target, speaker, weight, today + offset)
    else if (intent.type === 'claim_result' && !intent.isWolf && mayBeSeer(facts, speaker) && underFire(intent.target) && intent.target !== speaker) raise('clearing', intent.target, speaker, CONTESTED, today + offset)
    // An outburst or a threat makes the one who utters it the talk of the table.
    else if (intent.type === 'snap') raise('snapped', speaker, intent.target, weight, today + offset)
    else if (intent.type === 'deny' && intent.slip) raise('slipped', speaker, speaker, SLIPPED, today + offset)
    else if (intent.type === 'threaten') raise('threat', speaker, intent.target, weight, today + offset)
    else if (target !== null && isAboutRole(intent) && topics.has(`role:${target}`)) raise('same_role', target, speaker, weight, today + offset)
    else if (target !== null && isAboutRole(intent) && topics.has(`role:${speaker}`)) raise('same_role', speaker, target, weight, today + offset)
    else if (target !== null) raise(intent.type === 'float' ? 'floated' : 'attack', target, speaker, weight, today + offset)
    else raise(intent.type === 'withhold' ? 'withheld' : 'role_claim', speaker, speaker, weight, today + offset)
  })
  return [...topics.values()].sort((a, b) => b.heat - a.heat)
}

/** How many people have gone after `id` today. A named wolf is never talked out. */
export function voicesAgainst(facts: Facts, id: PlayerId, day: number): number {
  return new Set(facts.said.flatMap((s) => (s.day === day && s.intent.type !== 'vote' && strikes(s.intent, id) ? [s.speaker] : []))).size
}

/** Whether a line is about who really holds a role, rather than about anything else someone did. */
const isAboutRole = (intent: SpeechIntent): boolean =>
  intent.type === 'contest' || intent.type === 'dispute' || ('reason' in intent && (intent.reason.kind === 'same_role' || intent.reason.kind === 'late_claim'))

const touches = (intent: SpeechIntent, ids: readonly PlayerId[]): boolean => spokenOf(intent).some((id) => ids.includes(id))

/** Matters where `by` is only the background. Bringing that person up over something else is no say on them. */
const ONE_SIDED: readonly Topic['kind'][] = ['threat', 'seer_proved', 'fake_seer', 'wolf_vote', 'wolf_friend', 'false_claim']

/** Whether `id` has had a say on the topic since it came up. A declared vote is not a say. */
export function weighedIn(facts: Facts, id: PlayerId, { kind, subject, by, since }: Topic): boolean {
  const said = facts.said.slice(since).filter((s) => s.speaker === id && s.intent.type !== 'vote')
  // Whoever takes it for themself has had their say as well.
  if (kind === 'withheld' && said.some((s) => s.intent.type === 'deny' && s.intent.accuser === null)) return true
  if (ONE_SIDED.includes(kind)) return said.some((s) => touches(s.intent, [subject]))
  if (kind !== 'same_role') return said.some((s) => touches(s.intent, [subject, by]))
  // The two of them have to face each other. Everyone else has to speak of the role, or weigh one against the other.
  if (id === subject || id === by) return said.some((s) => touches(s.intent, [id === subject ? by : subject]))
  return said.some((s) => (isAboutRole(s.intent) && touches(s.intent, [subject, by])) || (touches(s.intent, [subject]) && touches(s.intent, [by])))
}

/** Whether nobody but the two people in it has said a word about this. */
export const isUnheeded = (facts: Facts, topic: Topic): boolean =>
  !facts.alive.some((id) => id !== topic.subject && id !== topic.by && weighedIn(facts, id, topic))
