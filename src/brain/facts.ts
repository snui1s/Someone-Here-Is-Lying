import { choicesIn, misquotesIn } from './tricks.ts'
import { habitsOf, involves } from './habits.ts'
import { actsOf } from './cops.ts'
import { pusherOf } from './lures.ts'
import { isWolf, ROLE_SETS } from '../engine/game.ts'
import type { ClaimedRole, Loss, PlayerId, PlayerView, PublicGame, Reason, SpeechIntent, Vote } from '../engine/types.ts'
import { gaveReason, isOldNews, keepsName, madeUpWith, openedOn, startedOn, tookPart } from './record.ts'
import { peopleIn, putTo } from './thread.ts'

export interface Said {
  readonly day: number
  readonly speaker: PlayerId
  readonly intent: SpeechIntent
}
type DayVote = Vote & { readonly day: number }
interface Claim {
  readonly day: number
  readonly speaker: PlayerId
  readonly night: number
  readonly target: PlayerId
  readonly isWolf: boolean
}

export interface Held {
  readonly role: ClaimedRole
  /** Position in the talk where they first took this role. */
  readonly since: number
}
/** Only one player can hold each of these, so two claims mean at least one lie. */
export const UNIQUE_ROLES: readonly ClaimedRole[] = ['seer', 'bodyguard', 'jester', 'cub']

/** Public facts derived from the event log. */
export interface Facts {
  /** The day it is now, also before anyone has said a word. */
  readonly today: number
  /** How many wolves the game began with. */
  readonly wolves: number
  /** The friend of everyone who has one. */
  readonly friendOf: ReadonlyMap<PlayerId, PlayerId>
  /** The last day on which someone's own friend turned on them. Hitting back is no turning: whoever began has only themself to blame. */
  readonly forsaken: ReadonlyMap<PlayerId, number>
  readonly alive: readonly PlayerId[]
  readonly said: readonly Said[]
  readonly votes: readonly DayVote[]
  readonly victims: readonly { readonly day: number; readonly victim: PlayerId }[]
  /** Every inspection ever told, taken back or not: what was said, for when the lie itself is the matter. */
  readonly claims: readonly Claim[]
  /** The inspections that whoever told them still stands by. Only these say anything about anyone. */
  readonly standing: readonly Claim[]
  readonly seerClaimers: ReadonlySet<PlayerId>
  readonly guardClaimers: ReadonlySet<PlayerId>
  readonly jesterClaimers: ReadonlySet<PlayerId>
  /** What each player called themself before the first night. Null when they would not say. */
  readonly introduced: ReadonlyMap<PlayerId, ClaimedRole | null>
  /** The latest role each player claimed since then. */
  readonly story: ReadonlyMap<PlayerId, ClaimedRole>
  /** The role each player stands by right now, whether from the first morning or since. */
  readonly held: ReadonlyMap<PlayerId, Held>
  /** Votes changed after they were declared. */
  readonly moves: readonly { readonly day: number; readonly voter: PlayerId; readonly from: PlayerId; readonly to: PlayerId }[]
  /** How much had been said when a player left the game. */
  readonly leftAt: ReadonlyMap<PlayerId, number>
  /** Players who are gone and were no wolf. */
  readonly notWolf: ReadonlySet<PlayerId>
  /** Wolves voted out, and on which day. */
  readonly caught: ReadonlyMap<PlayerId, number>
  /** Players voted out who were no wolf, and on which day. */
  readonly expelled: ReadonlyMap<PlayerId, number>
  /** People the cub took along, and on which day. */
  readonly dragged: ReadonlyMap<PlayerId, number>
  /** Whom each self-declared cub said it would take along. */
  readonly threats: ReadonlyMap<PlayerId, PlayerId>
  /** Exposed wolves, and whoever reported an inspection that turned out wrong. Their word counts for nothing. */
  readonly discredited: ReadonlySet<PlayerId>
  /** Who took back a one-of-a-kind role they had claimed, and which. */
  readonly retracted: ReadonlyMap<PlayerId, ClaimedRole>
  /** The one player who named a wolf before the vote confirmed it. Null when nobody did, or several. */
  readonly provenSeer: PlayerId | null
  /** The day of that vote. */
  readonly provenOn: number | null
}

/** Only the latest record is kept. Holding on to every step of every game would fill the memory. */
let last: { readonly game: PublicGame; readonly facts: Facts } | null = null

/** Everyone who thinks between two events works from the same public record, so it is read only once. */
export function readFacts(game: PublicGame): Facts {
  if (last && isSameRecord(last.game, game)) return last.facts
  const facts = collectFacts(game)
  last = { game, facts }
  return facts
}

const isSameRecord = (a: PublicGame, b: PublicGame): boolean =>
  a.friends === b.friends && a.events.length === b.events.length && a.events[0] === b.events[0] && a.events.at(-1) === b.events.at(-1) && a.players.every((p, id) => p.alive === b.players[id]?.alive)

