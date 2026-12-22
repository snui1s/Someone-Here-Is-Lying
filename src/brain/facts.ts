import type { ClaimedRole, PlayerId, PublicGame, Reason, SpeechIntent, Vote } from '../engine/types.ts'

export interface Said {
  readonly day: number
  readonly speaker: PlayerId
  readonly intent: SpeechIntent
}
type DayVote = Vote & { readonly day: number }
interface Claim {
  readonly speaker: PlayerId
  readonly night: number
  readonly target: PlayerId
  readonly isWolf: boolean
}

/** Public facts derived from the event log. */
export interface Facts {
  readonly alive: readonly PlayerId[]
  readonly said: readonly Said[]
  readonly votes: readonly DayVote[]
  readonly victims: readonly { readonly day: number; readonly victim: PlayerId }[]
  readonly claims: readonly Claim[]
  readonly seerClaimers: ReadonlySet<PlayerId>
  readonly guardClaimers: ReadonlySet<PlayerId>
  readonly jesterClaimers: ReadonlySet<PlayerId>
  /** What each player called themself before the first night. Null when they would not say. */
  readonly introduced: ReadonlyMap<PlayerId, ClaimedRole | null>
  /** The latest role each player claimed since then. */
  readonly story: ReadonlyMap<PlayerId, ClaimedRole>
  /** Votes changed after they were declared. */
  readonly moves: readonly { readonly day: number; readonly voter: PlayerId; readonly from: PlayerId; readonly to: PlayerId }[]
  /** Players who left while the game went on, so none of them was the wolf. */
  readonly notWolf: ReadonlySet<PlayerId>
}

export function readFacts(game: PublicGame): Facts {
  const said: Said[] = []
  const votes: DayVote[] = []
  const victims: { day: number; victim: PlayerId }[] = []
  const claims: Claim[] = []
  const seerClaimers = new Set<PlayerId>()
  const guardClaimers = new Set<PlayerId>()
  const jesterClaimers = new Set<PlayerId>()
  const moves: { day: number; voter: PlayerId; from: PlayerId; to: PlayerId }[] = []
  const introduced = new Map<PlayerId, ClaimedRole | null>()
  const story = new Map<PlayerId, ClaimedRole>()
  const gone: PlayerId[] = []
  let over = false

  for (const event of game.events) {
    if (event.type === 'gameOver') over = true
    if (event.type === 'dawn' && event.died !== null) {
      victims.push({ day: event.day, victim: event.died })
      gone.push(event.died)
    }
    if (event.type === 'vote') {
      votes.push(...event.votes.map((v) => ({ ...v, day: event.day })))
      if (event.eliminated !== null) gone.push(event.eliminated)
    }
    if (event.type !== 'speech') continue
    const { speaker, intent, day } = event
    said.push({ day, speaker, intent })
    if (intent.type === 'claim_result') {
      claims.push({ speaker, night: intent.night, target: intent.target, isWolf: intent.isWolf })
    }
    if (intent.type === 'introduce') introduced.set(speaker, intent.role)
    const role = claimedIn(intent)
    if (role !== null && intent.type !== 'introduce') story.set(speaker, role)
    if (role === 'seer') seerClaimers.add(speaker)
    if (role === 'jester') jesterClaimers.add(speaker)
    if (role === 'bodyguard') guardClaimers.add(speaker)
    if (intent.type === 'vote' && intent.from !== null) moves.push({ day, voter: speaker, from: intent.from, to: intent.target })
  }
  // The last departure may be the one that ended the game.
  if (over) gone.pop()

  return {
    alive: game.players.filter((p) => p.alive).map((p) => p.id),
    said,
    votes,
    victims,
    claims,
    seerClaimers,
    guardClaimers,
    jesterClaimers,
    introduced,
    story,
    moves,
    notWolf: new Set(gone),
  }
}

/** Who this player accused or questioned on a day. */
export const targetsOf = (facts: Facts, speaker: PlayerId, day: number): PlayerId[] =>
  facts.said.flatMap((s) =>
    s.day === day && s.speaker === speaker && (s.intent.type === 'accuse' || s.intent.type === 'question')
      ? [s.intent.target]
      : [],
  )

export const accusersOf = (facts: Facts, target: PlayerId, day: number): PlayerId[] =>
  facts.said.flatMap((s) =>
    s.day === day && s.intent.type !== 'vote' && s.intent.type !== 'dispute' && attackedBy(s.intent) === target ? [s.speaker] : [],
  )

/** The role a sentence claims for its speaker, if any. */
function claimedIn(intent: SpeechIntent): ClaimedRole | null {
  switch (intent.type) {
    case 'introduce':
    case 'claim_role':
      return intent.role
    case 'claim_result':
      return 'seer'
    case 'claim_guard':
      return 'bodyguard'
    default:
      return null
  }
}

/** Who a sentence is aimed against, if anyone. */
export function attackedBy(intent: SpeechIntent): PlayerId | null {
  switch (intent.type) {
    case 'accuse':
    case 'question':
    case 'press':
    case 'dispute':
    case 'vote':
      return intent.target
    case 'side':
      return intent.against
    case 'claim_result':
      return intent.isWolf ? intent.target : null
    default:
      return null
  }
}