function collectFacts(game: PublicGame): Facts {
  const friendOf = new Map(game.friends.flatMap(([a, b]) => [[a, b], [b, a]] as const))
  const forsaken = new Map<PlayerId, number>()
  const said: Said[] = []
  const votes: DayVote[] = []
  const victims: { day: number; victim: PlayerId }[] = []
  const claims: Claim[] = []
  let standing: Claim[] = []
  const seerClaimers = new Set<PlayerId>()
  const guardClaimers = new Set<PlayerId>()
  const jesterClaimers = new Set<PlayerId>()
  const moves: { day: number; voter: PlayerId; from: PlayerId; to: PlayerId }[] = []
  const introduced = new Map<PlayerId, ClaimedRole | null>()
  const story = new Map<PlayerId, ClaimedRole>()
  const notWolf = new Set<PlayerId>()
  const leftAt = new Map<PlayerId, number>()
  const caught = new Map<PlayerId, number>()
  const expelled = new Map<PlayerId, number>()
  const threats = new Map<PlayerId, PlayerId>()
  const retracted = new Map<PlayerId, ClaimedRole>()
  const dragged = new Map<PlayerId, number>()

  for (const event of game.events) {
    if (event.type === 'dawn' && event.died !== null) {
      victims.push({ day: event.day, victim: event.died })
      notWolf.add(event.died)
      leftAt.set(event.died, said.length)
    }
    if (event.type === 'drag') {
      dragged.set(event.victim, event.day)
      notWolf.add(event.victim)
      leftAt.set(event.victim, said.length)
    }
    if (event.type === 'vote') {
      votes.push(...event.votes.map((v) => ({ ...v, day: event.day })))
      if (event.eliminated !== null) {
        leftAt.set(event.eliminated, said.length)
        if (event.wolf) caught.set(event.eliminated, event.day)
        else {
          notWolf.add(event.eliminated)
          expelled.set(event.eliminated, event.day)
        }
      }
    }
    // A gasp or a joke changes nothing, so the talk goes on from whatever was said before it.
    if (event.type !== 'speech' || event.intent.type === 'react') continue
    const { speaker, intent, day } = event
    said.push({ day, speaker, intent })
    const friend = friendOf.get(speaker)
    if (friend !== undefined && day > 0 && turnsOn(intent, friend) && !forsaken.has(speaker)) forsaken.set(friend, day)
    // Standing up for them again makes good for it.
    if (friend !== undefined && speaksFor(intent, friend)) forsaken.delete(friend)
    if (intent.type === 'claim_result') {
      const claim = { day, speaker, night: intent.night, target: intent.target, isWolf: intent.isWolf }
      claims.push(claim)
      standing.push(claim)
    }
    if (intent.type === 'introduce') introduced.set(speaker, intent.role)
    const role = claimedIn(intent)
    const before = story.get(speaker) ?? introduced.get(speaker)
    if (role === 'villager' && before && UNIQUE_ROLES.includes(before)) retracted.set(speaker, before)
    if (role !== null && intent.type !== 'introduce') story.set(speaker, role)
    // Whoever drops the claim drops what they said with it, for good.
    if (role !== null && role !== 'seer') standing = standing.filter((c) => c.speaker !== speaker)
    if (intent.type === 'threaten') threats.set(speaker, intent.target)
    if (role === 'seer') seerClaimers.add(speaker)
    if (role === 'jester') jesterClaimers.add(speaker)
    if (role === 'bodyguard') guardClaimers.add(speaker)
    if (intent.type === 'vote' && intent.from !== null) moves.push({ day, voter: speaker, from: intent.from, to: intent.target })
  }
  const held = heldRoles(said)
  const discredited = new Set([...caught.keys(), ...claims.filter((c) => (c.isWolf ? notWolf : caught).has(c.target)).map((c) => c.speaker)])
  const right = new Set(claims.filter((c) => c.isWolf && c.day <= (caught.get(c.target) ?? -1) && !discredited.has(c.speaker) && held.get(c.speaker)?.role === 'seer').map((c) => c.speaker))
  const provenSeer = right.size === 1 ? [...right][0]! : null
  const hits = claims.flatMap((c) => (c.speaker === provenSeer && c.isWolf && caught.has(c.target) ? [caught.get(c.target)!] : []))
  return {
    today: game.events.at(-1)?.day ?? 0,
    friendOf,
    forsaken,
    wolves: ROLE_SETS[game.mode].filter(isWolf).length,
    alive: game.players.filter((p) => p.alive).map((p) => p.id),
    said,
    votes,
    victims,
    claims,
    standing,
    seerClaimers,
    guardClaimers,
    jesterClaimers,
    introduced,
    story,
    held,
    moves,
    leftAt,
    notWolf,
    caught,
    expelled,
    dragged,
    threats,
    discredited,
    retracted,
    provenSeer,
    provenOn: hits.length > 0 ? Math.min(...hits) : null,
  }
}

/** Whether this player's word as a seer may still be true. Whoever drops the claim drops what they said with it. */
export const mayBeSeer = (facts: Facts, id: PlayerId): boolean => facts.held.get(id)?.role === 'seer' && !facts.discredited.has(id) && (facts.provenSeer === null || facts.provenSeer === id)

/** How much a night is worth spending on this player as the seer. Nothing once their claim has fallen through. */
export const seerWorth = (facts: Facts, id: PlayerId): number => (id === facts.provenSeer ? 1.5 : facts.seerClaimers.has(id) && mayBeSeer(facts, id) ? 1 : 0)

/** Whether this player's claim to a one-of-a-kind role may still be true, going by the votes and deaths. */
export function mayHold(facts: Facts, id: PlayerId, role: ClaimedRole): boolean {
  if (role === 'cub') return !facts.notWolf.has(id) && (facts.dragged.size === 0 || facts.caught.has(id))
  return role === 'seer' ? mayBeSeer(facts, id) : !facts.caught.has(id)
}

/** Others whose claim to the same role may still be true, dead or alive. */
export const contendersFor = (facts: Facts, id: PlayerId, role: ClaimedRole): PlayerId[] =>
  [...facts.held].flatMap(([other, h]) => (other !== id && h.role === role && mayHold(facts, other, role) ? [other] : []))

/** Whether `id` took up their role only once `other` had left. */
export const cameAfter = (facts: Facts, id: PlayerId, other: PlayerId): boolean => (facts.leftAt.get(other) ?? Infinity) <= (facts.held.get(id)?.since ?? -1)

/** Whether `id` said they hold the role they share with `other` before `other` did. */
export const saidFirst = (facts: Facts, id: PlayerId, other: PlayerId): boolean => (facts.held.get(id)?.since ?? Infinity) < (facts.held.get(other)?.since ?? Infinity)

/** Whether they claimed credit for a night on which nobody died. */
export const namedSave = (facts: Facts, id: PlayerId): boolean =>
  facts.said.some(({ speaker, intent }) => speaker === id && intent.type === 'claim_guard' && !facts.victims.some((v) => v.day === intent.night))

/** Whether this player's word about me, as a seer, is one I know to be true. */
export const rightAbout = (view: PlayerView, facts: Facts, id: PlayerId): boolean =>
  !isWolf(view.role) && facts.standing.some((c) => c.speaker === id && c.target === view.self && !c.isWolf)

/** Goes on calling themself the seer after the vote that proved someone else right. */
export const isShameless = (facts: Facts, id: PlayerId): boolean =>
  facts.provenOn !== null && id !== facts.provenSeer && facts.held.get(id)?.role === 'seer' &&
  facts.said.some((s) => s.speaker === id && s.day > facts.provenOn! && claimedIn(s.intent) === 'seer')

/** Living players who still call themselves the seer although someone else has been proven right. */
export const fakeSeers = (facts: Facts): PlayerId[] => (facts.provenSeer === null ? [] : holdersOf(facts, 'seer').filter((id) => id !== facts.provenSeer))

/** Where in the talk this player claimed to be the seer. Taking sides before that, or over another role, says nothing about it. */
const seerSince = (facts: Facts, id: PlayerId): number => {
  const held = facts.held.get(id)
  return held?.role === 'seer' ? held.since : Infinity
}

/** Someone who may well be the seer and said so for the first time yesterday: the bodyguard will want to stand by them tonight, and may not do so again tomorrow. A pack leaves out its own. */
export const freshSeer = (facts: Facts, day: number, pack: readonly PlayerId[] = []): PlayerId | null =>
  facts.alive.find((id) => !pack.includes(id) && seerWorth(facts, id) > 0 && facts.said[seerSince(facts, id)]?.day === day - 1) ?? null

/** Whether someone who said they were the bodyguard is gone and was no wolf. */
export const guardIsGone = (facts: Facts): boolean => [...facts.held].some(([id, h]) => h.role === 'bodyguard' && !facts.alive.includes(id) && !facts.caught.has(id))

/** Since which day someone has been calling themself the seer and lived, although others died last night. Null when there is nothing odd about it. */
export function stillAlive(facts: Facts, id: PlayerId, day: number): number | null {
  const since = facts.said[seerSince(facts, id)]?.day
  if (since === undefined || since >= day || id === facts.provenSeer || !facts.alive.includes(id) || !mayBeSeer(facts, id)) return null
  // When the pack has taken another seer, it is clear enough why this one is still here.
  return facts.victims.some((v) => v.day === day && !facts.seerClaimers.has(v.victim)) ? since : null
}

/** Whether `id` last spoke up for or against `seer` being the real one on that day. Null when they did neither. */
export function stanceOn(facts: Facts, id: PlayerId, seer: PlayerId, day: number): 'for' | 'against' | null {
  const claimed = seerSince(facts, seer)
  /** Calling someone's rival a fake backs them too, unless there was a plainer word on them that day. */
  let implied: 'for' | null = null
  for (let i = facts.said.length - 1; i >= 0 && facts.said[i]!.day >= day; i--) {
    const { speaker, intent, day: when } = facts.said[i]!
    if (speaker !== id || when !== day) continue
    if ((intent.type === 'dispute' && intent.target === seer && intent.role === 'seer') || (intent.type === 'side' && intent.against === seer && claimed < i)) return 'against'
    if ((intent.type === 'side' && intent.with === seer && claimed < i) || (intent.type === 'credit' && intent.target === seer)) return 'for'
    if ((intent.type === 'contest' && intent.target === seer && intent.role === 'seer') || (intent.type === 'claim_result' && intent.rival === seer)) return 'against'
    if (!('reason' in intent)) continue
    if ('target' in intent && intent.target === seer && intent.reason.kind === 'same_role' && intent.reason.role === 'seer' && intent.type !== 'question') return 'against'
    // Whoever wonders why the wolves have left them alone does not take them for real, unless it is to explain it.
    if ('target' in intent && intent.target === seer && intent.reason.kind === 'still_alive' && intent.type !== 'question') return intent.type === 'defend' ? 'for' : 'against'
    // Nobody holds one seer's inspection against another and still takes the other for real.
    if ('target' in intent && intent.target === seer && intent.reason.kind === 'seer_said' && intent.type !== 'question') return 'against'
    if (intent.reason.kind === 'same_role' && intent.reason.role === 'seer' && intent.reason.with === seer && intent.type !== 'question') implied = 'for'
    if ((intent.reason.kind === 'seer_said' && intent.reason.by === seer) || (intent.reason.kind === 'cleared' && intent.reason.seer === seer)) return 'for'
  }
  return implied
}

/** The seer this viewer relies on. Someone who was called a wolf by a proven seer, and knows better, does not. */
export function trustedSeer(view: PlayerView, facts: Facts): PlayerId | null {
  if (view.role === 'seer') return view.self
  const { provenSeer } = facts
  const lied = facts.standing.some((c) => c.speaker === provenSeer && c.target === view.self && c.isWolf !== isWolf(view.role))
  return lied ? null : provenSeer
}

/** The first day on which `id` spoke up against `seer`, or null. */
export const stanceAgainstSeer = (facts: Facts, id: PlayerId, seer: PlayerId): number | null =>
  facts.said.find(
    (s, i) => s.speaker === id && s.day > 0 && ((s.intent.type === 'dispute' && s.intent.target === seer && s.intent.role === 'seer') || (s.intent.type === 'side' && s.intent.against === seer && seerSince(facts, seer) < i) || ((s.intent.type === 'accuse' || s.intent.type === 'press') && s.intent.target === seer && s.intent.reason.kind === 'still_alive')),
  )?.day ?? null

/** Whether a line speaks up for this player. */
export const speaksFor = (intent: SpeechIntent, id: PlayerId): boolean => (intent.type === 'defend' && intent.target === id) || (intent.type === 'side' && intent.with === id)

/** The seer this player had stood by, or gone by the word of, before claiming to be the seer themself. Null when there is none. */
export function posedAfterBacking(said: readonly { readonly speaker: PlayerId; readonly intent: SpeechIntent }[], id: PlayerId): PlayerId | null {
  const posing = said.findIndex((s) => s.speaker === id && s.intent.type === 'claim_result')
  if (posing < 0) return null
  const before = said.slice(0, posing)
  if (before.some((s) => s.speaker === id && claimedIn(s.intent) === 'seer')) return null
  const seers = new Set(before.flatMap((s) => (claimedIn(s.intent) === 'seer' ? [s.speaker] : [])))
  return [...seers].find((seer) => before.some((s) => s.speaker === id && reliesOn(s.intent, seer))) ?? null
}
/** Whether a line takes this player for the seer they say they are, or uses what they saw. */
export const reliesOn = (intent: SpeechIntent, seer: PlayerId): boolean =>
  speaksFor(intent, seer) || (intent.type === 'credit' && intent.target === seer) ||
  ('reason' in intent && ((intent.reason.kind === 'seer_said' && intent.reason.by === seer) || (intent.reason.kind === 'cleared' && intent.reason.seer === seer)))

/** The friend who left since everyone last met, and how. Null when `id` lost nobody, or has spoken of it already. */
export function freshLoss(facts: Facts, id: PlayerId, day: number): { readonly friend: PlayerId; readonly how: Loss } | null {
  const friend = facts.friendOf.get(id)
  if (friend === undefined || facts.alive.includes(friend) || facts.said.some((s) => s.speaker === id && s.intent.type === 'mourn')) return null
  if (facts.victims.some((v) => v.victim === friend && v.day === day)) return { friend, how: 'killed' }
  const yesterday = day - 1
  if (facts.expelled.get(friend) === yesterday) return { friend, how: 'innocent' }
  if (facts.caught.get(friend) === yesterday) return { friend, how: 'wolf' }
  return facts.dragged.get(friend) === yesterday ? { friend, how: 'dragged' } : null
}

/** A living friend who begged `id` for help today and still waits for a word. */
export function pleaTo(facts: Facts, id: PlayerId, day: number): PlayerId | null {
  const friend = facts.friendOf.get(id)
  if (friend === undefined || !facts.alive.includes(friend)) return null
  for (let i = facts.said.length - 1; i >= 0 && facts.said[i]!.day === day; i--) {
    const { speaker, intent } = facts.said[i]!
    if (speaker === id && (speaksFor(intent, friend) || attackedBy(intent) === friend || (intent.type === 'refuse' && intent.target === friend))) return null
    if (speaker === friend && intent.type === 'plead') return friend
  }
  return null
}

/** Whether someone lost control that day. */
export const snappedOn = (facts: Facts, id: PlayerId, day: number): boolean =>
  facts.said.some((s) => s.day === day && s.speaker === id && s.intent.type === 'snap')

/** The role every speaker stands by after these lines. */
export function heldRoles(said: readonly { readonly speaker: PlayerId; readonly intent: SpeechIntent }[]): Map<PlayerId, Held> {
  const held = new Map<PlayerId, Held>()
  said.forEach(({ speaker, intent }, since) => {
    const role = claimedIn(intent)
    if (role !== null && held.get(speaker)?.role !== role) held.set(speaker, { role, since })
  })
  return held
}