/** What was said since `id` last spoke today. A declared vote does not count as answering. */
function sinceSpoke(facts: Facts, id: PlayerId, day: number): readonly Said[] {
  const today = facts.said.filter((s) => s.day === day)
  return today.slice(today.findLastIndex((s) => s.speaker === id && s.intent.type !== 'vote') + 1).filter((s) => s.speaker !== id)
}

/** Attacks on `id` today that still wait for an answer. */
export const unanswered = (facts: Facts, id: PlayerId, day: number): Said[] =>
  sinceSpoke(facts, id, day).filter((s) => attackedBy(s.intent) === id && facts.alive.includes(s.speaker))

/** People who defended themselves to `id` since `id` last spoke. */
export const answersTo = (facts: Facts, id: PlayerId, day: number): Said[] =>
  sinceSpoke(facts, id, day).filter((s) => s.intent.type === 'deny' && s.intent.accuser === id && facts.alive.includes(s.speaker))

export interface Quarrel {
  readonly attacker: PlayerId
  readonly target: PlayerId
}

/** Today's latest quarrel between two others, where the attacked side has spoken up. */
export function quarrelWithout(facts: Facts, id: PlayerId, day: number): Quarrel | null {
  const reply = facts.said.findLast(
    (s) => s.day === day && s.intent.type === 'deny' && s.intent.accuser !== null && s.intent.accuser !== id && s.speaker !== id &&
      facts.alive.includes(s.speaker) && facts.alive.includes(s.intent.accuser),
  )
  if (reply?.intent.type !== 'deny' || reply.intent.accuser === null) return null
  return { attacker: reply.intent.accuser, target: reply.speaker }
}

/** Claimed roles other than one's own that are still on the table. */
export function claimants(facts: Facts, id: PlayerId): { player: PlayerId; role: ClaimedRole }[] {
  const of = (players: ReadonlySet<PlayerId>, role: ClaimedRole) =>
    [...players].filter((p) => p !== id && facts.alive.includes(p)).map((player) => ({ player, role }))
  return [...of(facts.seerClaimers, 'seer'), ...of(facts.jesterClaimers, 'jester')]
}

/** Accused one player, then voted for another on the same day. */
export function mismatches(facts: Facts, player: PlayerId) {
  return facts.votes
    .filter((v) => v.voter === player)
    .flatMap((v) => {
      const own = facts.said.filter((s) => s.day === v.day && s.speaker === player && s.intent.type !== 'vote')
      const accused = own.flatMap((s) => (s.intent.type === 'accuse' ? [s.intent.target] : []))
      return accused.length > 0 && !own.some((s) => attackedBy(s.intent) === v.target)
        ? [{ day: v.day, said: accused.at(-1)!, voted: v.target }]
        : []
    })
}

/** Every true, public thing `speaker` could say against `target`. */
export function reasonsAgainst(facts: Facts, speaker: PlayerId, target: PlayerId): Reason[] {
  const reasons: Reason[] = []
  for (const claim of facts.claims) {
    if (claim.target === target && claim.isWolf) reasons.push({ kind: 'seer_said', by: claim.speaker })
  }
  for (const s of facts.said) {
    if (s.speaker === target && s.intent.type === 'accuse' && s.intent.target === speaker) {
      reasons.push({ kind: 'accused_me', day: s.day })
    }
    if (s.intent.type === 'accuse' && s.intent.target === target) {
      const death = facts.victims.find((d) => d.victim === s.speaker)
      if (death) reasons.push({ kind: 'victim_suspected', day: death.day, victim: death.victim })
    }
  }
  for (const s of facts.said) {
    if (s.speaker !== target) continue
    if (s.intent.type === 'deny' && s.intent.accuser === null) reasons.push({ kind: 'nervous', day: s.day })
    if (s.intent.type !== 'accuse' || s.intent.target === speaker) continue
    const against = s.intent.target
    if (s.intent.reason.kind === 'gut') reasons.push({ kind: 'no_reason', day: s.day, against })
    const chorus = facts.said.filter((o) => o.day === s.day && o.intent.type === 'accuse' && o.intent.target === against)
    // Joined in only after at least two others had already spoken up.
    if (chorus.findIndex((o) => o.speaker === target) >= 2) reasons.push({ kind: 'followed', day: s.day, against })
  }
  for (const v of facts.votes) {
    if (v.voter !== target) continue
    if (v.target === speaker) reasons.push({ kind: 'voted_me', day: v.day })
    else if (facts.notWolf.has(v.target)) reasons.push({ kind: 'voted_for', day: v.day, against: v.target })
  }
  for (const m of facts.moves) {
    if (m.voter === target && m.from !== speaker && m.to !== speaker) reasons.push({ kind: 'moved_vote', day: m.day, from: m.from, to: m.to })
  }
  for (const c of facts.claims) {
    if (c.speaker === target && c.isWolf && facts.notWolf.has(c.target)) reasons.push({ kind: 'false_claim', about: c.target })
  }
  for (const m of mismatches(facts, target)) reasons.push({ kind: 'mismatch', ...m })
  const was = facts.introduced.get(target)
  const now = facts.story.get(target)
  if (was === null && now === undefined) reasons.push({ kind: 'hid_role' })
  if (was && now && was !== now) reasons.push({ kind: 'changed_story', was, now })
  const own = facts.said.filter((s) => s.speaker === target && s.day > 0 && s.intent.type !== 'vote')
  if (own.length >= 2 && own.every((s) => s.intent.type === 'remark')) reasons.push({ kind: 'quiet' })
  return reasons
}