/**
 * The one-of-a-kind role that two people stand by, when that is what this line is about: whichever
 * of the two it names, and however it puts it, it makes the same point.
 */
export function rolePoint(held: ReadonlyMap<PlayerId, Held>, intent: SpeechIntent): ClaimedRole | null {
  const reason = 'reason' in intent && intent.type !== 'defend' ? intent.reason : null
  const role =
    reason?.kind === 'same_role' || reason?.kind === 'late_claim' ? reason.role
    : reason?.kind === 'fake_seer' ? 'seer'
    : reason?.kind === 'changed_story' ? reason.now
    : intent.type === 'dispute' ? intent.role
    : intent.type === 'side' && held.get(intent.with)?.role === held.get(intent.against)?.role ? held.get(intent.against)?.role
    : undefined
  return role && UNIQUE_ROLES.includes(role) && [...held.values()].filter((h) => h.role === role).length > 1 ? role : null
}

/** Living players who stand by `role`, whoever took it first in front. */
export const holdersOf = (facts: Facts, role: ClaimedRole): PlayerId[] =>
  [...facts.held]
    .filter(([id, h]) => h.role === role && facts.alive.includes(id))
    .sort(([, a], [, b]) => a.since - b.since)
    .map(([id]) => id)

/** Living players who claim the same one-of-a-kind role as `id`. */
export function rivalsOf(facts: Facts, id: PlayerId): PlayerId[] {
  const role = facts.held.get(id)?.role
  return role && UNIQUE_ROLES.includes(role) ? holdersOf(facts, role).filter((other) => other !== id) : []
}

/** Who this player accused or questioned on a day. */
export const targetsOf = (facts: Facts, speaker: PlayerId, day: number): PlayerId[] =>
  facts.said.flatMap((s) =>
    s.day === day && s.speaker === speaker && (s.intent.type === 'accuse' || s.intent.type === 'question')
      ? [s.intent.target]
      : [],
  )

/** Asking what someone thinks, of others or of a name thrown out, or teasing a friend, holds nothing against anybody. */
export const isMild = (intent: SpeechIntent): boolean =>
  (intent.type === 'question' && (intent.reason.kind === 'gut' || intent.reason.kind === 'friend' || intent.reason.kind === 'misquote' || intent.reason.kind === 'choose' || intent.reason.kind === 'sounding' || intent.reason.kind === 'how_saved' || (intent.reason.kind === 'meant_you' && intent.reason.about !== null))) ||
  // Nor does a name given because one of two had to be.
  (intent.type === 'accuse' && intent.reason.kind === 'chose')

export const accusersOf = (facts: Facts, target: PlayerId, day: number): PlayerId[] =>
  facts.said.flatMap((s) =>
    s.day === day && s.intent.type !== 'vote' && s.intent.type !== 'dispute' && !isWithdrawn(facts, s) && strikes(s.intent, target) && !isMild(s.intent) ? [s.speaker] : [],
  )

/** Whether this line is an inspection that its speaker has since taken back. */
const isWithdrawn = (facts: Facts, { speaker, intent }: Said): boolean =>
  intent.type === 'claim_result' && !facts.standing.some((c) => c.speaker === speaker && c.night === intent.night && c.target === intent.target)

/** The wolves this one went after on that day, in words or with a vote. */
export const chasedBy = (facts: Facts, pack: readonly PlayerId[], id: PlayerId, day: number): PlayerId[] =>
  pack.filter((wolf) => accusersOf(facts, wolf, day).includes(id) || facts.votes.some((v) => v.day === day && v.voter === id && v.target === wolf))

/** A wolf and all of its kind, dead or alive. */
export const packOf = ({ self, pack = [] }: PlayerView): PlayerId[] => [self, ...pack]

/** Whom everyone had last declared against in that day's talk. */
export const votesOn = (said: readonly Said[], day: number): Map<PlayerId, PlayerId> =>
  new Map(said.flatMap((s) => (s.day === day && s.intent.type === 'vote' ? [[s.speaker, s.intent.target] as const] : [])))

/** The role a sentence claims for its speaker, if any. */
export function claimedIn(intent: SpeechIntent): ClaimedRole | null {
  switch (intent.type) {
    case 'introduce':
    case 'claim_role':
    case 'contest':
      return intent.role
    case 'claim_result':
      return 'seer'
    case 'snap':
      return intent.blurt === 'wolf' ? null : intent.blurt
    case 'claim_guard':
      return 'bodyguard'
    case 'threaten':
      return 'cub'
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
    case 'contest':
    case 'snap':
    case 'vote':
    case 'threaten':
    case 'spring':
    case 'unmask':
    case 'float':
    case 'bequeath':
      return intent.target
    case 'side':
      return intent.against
    case 'claim_result':
      return intent.isWolf ? intent.target : null
    default:
      return null
  }
}

/** Whether a sentence says outright that this player is a suspect. Asking them something does not. */
export const pointsAt = (intent: SpeechIntent, id: PlayerId): boolean =>
  ((intent.type === 'accuse' || intent.type === 'press') && intent.target === id) || (intent.type === 'claim_result' && intent.isWolf && intent.target === id)

/** Whether a sentence is aimed against this player, on its own account or by claiming their role. */
export const strikes = (intent: SpeechIntent, id: PlayerId): boolean => attackedBy(intent) === id || (intent.type === 'claim_result' && intent.rival === id)

/** Everyone a sentence is aimed against. Claiming someone's role is an attack on them too, whoever the inspection was about. */
export function struckBy(intent: SpeechIntent): PlayerId[] {
  const main = attackedBy(intent)
  const rival = intent.type === 'claim_result' ? intent.rival : undefined
  return [...(main === null ? [] : [main]), ...(rival === undefined || rival === main ? [] : [rival])]
}

/** Whether a line by the one under attack deals with what `attacker` said. Claiming a role answers everyone. */
export function settles(intent: SpeechIntent, attacker: PlayerId): boolean {
  if (intent.type === 'claim_result' || intent.type === 'claim_role' || intent.type === 'claim_guard' || intent.type === 'threaten' || intent.type === 'snap') return true
  if (intent.type === 'deny') return intent.accuser === attacker || (intent.also?.includes(attacker) ?? false)
  if ((intent.type === 'accuse' || intent.type === 'defend') && intent.answers === attacker) return true
  return intent.type !== 'vote' && attackedBy(intent) === attacker
}

/** The question that ends today's talk so far, put to someone who can still answer it. */
export function pendingQuestion(facts: Facts, day: number): { readonly said: Said; readonly to: PlayerId } | null {
  const said = facts.said.at(-1)
  const to = said?.day === day ? putTo(said.intent) : null
  return said && to !== null && facts.alive.includes(to) ? { said, to } : null
}

/** Whether a line asks `id` for their own opinion, for the first time or because the first answer named nobody. */
export function asksOpinion(facts: Facts, { day, speaker, intent }: Said, id: PlayerId): boolean {
  if ((intent.type !== 'question' && intent.type !== 'press') || intent.reason.kind !== 'gut') return false
  return facts.said.findLast((s) => s.day === day && s.speaker === speaker && s.intent.type !== 'press' && attackedBy(s.intent) === id)?.intent.type === 'question'
}

/** Everyone the last line of the day spoke to or about, and whoever said it. */
export function peopleAtHand(facts: Facts, day: number): PlayerId[] {
  const last = facts.said.at(-1)
  return last?.day === day ? [...new Set([...peopleIn(last.intent), last.speaker])] : []
}

/** Attacks on `id` today that still wait for an answer, the latest from each attacker. */
export function unanswered(facts: Facts, id: PlayerId, day: number): readonly Said[] {
  const all = owed.get(facts) ?? new Map<number, readonly Said[]>()
  owed.set(facts, all)
  // Asked many times over between two lines, by everyone who might speak next.
  const key = day * 100 + id
  const found = all.get(key) ?? findUnanswered(facts, id, day)
  all.set(key, found)
  return found
}

const owed = new WeakMap<Facts, Map<number, readonly Said[]>>()

function findUnanswered(facts: Facts, id: PlayerId, day: number): Said[] {
  const waiting = new Map<PlayerId, Said>()
  const start = facts.said.findIndex((s) => s.day === day)
  for (const s of start < 0 ? [] : facts.said.slice(start)) {
    if (s.day !== day) break
    if (s.speaker === id) {
      for (const attacker of [...waiting.keys()]) if (settles(s.intent, attacker)) waiting.delete(attacker)
    } else if (strikes(s.intent, id) && !isWithdrawn(facts, s) && facts.alive.includes(s.speaker)) {
      waiting.delete(s.speaker)
      waiting.set(s.speaker, s)
    }
  }
  return [...waiting.values()]
}

/** People who defended themselves to `id`, or named whom they suspect when `id` asked, since `id` last spoke. A declared vote does not count as speaking. */
export function answersTo(facts: Facts, id: PlayerId, day: number): Said[] {
  const today = facts.said.filter((s) => s.day === day)
  return today
    .slice(today.findLastIndex((s) => s.speaker === id && s.intent.type !== 'vote') + 1)
    .filter((s) => s.speaker !== id && facts.alive.includes(s.speaker) && (s.intent.type === 'deny' ? settles(s.intent, id) : s.intent.type === 'accuse' && s.intent.answers === id))
}

export interface Quarrel {
  readonly attacker: PlayerId
  readonly target: PlayerId
}

/** Whether what `by` last said to `target` that day was more than a friendly question. */
const wasCharged = (facts: Facts, by: PlayerId, target: PlayerId, day: number): boolean => {
  const last = facts.said.findLast((s) => s.day === day && s.speaker === by && strikes(s.intent, target))
  return last !== undefined && !isMild(last.intent)
}
/** Whether `target` has answered a charge from `attacker` that day, or struck back. */
export const hasQuarrelled = (facts: Facts, attacker: PlayerId, target: PlayerId, day: number): boolean =>
  facts.said.some((s) => s.day === day && s.speaker === target && (s.intent.type === 'deny' ? settles(s.intent, attacker) && wasCharged(facts, attacker, target, day) : strikes(s.intent, attacker) && !isMild(s.intent)))

/** Today's latest quarrel between two others, where the attacked side has spoken up. */
export function quarrelWithout(facts: Facts, id: PlayerId, day: number): Quarrel | null {
  const reply = facts.said.findLast(
    (s) => s.day === day && s.intent.type === 'deny' && s.intent.accuser !== null && s.intent.accuser !== id && s.speaker !== id &&
      facts.alive.includes(s.speaker) && facts.alive.includes(s.intent.accuser) && wasCharged(facts, s.intent.accuser, s.speaker, day),
  )
  if (reply?.intent.type !== 'deny' || reply.intent.accuser === null) return null
  return { attacker: reply.intent.accuser, target: reply.speaker }
}

/** Claimed roles other than one's own that are still on the table. */
export function claimants(facts: Facts, id: PlayerId): { player: PlayerId; role: ClaimedRole }[] {
  const of = (players: ReadonlySet<PlayerId>, role: ClaimedRole) =>
    [...players].filter((p) => p !== id && facts.alive.includes(p)).map((player) => ({ player, role }))
  return [...of(facts.seerClaimers, 'seer'), ...of(facts.guardClaimers, 'bodyguard'), ...of(facts.jesterClaimers, 'jester'), ...of(new Set(facts.threats.keys()), 'cub')]
}

/** Whether `id` kept quiet about their role when everyone introduced themselves, and has not named one since. */
export const isHiding = (facts: Facts, id: PlayerId): boolean => facts.introduced.get(id) === null && facts.story.get(id) === undefined && !facts.held.has(id)

/** Accused one player, then voted for another on the same day. */
export function mismatches(facts: Facts, player: PlayerId) {
  return facts.votes
    .filter((v) => v.voter === player)
    .flatMap((v) => {
      const own = facts.said.filter((s) => s.day === v.day && s.speaker === player && s.intent.type !== 'vote')
      // What someone says after the vote is no promise about it.
      const cast = facts.said.findLastIndex((s) => s.day === v.day && s.speaker === player && s.intent.type === 'vote')
      const accused = own.filter((s) => cast < 0 || facts.said.indexOf(s) < cast).flatMap((s) => (s.intent.type === 'accuse' ? [s.intent.target] : []))
      return accused.length > 0 && !own.some((s) => attackedBy(s.intent) === v.target)
        ? [{ day: v.day, said: accused.at(-1)!, voted: v.target }]
        : []
    })
}

/** Who a proven seer inspected and found to be no wolf. */
export const clearedByProven = (facts: Facts, id: PlayerId): PlayerId | null =>
  facts.standing.some((c) => c.speaker === facts.provenSeer && c.target === id && !c.isWolf) ? facts.provenSeer : null

/** Every day this player voted for the same person as a wolf who was voted out instead. Voting for the real seer is a matter of its own. */
export const votesWithWolf = (facts: Facts, id: PlayerId): { readonly wolf: PlayerId; readonly day: number }[] =>
  [...facts.caught].flatMap(([wolf, day]) => {
    const choice = (voter: PlayerId) => facts.votes.find((v) => v.day === day && v.voter === voter)?.target
    const theirs = choice(id)
    return id !== wolf && theirs !== undefined && theirs === choice(wolf) && theirs !== facts.provenSeer ? [{ wolf, day }] : []
  })

/** Whether someone already answered for this once. Small matters end there, for everyone but whoever raised them. */
export function explained(facts: Facts, id: PlayerId, kind: Reason['kind']): boolean {
  const asked = facts.said.findIndex((s) => 'reason' in s.intent && s.intent.reason.kind === kind && s.intent.target === id)
  return asked >= 0 && facts.said.slice(asked).some((s) => s.speaker === id && s.intent.type === 'deny')
}

const known = new WeakMap<Facts, Map<PlayerId, readonly Reason[]>>()

/** Everything `id` did that anyone could hold against them. */
function faultsOf(facts: Facts, id: PlayerId): readonly Reason[] {
  const all = known.get(facts) ?? new Map<PlayerId, readonly Reason[]>()
  known.set(facts, all)
  const found = all.get(id) ?? findFaults(facts, id)
  all.set(id, found)
  return found
}

function findFaults(facts: Facts, target: PlayerId): Reason[] {
  const reasons: Reason[] = []
  const { provenSeer } = facts
  // Going after someone who turned out to be a wolf was right, however it was done.
  const wasWolf = (id: PlayerId) => facts.caught.has(id)
  for (const claim of facts.standing) {
    if (claim.target === target && claim.isWolf && mayBeSeer(facts, claim.speaker)) reasons.push({ kind: 'seer_said', by: claim.speaker })
  }
  for (const s of facts.said) {
    // Closing a trap on somebody says as much as an accusation.
    if ((s.intent.type !== 'accuse' && s.intent.type !== 'spring' && s.intent.type !== 'unmask') || s.intent.target !== target) continue
    const death = facts.victims.find((d) => d.victim === s.speaker)
    // A seer who went on to clear them had thought better of it.
    const hasCleared = facts.standing.some((c) => c.speaker === s.speaker && c.target === target && !c.isWolf && facts.said.findLastIndex((x) => x.speaker === c.speaker && x.intent.type === 'claim_result' && x.intent.target === target) > facts.said.indexOf(s))
    if (death && !hasCleared && !madeUpWith(facts, s.speaker, target)) reasons.push({ kind: 'victim_suspected', day: death.day, victim: death.victim })
  }
  for (const { victim, day } of facts.victims) {
    const isAfter = facts.votes.some((v) => v.voter === victim && v.day === day - 1 && v.target === target)
    if (isAfter && !reasons.some((r) => r.kind === 'victim_suspected' && r.victim === victim)) reasons.push({ kind: 'victim_voted', day, victim })
  }
  for (const s of facts.said) if (s.intent.type === 'bequeath' && s.intent.target === target && facts.victims.some((v) => v.victim === s.speaker && v.day === s.day + 1)) reasons.push({ kind: 'left_word', day: s.day, by: s.speaker })
  for (const s of facts.said) if (s.intent.type === 'spring' && s.intent.target === target && !wasWolf(s.speaker)) {
    const pushedBy = pusherOf(facts.said, target, s.day)
    reasons.push({ kind: 'took_bait', day: s.day, by: s.speaker, about: s.intent.about, ...(pushedBy !== null && { pushedBy }) })
  }
  // A lone wolf has nobody to cover for, and says so of anyone.
  if (facts.wolves > 1) {
    const friendly = facts.claims.find((c) => c.target === target && !c.isWolf && facts.caught.has(c.speaker))
    if (friendly) reasons.push({ kind: 'cleared_by_wolf', wolf: friendly.speaker })
    const trusted = facts.held.get(target)?.role === 'seer' && target !== provenSeer ? posedAfterBacking(facts.said, target) : null
    if (trusted !== null) reasons.push({ kind: 'took_their_word', seer: trusted })
  }
  // With an innocent partner, or over a wolf, there was nothing to it.
  for (const act of actsOf(facts, target)) if (!facts.notWolf.has(act.with) && !wasWolf(act.over)) reasons.push({ kind: 'double_act', ...act })
  for (const q of misquotesIn(facts.said)) {
    if (q.whom === target && q.answer === 'along' && !wasWolf(q.by)) reasons.push({ kind: 'went_along', day: q.day, by: q.by, about: q.about })
    // Whoever caught somebody that way has been forgiven for it.
    if (q.by === target && q.answer === 'corrected') reasons.push({ kind: 'made_up', day: q.day, whom: q.whom, about: q.about })
  }
  for (const c of choicesIn(facts.said)) {
    const spared = c.pick === null ? undefined : c.names.find((id) => id !== c.pick)
    if (c.whom === target && spared !== undefined && wasWolf(spared) && !wasWolf(c.pick!)) reasons.push({ kind: 'spared_wolf', day: c.day, wolf: spared, chosen: c.pick! })
  }
  // Whoever turned it on a wolf was right to ask.
  for (const s of facts.said) if (s.speaker === target && s.intent.type === 'question' && s.intent.reason.kind === 'meant_you' && !wasWolf(s.intent.target)) reasons.push({ kind: 'dragged_in', day: s.day, whom: s.intent.target, by: s.intent.reason.by })
  for (const s of facts.said) if (s.intent.type === 'unmask' && s.intent.target === target && !wasWolf(s.speaker)) reasons.push({ kind: 'took_bait', day: s.day, by: s.speaker, about: null })
  for (const s of facts.said) if (s.speaker === target && (s.intent.type === 'spring' || s.intent.type === 'unmask') && facts.notWolf.has(s.intent.target)) reasons.push({ kind: 'false_alarm', day: s.day, about: s.intent.target })
  const kept = keepsName(facts, target)
  if (kept !== null) reasons.push({ kind: 'withheld', day: kept })
  for (const s of facts.said) {
    if (s.speaker !== target) continue
    if (s.intent.type === 'deny' && s.intent.accuser === null) reasons.push({ kind: 'nervous', day: s.day })
    // A name given because one of two had to be says nothing about how they came by it.
    if (s.intent.type !== 'accuse' || isMild(s.intent) || wasWolf(s.intent.target)) continue
    const against = s.intent.target
    // An inspection told afterwards explains the hunch.
    const isExplained = facts.standing.some((c) => c.speaker === target && c.target === against && c.isWolf)
    // Nor does it come out of nowhere from someone who was asked about that very name.
    const isPrompted = s.intent.answers !== undefined && pusherOf(facts.said.slice(0, facts.said.indexOf(s)), target, s.day) === s.intent.answers
    if (s.intent.reason.kind === 'gut' && !isExplained && !isPrompted && !gaveReason(facts, target, against, s.day)) reasons.push({ kind: 'no_reason', day: s.day, against })
    const joined = openedOn(facts, target, against, s.day)
    const others = new Set(facts.said.slice(0, joined).flatMap((o) => (o.day === s.day && o.intent.type === 'accuse' && !isMild(o.intent) && o.intent.target === against ? [o.speaker] : [])))
    // Joined in only after at least two others had already spoken up.
    if (others.size >= 2) reasons.push({ kind: 'followed', day: s.day, against })
  }
  for (const v of facts.votes) {
    if (v.voter !== target) continue
    if (v.target === provenSeer) reasons.push({ kind: 'voted_seer', day: v.day, seer: v.target })
    else if (facts.notWolf.has(v.target)) reasons.push({ kind: 'voted_for', day: v.day, against: v.target, ...(facts.expelled.get(v.target) === v.day && { ousted: true }) })
  }
  for (const { wolf, day } of votesWithWolf(facts, target)) reasons.push({ kind: 'voted_with_wolf', day, wolf })
  for (const m of facts.moves) {
    if (m.voter === target && !wasWolf(m.to)) reasons.push({ kind: 'moved_vote', day: m.day, from: m.from, to: m.to })
  }
  for (const c of facts.claims) {
    if (c.speaker === target && c.isWolf && facts.notWolf.has(c.target)) reasons.push({ kind: 'false_claim', about: c.target })
  }
  for (const m of mismatches(facts, target)) if (!wasWolf(m.voted)) reasons.push({ kind: 'mismatch', ...m })
  for (const [wolf, day] of facts.caught) {
    const stood = facts.said.find(
      (s) => s.speaker === target && s.day <= day && speaksFor(s.intent, wolf),
    )
    // Whoever helped to vote that wolf out in the end has nothing to answer for.
    if (stood && wolf !== target && !facts.votes.some((v) => v.day === day && v.voter === target && v.target === wolf)) reasons.push({ kind: 'defended_wolf', day: stood.day, wolf })
  }
  if (provenSeer !== null && target !== provenSeer) {
    const day = stanceAgainstSeer(facts, target, provenSeer)
    if (day !== null) reasons.push({ kind: 'doubted_seer', day, seer: provenSeer })
  }
  // With the real cub gone, that threat was a bluff and nothing more.
  if (facts.story.get(target) === 'cub' && facts.dragged.size === 0) reasons.push({ kind: 'claimed_cub' })
  for (const s of facts.said) {
    if (s.speaker !== target) continue
    if (s.intent.type === 'snap') reasons.push({ kind: s.intent.blurt === 'wolf' ? 'blurted_wolf' : 'snapped', day: s.day })
    if (s.intent.type === 'deny' && s.intent.slip) reasons.push({ kind: 'slipped', day: s.day, what: s.intent.slip })
  }
  const friend = facts.friendOf.get(target)
  if (friend !== undefined) {
    if (wasWolf(friend) && !explained(facts, target, 'friend_was_wolf')) reasons.push({ kind: 'friend_was_wolf', wolf: friend })
    const turned = facts.forsaken.get(target)
    if (turned !== undefined && !wasWolf(friend)) reasons.push({ kind: 'friend_doubts', day: turned, by: friend })
  }
  const claimed = facts.held.get(target)?.role
  if (claimed === 'seer' && provenSeer !== null) {
    if (target !== provenSeer) reasons.push({ kind: 'fake_seer', seer: provenSeer })
  } else if (claimed && UNIQUE_ROLES.includes(claimed)) {
    for (const other of contendersFor(facts, target, claimed)) {
      // A bodyguard who can name the night they saved someone need not explain why they waited.
      if (claimed === 'bodyguard' && cameAfter(facts, target, other) && namedSave(facts, target)) continue
      reasons.push(cameAfter(facts, target, other) ? { kind: 'late_claim', role: claimed, after: other } : { kind: 'same_role', role: claimed, with: other })
    }
  }
  const taken = facts.retracted.get(target)
  if (taken && claimed === 'villager') reasons.push({ kind: 'retracted', role: taken })
  const was = facts.introduced.get(target)
  const now = facts.story.get(target)
  if (isHiding(facts, target) && !explained(facts, target, 'hid_role')) reasons.push({ kind: 'hid_role' })
  const known = (id: PlayerId) => facts.notWolf.has(id) || facts.standing.some((c) => c.speaker === target && c.target === id && !c.isWolf)
  const excused = (habit: Reason) => ((habit.kind === 'vouched' || habit.kind === 'shielded') && (known(habit.for) || isOldNews(facts, habit.for, habit.day))) || (habit.kind === 'hounded' && wasWolf(habit.against)) || (habit.kind === 'switched' && (wasWolf(habit.from) || wasWolf(habit.to)))
  reasons.push(...habitsOf(facts, target).filter((habit) => !excused(habit) && (habit.kind !== 'dodged' || !explained(facts, target, 'dodged'))))
  // Keeping a power quiet at first is easy to explain, so once is enough.
  const sensible = now === 'seer' || now === 'bodyguard'
  // Taking a role back says as much already.
  if (was && now && was !== now && taken !== was && target !== provenSeer && !(sensible && explained(facts, target, 'changed_story'))) reasons.push({ kind: 'changed_story', was, now })
  const own = facts.said.filter((s) => s.speaker === target && s.day > 0 && s.intent.type !== 'vote')
  if (own.length >= 2 && own.every((s) => s.intent.type === 'remark' && !s.intent.note)) reasons.push({ kind: 'quiet' })
  return reasons
}

/** The wolf, voted out since, who had been after `id` with something to say against them. Null when there was none, or when only a guess lay behind it. */
export function hunterOf(facts: Facts, id: PlayerId): PlayerId | null {
  const hunt = facts.said.find(
    ({ speaker, intent }) => facts.caught.has(speaker) && (intent.type === 'accuse' || intent.type === 'press' || intent.type === 'question') && intent.target === id && intent.reason.kind !== 'gut',
  )
  return hunt?.speaker ?? null
}

/** The story somebody else pieced together against `target` on that day, the latest first. */
export const casesAgainst = (facts: Facts, target: PlayerId, day: number): readonly PlayerId[] =>
  facts.said.flatMap((s) => (s.day === day && s.intent.type === 'accuse' && s.intent.target === target && s.intent.links ? [s.speaker] : [])).reverse()

/** Two reasons with the same key describe the same misstep. Null for what only one player can be guilty of. */
function misstep(reason: Reason): string | null {
  switch (reason.kind) {
    case 'same_role':
    case 'late_claim':
    case 'fake_seer':
      return null
    case 'voted_for':
    case 'no_reason':
    case 'followed':
    case 'hounded':
      return `${reason.kind}:${reason.day}:${reason.against}`
    case 'moved_vote':
      return `${reason.kind}:${reason.day}:${reason.to}`
    case 'vouched':
      return `${reason.kind}:${reason.for}`
    case 'defended_wolf':
    case 'voted_with_wolf':
      return `${reason.kind}:${reason.wolf}`
    case 'victim_suspected':
    case 'victim_voted':
      return `${reason.kind}:${reason.victim}`
    case 'seer_said':
    case 'left_word':
      return `${reason.kind}:${reason.by}`
    default:
      return reason.kind
  }
}

/** Whether a line turns on a friend for all to see. Merely asking them something does not. */
export const turnsOn = (intent: SpeechIntent, friend: PlayerId): boolean =>
  (intent.type === 'refuse' && intent.target === friend) || (intent.type !== 'question' && attackedBy(intent) === friend)

/** Whether a reason is about something done to `id`, who would put it differently. */
const concerns = (reason: Reason, id: PlayerId): boolean =>
  involves(reason, id) ||
  ((reason.kind === 'voted_for' || reason.kind === 'no_reason' || reason.kind === 'followed') && reason.against === id) ||
  (reason.kind === 'voted_seer' && reason.seer === id) ||
  (reason.kind === 'friend_doubts' && reason.by === id) ||
  (reason.kind === 'moved_vote' && (reason.from === id || reason.to === id))

/** Whether `id` takes `other` at their word today: a seer nobody doubts any more, one they went by, or anyone they stood up for. */
export const believesIn = (facts: Facts, id: PlayerId, other: PlayerId, day: number): boolean =>
  other === facts.provenSeer || stanceOn(facts, id, other, day) === 'for' || facts.said.some((s) => s.day === day && s.speaker === id && speaksFor(s.intent, other))

/** Whose side someone took, if a reason is about that. It is no fault to anyone who takes that side too. */
export const sideTaken = (reason: Reason): PlayerId | null => (reason.kind === 'vouched' || reason.kind === 'shielded' ? reason.for : reason.kind === 'cosy' ? reason.with : null)

/**
 * Whom the one seer who was right about `viewer` has not cleared, once so few are left that they might be all
 * the wolves there are. Null while there are more, or while anyone else may still be the seer: then it
 * says no more than a guess. `sure` once the wolves have killed that seer or a vote has proved them right,
 * for hardly any pretender comes to that end.
 */
export function uncheckedBy(facts: Facts, viewer: PlayerId, spare = 0): { readonly seer: PlayerId; readonly rest: readonly PlayerId[]; readonly sure: boolean } | null {
  if (facts.wolves < 2 || facts.held.get(viewer)?.role === 'seer') return null
  const seers = new Set(facts.standing.flatMap((c) => (c.target === viewer && !c.isWolf && c.speaker !== viewer && mayBeSeer(facts, c.speaker) && !facts.caught.has(c.speaker) ? [c.speaker] : [])))
  const [seer] = seers
  if (seer === undefined || seers.size > 1) return null
  const sure = seer === facts.provenSeer || facts.victims.some((v) => v.victim === seer)
  if (!sure && contendersFor(facts, seer, 'seer').length > 0) return null
  const clean = new Set([viewer, seer, ...facts.standing.flatMap((c) => (c.speaker === seer && !c.isWolf ? [c.target] : []))])
  const rest = facts.alive.filter((id) => !clean.has(id))
  return rest.length > 0 && rest.length <= facts.wolves - facts.caught.size + spare ? { seer, rest, sure } : null
}

/**
 * Every true, public thing `speaker` could say against `target` with a straight face: nothing they
 * did themselves, and nothing that rests on a seer they called a fake today.
 */
export function reasonsAgainst(facts: Facts, speaker: PlayerId, target: PlayerId): Reason[] {
  const { today } = facts
  const mine = new Set(faultsOf(facts, speaker).map(misstep))
  // Someone who claims to be the seer has only their own word to go by.
  const isSeer = facts.held.get(speaker)?.role === 'seer'
  // Everyone else goes by one seer at a time.
  const chosen = [...facts.seerClaimers].filter((id) => stanceOn(facts, speaker, id, today) === 'for')
  const relies = (seer: PlayerId) => (isSeer ? seer === speaker : stanceOn(facts, speaker, seer, today) !== 'against' && (chosen.length === 0 || chosen.includes(seer)))
  /** Nobody goes by the word of someone who called them a wolf. */
  const maligned = (seer: PlayerId) => facts.standing.some((c) => c.speaker === seer && c.target === speaker && c.isWolf)
  /** Whoever goes after the same person has no business asking what others have against them. */
  const after = new Set(facts.said.flatMap((s) => (s.day === today && s.speaker === speaker && (s.intent.type === 'accuse' || s.intent.type === 'vote') ? [s.intent.target] : [])))
  const condemned = (id: PlayerId) => after.has(id) || facts.standing.some((c) => c.target === id && c.isWolf && chosen.includes(c.speaker))
  /** Nobody is to blame for taking the speaker's own word, or for a side they have left since. */
  const isSettled = (r: Reason) =>
    (r.kind === 'vouched' || r.kind === 'shielded') &&
    (facts.standing.some((c) => c.speaker === speaker && c.target === r.for && !c.isWolf) ||
      facts.said.findLastIndex((s) => s.speaker === target && attackedBy(s.intent) === r.for && !isMild(s.intent)) > facts.said.findLastIndex((s) => s.speaker === target && speaksFor(s.intent, r.for)))
  /** Declared the same vote that day, whatever came of it. */
  const votedToo = (r: Reason) => r.kind === 'voted_for' && facts.said.some((s) => s.day === r.day && s.speaker === speaker && s.intent.type === 'vote' && s.intent.target === r.against)
  const joins = (r: Reason) => ((r.kind === 'no_reason' || r.kind === 'followed' || r.kind === 'hounded') && condemned(r.against)) || ((r.kind === 'no_reason' || r.kind === 'hounded') && tookPart(facts, speaker, r.against, r.day))
  const shares = (side: PlayerId | null) => side !== null && believesIn(facts, speaker, side, today)
  const shared = faultsOf(facts, target).filter(
    (r) => !concerns(r, speaker) && !mine.has(misstep(r) ?? '') && !(r.kind === 'seer_said' && (!relies(r.by) || maligned(r.by))) && !shares(sideTaken(r)) && !joins(r) && !isSettled(r) && !votedToo(r) && !(r.kind === 'hid_role' && isHiding(facts, speaker)),
  )
  const friend = facts.friendOf.get(speaker)
  /** Whoever turned on their friend first has not been betrayed when the friend hits back. */
  const close = friend === target && facts.forsaken.has(speaker)
  // Nobody blames others for a vote they cast themselves.
  const lost = friend !== undefined && !facts.votes.some((v) => v.voter === speaker && v.target === friend) ? facts.expelled.get(friend) : undefined
  const grudge = lost !== undefined && facts.votes.some((v) => v.day === lost && v.voter === target && v.target === friend)
  const unchecked = uncheckedBy(facts, speaker)
  /** Nobody complains about an attack they asked for. */
  const provoked = (day: number) => startedOn(facts, speaker, target, day)
  return [
    ...facts.said.flatMap((s): Reason[] => (s.speaker === target && s.intent.type === 'accuse' && !isMild(s.intent) && s.intent.target === speaker && !provoked(s.day) ? [{ kind: close ? 'betrayed_me' : 'accused_me', day: s.day }] : [])),
    ...facts.claims.flatMap((c): Reason[] => (c.speaker === target && c.target === speaker && c.isWolf && !provoked(c.day) ? [{ kind: close ? 'betrayed_me' : 'accused_me', day: c.day }] : [])),
    ...facts.votes.flatMap((v): Reason[] => (v.voter === target && v.target === speaker && !provoked(v.day) && !facts.votes.some((o) => o.day === v.day && o.voter === speaker && o.target === target) ? [{ kind: close ? 'betrayed_me' : 'voted_me', day: v.day }] : [])),
    ...(unchecked?.rest.includes(target) && relies(unchecked.seer) ? [{ kind: 'unchecked', seer: unchecked.seer } as const] : []),
    ...(grudge ? [{ kind: 'voted_out_friend', day: lost, friend: friend! } as const] : []),
    ...(grudge ? shared.filter((r) => !(r.kind === 'voted_for' && r.against === friend)) : shared),
  ]
}
