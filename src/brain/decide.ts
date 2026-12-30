import { isWolf, ROLE_SETS } from '../engine/game.ts'
import { createRng, pick, type Rng } from '../engine/rng.ts'
import type { ClaimedRole, Deduction, PlayerId, PlayerView, Reaction, Reason, Role, Slip, SpeechIntent } from '../engine/types.ts'
import {
  accusersOf,
  answersTo,
  asksOpinion,
  believesIn,
  clearedByProven,
  attackedBy,
  strikes,
  claimedIn,
  claimants,
  explained,
  fakeSeers,
  freshLoss,
  freshSeer,
  guardIsGone,
  hasQuarrelled,
  holdersOf,
  isHiding,
  isMild,
  isShameless,
  mayBeSeer,
  peopleAtHand,
  pendingQuestion,
  pleaTo,
  quarrelWithout,
  readFacts,
  reasonsAgainst,
  reliesOn,
  rightAbout,
  rolePoint,
  rivalsOf,
  seerWorth,
  saidFirst,
  settles,
  sideTaken,
  snappedOn,
  speaksFor,
  stanceAgainstSeer,
  stanceOn,
  stillAlive,
  targetsOf,
  trustedSeer,
  unanswered,
  UNIQUE_ROLES,
  type Facts,
  type Said,
  casesAgainst,
  hunterOf,
} from './facts.ts'
import { doubleActs } from './cops.ts'
import { CUNNING, SHARP, type Personality } from './personality.ts'
import { doubtersOfPush, frameLaid, isBlameFor, isTooHandy, pushOn, wordOn, wordSince } from './plans.ts'
import { isNews, linkOf, peopleIn } from './thread.ts'
import { isUnheeded, topicsOf, URGENT, voicesAgainst, weighedIn, type Topic } from './topic.ts'
import { emptyThreat, hasConfessed, jiltedBy, keepsName } from './record.ts'
import { stressOf } from './stress.ts'
import { bitesOn, calledOut, doubtersOfSave, lureOn, openBites, pushesIn, sprungOn, wasStung, readerOf } from './lures.ts'
import { chasedBy, wordsFail } from './hunt.ts'
import { baitsIn, choicesIn, everStoodBy, misquotesIn, soundingsIn, triedOn } from './tricks.ts'
import { memoryOf, rivalOf, type Rivalry } from './rival.ts'
import { ranked, suspicionOf, type Suspicion } from './suspicion.ts'

export interface Decision<T> {
  readonly value: T
  /** What the character was really thinking at this moment. Secret until the reveal. */
  readonly thought: string
  readonly suspicion: Suspicion
  /** From 0 to 1. */
  readonly stress: number
  readonly ploy?: Ploy
}

/** A move in the war of wits: laying a trap, walking into one, seeing it for what it is, or closing it. Secret until the reveal, like the thought behind it. */
export interface Ploy {
  readonly move: 'set' | 'bite' | 'smell' | 'spring'
  /** Whom it was meant for, or whose trap it was. */
  readonly with: PlayerId | null
}

interface Mind {
  readonly view: PlayerView
  readonly facts: Facts
  readonly me: PlayerId
  readonly p: Personality
  readonly rng: Rng
  readonly score: Suspicion
  readonly stress: number
  /** Living players other than me. */
  readonly others: readonly PlayerId[]
  /** Those of them who are not in my pack. The same as `others` for everyone but wolves. */
  readonly prey: readonly PlayerId[]
  /** The seer this one relies on, if a vote has shown who it is. The seer relies on nobody else. */
  readonly trusted: PlayerId | null
  /** The friend I came with, while they are still in the game. */
  readonly friend: PlayerId | null
  /** Whom I clashed with on an earlier day and have not forgotten. */
  readonly rival: Rivalry | null
}

function think(view: PlayerView, p: Personality, rng: Rng): Mind {
  const facts = readFacts(view)
  const me = view.self
  const others = facts.alive.filter((id) => id !== me)
  const prey = others.filter((id) => !view.pack?.includes(id))
  const friend = others.find((id) => id === facts.friendOf.get(me)) ?? null
  return { view, facts, me, p, rng, score: suspicionOf(view, facts, p), stress: stressOf(view, me, p), others, prey, trusted: trustedSeer(view, facts), friend, rival: rivalOf(view, facts, p) }
}

const nameOf = (m: Mind, id: PlayerId) => m.view.players[id]!.name
const chance = (m: Mind, probability: number) => m.rng() < probability

type Line = readonly [SpeechIntent, string, Ploy?]

/** Below this, they give things away. */
const SLOW = 0.35
const isSharp = (m: Mind) => m.p.wit >= SHARP

/** Going after a friend is never just another accusation, and everyone can see that it is not. */
const owned = <T extends SpeechIntent>(m: Mind, intent: T): T =>
  (intent.type === 'accuse' || intent.type === 'vote') && intent.target === m.friend ? { ...intent, betrays: true } : intent

/** Whoever comes forward as the seer has to deal with those who did so before. */
const challenged = <T extends SpeechIntent>(m: Mind, intent: T): T => {
  if (intent.type !== 'claim_result' || myClaims(m).length > 0 || metAsSeer(m)) return intent
  const claimed = [...m.facts.held].flatMap(([id, h]) => (h.role === 'seer' && id !== m.me && !m.facts.caught.has(id) ? [id] : []))
  const rival = claimed.find((id) => id === intent.target) ?? holdersOf(m.facts, 'seer').findLast((id) => claimed.includes(id)) ?? claimed.at(-1)
  return rival === undefined ? intent : { ...intent, rival }
}

const decided = <T extends SpeechIntent>(m: Mind, [value, thought, ploy]: readonly [T, string, Ploy?]): Decision<T> => ({ value: challenged(m, owned(m, value)), thought, suspicion: m.score, stress: m.stress, ...(ploy && { ploy }) })

function reasonFor(m: Mind, target: PlayerId): Reason {
  return reasonFrom(m, reasonsAgainst(m.facts, m.me, target), target)
}

/** What deserves to be brought up before odd manners do. */
const WEIGHTY: readonly Reason['kind'][] = ['fake_seer', 'voted_seer', 'voted_with_wolf', 'false_claim', 'late_claim', 'same_role', 'retracted', 'defended_wolf', 'claimed_cub', 'victim_suspected', 'victim_voted', 'left_word', 'cleared_by_wolf', 'took_their_word', 'mismatch', 'slipped', 'false_alarm', 'went_along', 'spared_wolf']

/** "They went after me" sounds petty next to anything else there is to say. */
const PETTY: readonly Reason['kind'][] = ['accused_me', 'voted_me']

/** Whom I told the table is no wolf, as long as I still say that I am the seer. */
const hasCleared = (m: Mind, id: PlayerId) =>
  (m.facts.held.get(m.me)?.role === 'seer' && myClaims(m).some((c) => c.target === id && !c.isWolf)) || (m.facts.held.get(m.me)?.role === 'bodyguard' && wardOf(m) === id)
/** Whom I told the table that I had saved. The wolves went for that one, so I cannot call them a wolf. */
function wardOf(m: Mind): PlayerId | null {
  const told = m.facts.said.findLast((s) => s.speaker === m.me && (s.intent.type === 'claim_guard' || s.intent.type === 'set_right' || s.intent.type === 'unmask'))?.intent
  return told === undefined ? null : told.type === 'claim_guard' ? told.target : told.type === 'set_right' || told.type === 'unmask' ? told.real : null
}
/** The same mind with those out of the question, unless that leaves nobody. */
function trueToMyWord(m: Mind): Mind {
  const [others, prey] = [m.others, m.prey].map((ids) => ids.filter((id) => !hasCleared(m, id))) as [PlayerId[], PlayerId[]]
  return prey.length === 0 ? m : { ...m, others, prey }
}

const wrongVotesHeard = (m: Mind) => m.facts.said.flatMap(({ intent }) => ('reason' in intent && intent.reason.kind === 'voted_for' ? [intent.reason] : []))
/** Half the table voted for the same innocent, so that charge says little about anyone in particular. Once somebody has made it about a vote, or it has been heard twice, it is worn out. */
const isWorn = (m: Mind, r: Reason): boolean =>
  r.kind === 'voted_for' && (wrongVotesHeard(m).length >= 2 || wrongVotesHeard(m).some((h) => h.day === r.day && h.against === r.against))
/** After this many times nobody wants to hear it again, even with nothing else to say. */
const TOO_OFTEN = 3

function reasonFrom(m: Mind, known: readonly Reason[], target: PlayerId): Reason {
  // It takes a sharp eye to see what two people did not do.
  const all = known.filter((r) => !isOwnWork(m, r) && (r.kind !== 'double_act' || isSharp(m)) && !(r.kind === 'voted_for' && wrongVotesHeard(m).length >= TOO_OFTEN))
  // Whoever has seen it with their own eyes needs no other reason.
  if (sawWolf(m, target)) return { kind: 'seer_said', by: m.me }
  const confessed = all.find((r) => (r.kind === 'blurted_wolf' && r.day === m.view.day) || (r.kind === 'claimed_cub' && hasConfessed(m.facts, target)))
  if (confessed) return confessed
  // Bring up something new before repeating oneself.
  const used = new Set(m.facts.said.flatMap((s) => (s.speaker === m.me && 'reason' in s.intent && s.intent.target === target ? [JSON.stringify(s.intent.reason)] : [])))
  const unused = all.filter((r) => !used.has(JSON.stringify(r)))
  // Hiding a role is the weakest thing to bring up, and having it copied is no fault at all. Both wait until there is nothing else.
  const better = unused.filter((r) => r.kind !== 'hid_role' && !isWorn(m, r) && !(r.kind === 'same_role' && saidFirst(m.facts, target, r.with)))
  const spare = all.filter((r) => !isWorn(m, r))
  const found = [better, unused.filter((r) => !isWorn(m, r)), spare, all].find((list) => list.length > 0) ?? []
  const seer = found.find((r) => r.kind === 'seer_said')
  if (seer && chance(m, 0.7)) return seer
  // Counting out loud settles more than anything anyone did.
  const left = found.find((r) => r.kind === 'unchecked')
  if (left && chance(m, 0.8)) return left
  const weighty = found.filter((r) => WEIGHTY.includes(r.kind))
  if (weighty.length > 0 && chance(m, 0.6)) return pick(m.rng, weighty)
  const solid = found.filter((r) => !PETTY.includes(r.kind))
  if (solid.length > 0 && chance(m, 0.7)) return pick(m.rng, solid)
  return found.length > 0 ? pick(m.rng, found) : { kind: 'gut' }
}

const accuse = (m: Mind, target: PlayerId, why: string): Line => [
  { type: 'accuse', target, reason: reasonFor(m, target) },
  why,
]

const myClaims = (m: Mind) => m.facts.claims.filter((c) => c.speaker === m.me)
/** Whether I told everyone that my inspection found a wolf there, and can still say so. */
const sawWolf = (m: Mind, id: PlayerId) => mayBeSeer(m.facts, m.me) && myClaims(m).some((c) => c.target === id && c.isWolf)
const isAlive = (m: Mind, id: PlayerId) => m.facts.alive.includes(id)

const accusedToday = (m: Mind) => accusersOf(m.facts, m.me, m.view.day).filter((id) => isAlive(m, id))
const hasClaimed = (m: Mind) =>
  m.facts.story.has(m.me) || UNIQUE_ROLES.includes(m.facts.held.get(m.me)?.role ?? 'villager')
/** Called themself the seer when everyone met. */
const metAsSeer = (m: Mind) => m.facts.introduced.get(m.me) === 'seer'

/** Whether a living packmate already stands by this role. Claiming it as well would sink them both. */
const friendHolds = (m: Mind, role: ClaimedRole) => m.view.pack?.some((id) => isAlive(m, id) && m.facts.held.get(id)?.role === role) ?? false

/** Claims a role, or fights for it when someone else already stands by it. */
function claimAs(m: Mind, role: ClaimedRole, why: string): Line {
  const holder = holdersOf(m.facts, role).findLast((id) => id !== m.me)
  if (holder === undefined || !UNIQUE_ROLES.includes(role)) return [{ type: 'claim_role', role }, why]
  return [{ type: 'contest', target: holder, role }, `${why} ถึง ${nameOf(m, holder)} จะอ้างไปก่อนแล้วก็ตาม`]
}

/** Several people are after me. Once votes are declared, only those count. */
function cornered(m: Mind): boolean {
  const votes = tallyOf(m)
  return votes.size > 0 ? (votes.get(m.me) ?? 0) >= 2 : new Set(accusedToday(m)).size > 1
}

/** Cornered people sometimes claim a role to make others think twice about voting for them. */
function bluffRole(m: Mind): Line | null {
  const { role } = m.view
  if (role === 'bodyguard' || role === 'seer' || hasClaimed(m)) return null
  const jester = { wolf: 0.02 + m.p.deceit * 0.08, cub: 0.06 + m.p.deceit * 0.16, jester: 0.1, villager: m.p.deceit > 0.5 ? 0.06 : 0 }[role]
  if (!friendHolds(m, 'jester') && chance(m, jester * (0.7 + m.stress))) {
    if (role === 'jester') return claimAs(m, 'jester', 'บอกความจริงไปเลยว่าเป็นตัวตลก คนจะได้คิดว่าเราโกหกแล้วโหวตเรา')
    return claimAs(m, 'jester', 'โดนรุมแล้ว แกล้งเป็นตัวตลก คนจะได้ไม่กล้าโหวตเรา')
  }
  if (m.view.mode !== 'easy' && !friendHolds(m, 'bodyguard') && m.p.deceit > 0.6 && !isSharp(m) && chance(m, 0.15)) {
    return claimAs(m, 'bodyguard', 'โดนรุมแล้ว อ้างเป็นบอดี้การ์ดขู่ไว้ก่อน ทั้งที่ไม่ได้เป็น')
  }
  return null
}

/** A villager may pose as the seer, to draw the wolf's attack or to get out of trouble. */
function villagerPose(m: Mind): Line | null {
  if (m.p.deceit < 0.55 || hasClaimed(m) || m.facts.seerClaimers.size > 0 || !chance(m, 0.02)) return null
  const byTrust = ranked(m.score, m.others)
  return chance(m, 0.75) || hasBacked(m, byTrust[0]!)
    ? fakeResult(m, byTrust.at(-1)!, false, 'แกล้งเป็นผู้หยั่งรู้ ล่อให้หมาป่ามาฆ่าเราแทนตัวจริง')
    : fakeResult(m, byTrust[0]!, true, `แกล้งเป็นผู้หยั่งรู้ กดดัน ${nameOf(m, byTrust[0]!)} ที่เราสงสัยอยู่แล้ว`)
}

/** Whoever posed as the seer needs a new result each day, or the story falls apart. */
function keepPosing(m: Mind): Line | null {
  const mine = myClaims(m)
  // Once caught lying, or once the real one is known, only someone who wants to look bad goes on.
  if (m.view.role !== 'jester' && (m.facts.discredited.has(m.me) || m.facts.provenSeer !== null)) return null
  // Whoever admitted to making it up is done with it.
  if (m.facts.held.get(m.me)?.role !== 'seer') return null
  if (m.view.role === 'seer' || (mine.length === 0 && !metAsSeer(m)) || mine.some((c) => c.night === m.view.day) || !chance(m, 0.35)) return null
  const fresh = m.others.filter((id) => !mine.some((c) => c.target === id))
  if (fresh.length === 0) return null
  const suspects = fresh.filter((id) => !hasBacked(m, id))
  const accuses = suspects.length > 0 && !mine.some((c) => c.isWolf) && chance(m, 0.4)
  // Nobody clears the one they have been after all day.
  const clean = fresh.filter((id) => !stoodAgainst(m, id))
  const target = !accuses ? pick(m.rng, clean.length > 0 ? clean : fresh) : isWolf(m.view.role) ? scapegoat(m, suspects.filter((id) => m.prey.includes(id))) : pick(m.rng, suspects)
  // With everyone cleared there would be no wolf left to look for.
  if (target === undefined || (!accuses && m.others.every((id) => id === target || hasCleared(m, id)))) return null
  return fakeResult(m, target, accuses, `อ้างเป็นผู้หยั่งรู้ไปแล้ว ต้องปั้นผลตรวจเรื่อง ${nameOf(m, target)} ต่อให้เนียน`)
}

/** Whoever says they are the seer, or the cub, has no use for somebody else's inspection, and nor has anyone who called that seer a fake or a wolf. */
const mayQuote = (m: Mind, seer: PlayerId) => {
  const mine = m.facts.held.get(m.me)?.role
  // An outburst takes nothing back: whoever last spoke of their role by telling a result still says they are the seer.
  const last = m.facts.said.findLast((s) => s.speaker === m.me && (s.intent.type === 'claim_role' || s.intent.type === 'claim_result'))?.intent.type
  return mine !== 'seer' && mine !== 'cub' && last !== 'claim_result' && !hasDisputed(m, seer, 'seer') && !isFakeToMe(m, seer) && !myClaims(m).some((c) => c.target === seer && c.isWolf)
}
/** A seer nobody has caught lying who found me to be no wolf. Worth a word once a day, though not to that very seer. */
function witnessFor(m: Mind, accuser: PlayerId): PlayerId | null {
  if (doneToday(m, (i) => i.type === 'deny' && i.clearedBy !== undefined) > 0 || m.facts.held.get(accuser)?.role === 'seer') return null
  const witness = m.facts.standing.findLast((c) => c.target === m.me && !c.isWolf && c.speaker !== m.me && mayBeSeer(m.facts, c.speaker))?.speaker
  return witness !== undefined && mayQuote(m, witness) && !stoodAgainst(m, witness) && chance(m, 0.6) ? witness : null
}

/** Answers everyone who is waiting at once, starting with whoever spoke just now, then with the most serious thing said. */
function denyAll(m: Mind, waiting: readonly Said[]): Line {
  const gravity = (said: Said) =>
    said === m.facts.said.at(-1) ? 4 : said.intent.type === 'claim_result' ? 3 : 'reason' in said.intent && said.intent.reason.kind !== 'gut' ? 2 : said.intent.type === 'question' ? 0 : 1
  const [main, ...rest] = [...waiting].reverse().sort((a, b) => gravity(b) - gravity(a))
  const accuser = main!.speaker
  const also = rest.map((s) => s.speaker)
  const proven = clearedByProven(m.facts, m.me)
  const seer = proven !== null && mayQuote(m, proven) ? proven : witnessFor(m, accuser)
  if (seer !== null) return [{ type: 'deny', accuser, ...(also.length > 0 && { also }), clearedBy: seer }, `${nameOf(m, seer)} ตรวจเราแล้วว่าไม่ใช่หมาป่า ต้องเตือนให้จำ`]
  if (also.length === 0) return [{ type: 'deny', accuser }, `${nameOf(m, accuser)} เล่นงานเรา ต้องแก้ตัว`]
  return [{ type: 'deny', accuser, also }, `โดน ${waiting.length} คนเล่นงานพร้อมกัน ต้องตอบทีเดียว`]
}

/** Whom out of `ids` I would speak about: among near-equal suspects, one there is something concrete to say about, and rather one the talk is about already. */
function suspectAmong(m: Mind, ids: readonly PlayerId[]): PlayerId | undefined {
  const all = ranked(m.score, ids.filter((id) => !hasCleared(m, id)))
  const [first] = all
  if (first === undefined) return undefined
  const near = peopleAtHand(m.facts, m.view.day)
  const within = (margin: number, ifAtHand = margin) => all.filter((id) => m.score[first]! - m.score[id]! < (near.includes(id) ? ifAtHand : margin))
  // Once a few people have gone after someone, there is more to learn from looking elsewhere.
  const open = within(1.5).filter((id) => voicesAgainst(m.facts, id, m.view.day) < 3)
  const pool = voicesAgainst(m.facts, first, m.view.day) >= 3 && open.length > 0 && chance(m, 0.75) ? open : within(0.4, 1)
  const known = pool.filter((id) => reasonsAgainst(m.facts, m.me, id).length > 0)
  return known.find((id) => near.includes(id)) ?? known[0] ?? pool.find((id) => near.includes(id)) ?? pool[0]
}

/** Whether they have said today whom they are after. */
const hasNamedAnyone = (m: Mind, id: PlayerId) => m.facts.said.some((s) => s.day === m.view.day && s.speaker === id && attackedBy(s.intent) !== null && !isMild(s.intent))
/** Passes the word to one of those the talk is about, more often than not, if nobody has asked them yet today what they think. */
function askInTurn(m: Mind, eagerness = 0.6): Line | null {
  if (!chance(m, eagerness)) return null
  const unasked = peopleAtHand(m.facts, m.view.day).filter(
    (id) => m.others.includes(id) && !sawWolf(m, id) && !hasNamedAnyone(m, id) && !m.facts.said.some((s) => s.day === m.view.day && s.intent.type === 'question' && s.intent.target === id && s.intent.reason.kind === 'gut'),
  )
  if (unasked.length === 0) return null
  const other = pick(m.rng, unasked)
  return [{ type: 'question', target: other, reason: { kind: 'gut' } }, `ฟังอยู่ว่าคุยอะไรกัน อยากรู้ว่า ${nameOf(m, other)} คิดยังไง`]
}

/** What an ordinary villager would say. Other roles fall back to this to blend in. */
function villagerTalk(m: Mind): Line {
  const accusers = accusedToday(m)
  const waiting = unanswered(m.facts, m.me, m.view.day)
  if (waiting.length > 0) {
    const bluff = cornered(m) ? bluffRole(m) : null
    return bluff ?? denyAll(m, waiting)
  }

  // Jumpy people do this too, so an unprompted denial never proves a jester.
  if (accusers.length === 0 && isUnasked(m) && chance(m, 0.01 + m.p.paranoia * 0.02 + m.stress * 0.02)) {
    return [{ type: 'deny', accuser: null }, 'กลัวโดนเพ่งเล็ง เลยรีบออกตัวไว้ก่อน']
  }

  const [first] = ranked(m.score, m.others)
  const top = suspectAmong(m, m.others)
  if (first === undefined || top === undefined) return [{ type: 'remark' }, 'ไม่มีอะไรจะพูด']
  const strength = m.score[top]!
  const name = nameOf(m, top)
  if (strength > 2.6 - m.p.boldness) return accuse(m, top, `สงสัย ${name} มากพอจะกล่าวหาตรงๆ`)
  if (!chance(m, m.p.talkative + 0.35)) return askInTurn(m) ?? [{ type: 'remark' }, `ยังไม่แน่ใจ ขอดูไปก่อน เอียงไปทาง ${name} นิดๆ`]

  const trusted = ranked(m.score, m.others).at(-1)!
  if (accusersOf(m.facts, trusted, m.view.day).length > 0 && !stoodAgainst(m, trusted) && chance(m, 0.5)) {
    return [{ type: 'defend', target: trusted, reason: { kind: 'gut' } }, `${nameOf(m, trusted)} ดูบริสุทธิ์ ไม่อยากให้โดนโหวต`]
  }
  if (strength > 1.8 - m.p.boldness) {
    const why = top === first ? `${name} น่าสงสัยที่สุดตอนนี้` : `สงสัย ${name} พอๆ กับ ${nameOf(m, first)} แต่ ${name} มีเรื่องให้ชี้ชัดกว่า`
    return accuse(m, top, why)
  }
  return [{ type: 'question', target: top, reason: reasonFor(m, top) }, `อยากลองแหย่ ${name} ดูปฏิกิริยา`]
}

const plainVillagerTalk = (m: Mind): Line => keepPosing(m) ?? villagerPose(m) ?? wonderWhy(m) ?? villagerTalk(m)

function seerTalk(m: Mind): Line {
  const results = m.view.seerResults ?? []
  const wolf = results.find((r) => r.isWolf && isAlive(m, r.target))
  const claimed = myClaims(m).length > 0 || metAsSeer(m)
  // Some seers answer a pretender at once. Others let the lie run and wait for a better moment.
  const pretenders = m.facts.standing.filter((c) => c.speaker !== m.me)
  const mustObject = pretenders.some((c) => (c.target === m.me && c.isWolf) || results.some((r) => r.target === c.target && r.isWolf !== c.isWolf))
  const rival = mustObject || (m.p.boldness > 0.45 && [...m.facts.seerClaimers].some((id) => id !== m.me))
  const waiting = wolf !== undefined && !claimed && !mustObject && fearsTheCub(m)
  const hasty = results.length > 0 && m.p.wit < SLOW && chance(m, 0.3)
  const reveal =
    claimed || hasty ||
    (!waiting &&
      ((wolf !== undefined && (m.p.boldness > 0.55 || m.view.day >= 2)) ||
        (results.length > 0 && (rival || accusedToday(m).length > 1 || m.view.day >= 3 || m.stress > 0.7))))

  const opening = !m.facts.said.some((s) => s.day === m.view.day && s.speaker === m.me)
  if (m.view.mode === 'hard' && wolf && !claimed && !rival && opening && isSharp(m) && m.view.day > 0 && accusedToday(m).length === 0 && lureOn(m.facts, m.view.day) === null && !triedOn(m.facts.said, m.view.day) && chance(m, SOUNDS_OUT)) {
    const asked = soundOut(m, wolf.target, true)
    if (asked) return asked
  }
  if (reveal && (opening || claimed || rival || accusedToday(m).length > 1)) {
    const told = new Set(myClaims(m).map((c) => c.target))
    const next = wolf && !told.has(wolf.target) ? wolf : results.find((r) => !told.has(r.target))
    if (next) {
      return [
        { type: 'claim_result', night: next.day, target: next.target, isWolf: next.isWolf },
        next.isWolf ? `เจอหมาป่าแล้ว คือ ${nameOf(m, next.target)} ต้องเปิดตัว` : hasty && !claimed ? 'ตื่นเต้น อยากบอกผลตรวจ ลืมคิดว่าหมาป่าก็ฟังอยู่' : `เปิดตัวบอกผลที่ตรวจได้ ให้คนเชื่อ`,
      ]
    }
    if (wolf) {
      return [{ type: 'accuse', target: wolf.target, reason: { kind: 'seer_said', by: m.me } }, 'ย้ำผลตรวจ ต้องโหวตหมาป่าให้ออก']
    }
  }
  if (wolf) return accuse(m, wolf.target, waiting ? `รู้ว่า ${nameOf(m, wolf.target)} เป็นหมาป่า แต่ถ้าเป็นลูกหมาป่าจะลากเราไปด้วย รอให้มีคนดีที่ยืนยันได้ก่อนค่อยเปิดตัว` : `รู้ว่า ${nameOf(m, wolf.target)} เป็นหมาป่า แต่ยังไม่อยากเปิดตัว บอกใบ้ไปก่อน`)
  const innocent = results.find((r) => !r.isWolf && isAlive(m, r.target) && !stoodAgainst(m, r.target) && accusersOf(m.facts, r.target, m.view.day).length > 0)
  if (innocent) {
    return [
      { type: 'defend', target: innocent.target, reason: { kind: 'gut' } },
      `ตรวจแล้ว ${nameOf(m, innocent.target)} ไม่ใช่หมาป่า ช่วยกันไว้โดยไม่เปิดตัว`,
    ]
  }
  return villagerTalk(m)
}

/** Nobody could have inspected a wolf last night and stood up for them this morning. */
const hasBacked = (m: Mind, id: PlayerId) => doneToday(m, (i) => speaksFor(i, id)) > 0

function fakeResult(m: Mind, target: PlayerId, isWolf: boolean, why: string): Line {
  return [{ type: 'claim_result', night: m.view.day, target, isWolf }, why]
}

/** A lie lands best on someone the table already doubts. */
function scapegoat(m: Mind, ids: readonly PlayerId[]): PlayerId | undefined {
  return ids.length === 0 ? undefined : best(m, ids, (id) => voicesAgainst(m.facts, id, m.view.day) + m.score[id]! * 0.5 + m.rng() * 0.5)
}

/** Whether anyone could still stand up and say "no, I am the seer". */
const seerSpent = (m: Mind) =>
  [...m.facts.victims.map((v) => v.victim), ...m.facts.dragged.keys()].some((id) => m.facts.seerClaimers.has(id)) && ![...m.facts.seerClaimers].some((id) => m.prey.includes(id))

/** A wolf lies about being the seer only when there is something to gain. */
function wolfPose(m: Mind): Line | null {
  if (hasClaimed(m) || m.facts.provenSeer !== null || friendHolds(m, 'seer') || (isSharp(m) && friendHolds(m, 'bodyguard'))) return null
  const namedFriend = m.facts.standing.find((c) => c.isWolf && isAlive(m, c.speaker) && isAlive(m, c.target) && m.view.pack?.includes(c.target))
  // It hardly ever saves the friend and gives this one away as well, so only a reckless wolf tries.
  if (namedFriend && !hasBacked(m, namedFriend.speaker) && !contradictsMe(m) && m.p.deceit > 0.5 && m.p.boldness > 0.6 && chance(m, 0.15)) {
    return fakeResult(m, namedFriend.speaker, true, `${nameOf(m, namedFriend.speaker)} จับเพื่อนเราได้ อ้างเป็นผู้หยั่งรู้สวนเพื่อช่วยเพื่อน`)
  }
  // Whoever says it first is believed, so the real one will look like the copy.
  if (isSharp(m) && m.view.mode !== 'easy' && m.view.day <= 2 && m.facts.seerClaimers.size === 0 && accusedToday(m).length === 0 && chance(m, 0.1 + m.p.deceit * 0.2)) {
    const partner = partnerOf(m)
    const cleared = notPursued(m, partner !== undefined && chance(m, 0.35) ? [partner] : m.prey)
    if (cleared === null) return null
    return fakeResult(m, cleared, false, `ยังไม่มีใครอ้างเป็นผู้หยั่งรู้ ชิงอ้างก่อน ตัวจริงออกมาทีหลังจะดูเหมือนคนปลอม`)
  }
  if (seerSpent(m) && !contradictsMe(m) && m.p.deceit > 0.4 && chance(m, 0.2)) {
    // Accusing someone the moment nobody can object looks bad. Clearing a friend does the pack more good.
    const friend = m.view.pack?.find((id) => isAlive(m, id))
    const cleared = notPursued(m, friend !== undefined && chance(m, 0.5) ? [friend] : m.prey)
    if (cleared !== null && chance(m, 0.35 + m.p.deceit * 0.4)) return fakeResult(m, cleared, false, `คนที่อ้างเป็นผู้หยั่งรู้ตายแล้ว ไม่มีใครค้าน สวมรอยแล้วบอกว่า ${nameOf(m, cleared)} ไม่ใช่หมาป่า ให้คนไว้ใจ`)
    const target = scapegoat(m, m.prey.filter((id) => !hasBacked(m, id)))
    if (target !== undefined) return fakeResult(m, target, true, `คนที่อ้างเป็นผู้หยั่งรู้ตายแล้ว ไม่มีใครค้าน สวมรอยแล้วชี้ ${nameOf(m, target)} ที่คนสงสัยอยู่`)
  }
  return null
}

/** Whether I have ever stood by this player, or gone by what they saw. */
const everBacked = (m: Mind, id: PlayerId) => m.facts.said.some(({ speaker, intent }) => speaker === m.me && reliesOn(intent, id))
/** Whether posing as the seer would give the lie to what I said about the one who was there before. The slow do not think of that. */
const contradictsMe = (m: Mind) => isSharp(m) && [...m.facts.seerClaimers].some((id) => id !== m.me && everBacked(m, id))

/**
 * Nobody died, and the pack knows whom it went for. Whoever says so first has a story that fits,
 * and the real bodyguard must either let it stand or come forward and be next.
 */
function takeCredit(m: Mind): Line | null {
  const { lastAttack, day, mode } = m.view
  // Nobody believes a story told by whoever has just been named, and two big roles in one pack fall together.
  if (friendHolds(m, 'seer') || m.facts.standing.some((c) => c.target === m.me && c.isWolf && mayBeSeer(m.facts, c.speaker))) return null
  if (mode === 'easy' || !isSharp(m) || day === 0 || hasClaimed(m) || lastAttack === null || lastAttack === undefined || !m.prey.includes(lastAttack)) return null
  if (m.facts.victims.some((v) => v.day === day) || holdersOf(m.facts, 'bodyguard').length > 0 || !chance(m, CREDIT[mode === 'hard' ? 'hard' : 'usual'].least + m.p.deceit * CREDIT[mode === 'hard' ? 'hard' : 'usual'].deceit)) return null
  return [{ type: 'claim_guard', night: day, target: lastAttack }, `เมื่อคืนเราตี ${nameOf(m, lastAttack)} แล้วโดนกัน ชิงอ้างว่าเราเป็นคนกันเอง ตัวจริงจะได้เผยตัวหรือไม่ก็ต้องเงียบ`]
}
const CREDIT = { usual: { least: 0.08, deceit: 0.2 }, hard: { least: 0.35, deceit: 0.35 } }

/** How often it is said that a seer should be dead by now: by a sharp wolf, and by those who fall for it. */
const WONDERS = { wolf: 0.35, least: 0.03, paranoia: 0.12 }
/** After this many on one day it has done what it can. */
const WONDERED = 2
/** A seer who was left alone makes people think. The pack counts on that, and slow or suspicious villagers help it along. */
function wonderWhy(m: Mind): Line | null {
  const { mode, day, role } = m.view
  // A pack with a seer of its own would only draw eyes to that one.
  if (mode === 'easy' || friendHolds(m, 'seer') || (isWolf(role) ? !isSharp(m) : isSharp(m) || role !== 'villager')) return null
  const seer = m.prey.find((id) => stillAlive(m.facts, id, day) !== null && stanceOn(m.facts, m.me, id, day) === null && !hasBacked(m, id) && !stoodAgainst(m, id) && id !== m.friend)
  if (seer === undefined) return null
  if (m.facts.said.filter((s) => s.day === day && 'reason' in s.intent && s.intent.reason.kind === 'still_alive').length >= WONDERED) return null
  if (!chance(m, isWolf(role) ? WONDERS.wolf : WONDERS.least + m.p.paranoia * WONDERS.paranoia)) return null
  const why = isWolf(role) ? `${nameOf(m, seer)} เปิดตัวแล้วแต่ยังไม่ตาย เอามาถามให้วงสงสัยว่าเป็นตัวปลอม` : `${nameOf(m, seer)} เปิดตัวแล้วหมาป่าไม่แตะ แปลกๆ`
  return [{ type: chance(m, 0.5) ? 'question' : 'accuse', target: seer, reason: { kind: 'still_alive', day: stillAlive(m.facts, seer, day)! } }, why]
}

/** How often a sharp player says something only to see who jumps. */
const LAYS_TRAP = { usual: { village: 0.2, bold: 0.2, wolf: 0.1, deceit: 0.16 }, hard: { village: 0.42, bold: 0.2, wolf: 0.45, deceit: 0.3 } }
/** What a hint would be lost in. In a hard game people keep their traps going through anything less. */
const DROWNS_OUT: readonly Topic['kind'][] = ['wolf_claim', 'seer_proved', 'clearing', 'threat', 'jester_claim', 'snapped', 'slipped', 'withheld', 'floated']
/**
 * "I know who it is." Nobody knows whether that is true, and someone with something to hide may not
 * be able to leave it alone. It costs something: the wolves may take it for a seer's word.
 * Or a name out of nowhere, to see who is glad to go along.
 */
function layTrap(m: Mind): Line | null {
  const { day, role, mode } = m.view
  if (mode === 'easy' || day === 0 || !isSharp(m) || role === 'jester' || hasClaimed(m) || m.facts.alive.length < 5) return null
  if (lureOn(m.facts, day) !== null || triedOn(m.facts.said, day) || wordOn(m.facts, day) !== null || accusedToday(m).length > 0) return null
  // One plan at a time, and last night's is still running.
  if (frameLaid(m.facts, m.view) !== null) return null
  const used = new Set(m.facts.said.flatMap((s) => (s.speaker === m.me && (s.intent.type === 'withhold' || s.intent.type === 'float') ? [s.intent.type] : [])))
  if (used.size > 1) return null
  // A seer who has found one has better things to do, and nobody hears a hint while the table is on fire.
  if (m.view.seerResults?.some((r) => r.isWolf && isAlive(m, r.target)) || topicsOf(m.facts, day).some((t) => t.heat >= URGENT && (mode !== 'hard' || DROWNS_OUT.includes(t.kind)))) return null
  const often = LAYS_TRAP[mode === 'hard' ? 'hard' : 'usual']
  if (!chance(m, isWolf(role) ? often.wolf + m.p.deceit * often.deceit : often.village + m.p.boldness * often.bold)) return null
  const mark = rivalAmong(m, m.prey) ?? best(m, m.prey, (id) => m.score[id]! - (id === m.friend ? 1 : 0))
  if (mode === 'hard') return byTaste(m, mark)
  return used.has('withhold') || (!used.has('float') && chance(m, 0.5)) ? throwName(m, mark) : holdBack(m, mark)
}

/** Someone they do not really suspect, and who has no story of their own to tell. */
function throwName(m: Mind, mark: PlayerId): Line | null {
  const names = m.prey.filter((id) => id !== mark && id !== m.friend && !hasBacked(m, id) && !hasCleared(m, id) && !m.facts.held.has(id) && accusersOf(m.facts, id, m.view.day).length === 0 && m.score[id]! > -50)
  if (names.length === 0) return null
  const decoy = ranked(m.score, names).at(-1)!
  const why = isWolf(m.view.role)
    ? `โยนชื่อ ${nameOf(m, decoy)} ออกไป ใครรีบเห็นด้วยเราก็ชี้คนนั้น ถ้าไม่มีใครค้านก็ได้ลง ${nameOf(m, decoy)} จริงๆ เข้าทางเราทั้งคู่`
    : `ไม่ได้สงสัย ${nameOf(m, decoy)} หรอก อยากรู้ว่าใครจะรีบเห็นด้วยทั้งที่ไม่มีเหตุผลสักข้อ จับตา ${nameOf(m, mark)} เป็นพิเศษ`
  return [{ type: 'float', target: decoy }, remembering(m, mark, why), { move: 'set', with: mark }]
}

function holdBack(m: Mind, mark: PlayerId): Line {
  const why = isWolf(m.view.role)
    ? `ไม่ต้องรู้อะไรจริงก็พูดได้ ใครร้อนตัวก่อน เราก็มีคนให้วงไล่แล้ว จับตา ${nameOf(m, mark)} ไว้`
    : `ยังไม่มีหลักฐานหรอก แต่คนที่เป็นจริงจะนั่งไม่ติด พูดลอยๆ แล้วจับตา ${nameOf(m, mark)} ไว้`
  return [{ type: 'withhold' }, remembering(m, mark, why), { move: 'set', with: mark }]
}

type Trick = 'misquote' | 'choose' | 'sounding' | 'float' | 'withhold'
/** What the people of a hard game are drawn to. Holding a name back is the oldest trick there is, and whoever watches many games would soon see it coming. */
const TASTE: Readonly<Record<Trick, number>> = { misquote: 0.23, choose: 0.2, sounding: 0.22, float: 0.38, withhold: 0.06 }
const trickIn = (intent: SpeechIntent): Trick | null =>
  intent.type === 'withhold' || intent.type === 'float' ? intent.type : intent.type === 'question' && (intent.reason.kind === 'misquote' || intent.reason.kind === 'choose' || intent.reason.kind === 'sounding') ? intent.reason.kind : null
/** Everyone has their own way of trying people out, drawn anew each game. What the table has seen already comes last. */
function byTaste(m: Mind, mark: PlayerId): Line | null {
  const liking = createRng(String(m.p.quirk), 'taste')
  const tricks = (Object.keys(TASTE) as Trick[]).map((trick) => ({ trick, pull: Math.log(liking()) / TASTE[trick] })).sort((a, b) => b.pull - a.pull).map(({ trick }) => trick)
  const seen = m.facts.said.flatMap(({ speaker, intent }) => (trickIn(intent) === null ? [] : [{ trick: trickIn(intent)!, isMine: speaker === m.me }]))
  if (seen.filter((s) => s.isMine).length > 1) return null
  const fresh = tricks.filter((trick) => !seen.some((s) => s.trick === trick))
  for (const trick of [...fresh, ...tricks.filter((t) => !fresh.includes(t) && !seen.some((s) => s.isMine && s.trick === t))]) {
    const line = { misquote, choose: offerChoice, sounding: (x: Mind, about: PlayerId) => soundOut(x, about, false), float: throwName, withhold: holdBack }[trick](m, mark)
    if (line) return line
  }
  return null
}

/** Someone I may try out: not a friend, nor anyone I gave my word for. */
const mayTry = (m: Mind, id: PlayerId) => id !== m.friend && !hasBacked(m, id) && !hasCleared(m, id) && m.score[id]! > -50 && !m.facts.jesterClaimers.has(id)

/** Puts words in someone's mouth. Whoever remembers what they said puts it right, and whoever has much to keep in mind may not. */
function misquote(m: Mind, mark: PlayerId): Line | null {
  const { day, role } = m.view
  const today = m.facts.said.filter((s) => s.day === day && s.intent.type !== 'vote')
  for (const target of [mark, ...ranked(m.score, m.prey).slice(0, 4)]) {
    // Everyone can look it up, so they must have said something, and none of it may come close.
    if (!mayTry(m, target) || !today.some((s) => s.speaker === target)) continue
    const names = m.others.filter((id) => id !== target && m.facts.friendOf.get(target) !== id && !everStoodBy(m.facts, target, id) && !today.some((s) => s.speaker === target && peopleIn(s.intent).includes(id)))
    const about = ranked(m.score, names)[0]
    if (about === undefined) continue
    const [name, other] = [nameOf(m, target), nameOf(m, about)]
    const why = isWolf(role)
      ? `${name} ไม่เคยเข้าข้าง ${other} หรอก แต่ถ้าเผลอรับ ทุกคนจะเห็นว่าจำคำตัวเองไม่ได้ เราก็มีเรื่องให้เล่น`
      : `${name} ไม่เคยเข้าข้าง ${other} เลย แกล้งพูดผิดดู คนพูดจริงจะแย้งทันที คนที่มัวจำเรื่องโกหกของตัวเองอาจเออออไปด้วย`
    return [{ type: 'question', target, reason: { kind: 'misquote', day, about } }, remembering(m, target, why), { move: 'set', with: target }]
  }
  return null
}

/** Has somebody choose between two names. Whatever they say can be held against them once one of the two is out. */
function offerChoice(m: Mind, mark: PlayerId): Line | null {
  const { day, role } = m.view
  const names = ranked(m.score, m.others.filter((id) => m.score[id]! > -50 && !m.view.pack?.includes(id) && !m.facts.jesterClaimers.has(id) && !hasCleared(m, id) && id !== m.friend))
  for (const target of [...ranked(m.score, m.prey).filter((id) => id !== mark), mark]) {
    if (!mayTry(m, target)) continue
    // An answer they have given already would be worth nothing.
    const isNew = (id: PlayerId) => id !== target && m.facts.friendOf.get(target) !== id && !everStoodBy(m.facts, target, id) && !m.facts.said.some((s) => s.day === day && s.speaker === target && peopleIn(s.intent).includes(id))
    const [one, other] = names.filter(isNew)
    if (one === undefined || other === undefined) continue
    const [name, a, b] = [nameOf(m, target), nameOf(m, one), nameOf(m, other)]
    const why = isWolf(role)
      ? `ให้ ${name} เลือกระหว่าง ${a} กับ ${b} จะเอาใครก็เข้าทางเรา แล้ววันหลังยังเอาคำตอบมาเล่นได้อีก`
      : `สงสัยทั้ง ${a} ทั้ง ${b} ให้ ${name} เลือกคนนึง ถ้าวันหลังรู้ว่าใครเป็นหมาป่า คำตอบวันนี้จะบอกเองว่า ${name} อยู่ฝั่งไหน`
    return [{ type: 'question', target, reason: { kind: 'choose', day, one, other } }, remembering(m, target, why), { move: 'set', with: target }]
  }
  return null
}

/**
 * Asks somebody what they make of `about`. Anyone may do so. A seer who `knows` does it before telling what they saw,
 * for whoever stands up for a wolf without being asked to has told more than they meant to.
 */
function soundOut(m: Mind, about: PlayerId, knows: boolean): Line | null {
  const { day, role } = m.view
  if (!knows && (!mayTry(m, about) || about === m.trusted)) return null
  // Whoever has spoken of them today has given their answer.
  const target = ranked(m.score, m.prey).find((id) => id !== about && mayTry(m, id) && !m.facts.said.some((s) => s.day === day && s.speaker === id && peopleIn(s.intent).includes(about)))
  if (target === undefined) return null
  const [name, other] = [nameOf(m, target), nameOf(m, about)]
  const why = knows ? `ตรวจแล้ว ${other} เป็นหมาป่า แต่ยังไม่บอก ถาม ${name} ก่อนว่าคิดยังไง ถ้ารีบปกป้องก็ได้อีกตัว`
    : isWolf(role) ? `ถาม ${name} เรื่อง ${other} ให้คนอื่นเริ่มพูดถึง ${other} เอง เราไม่ต้องออกหน้า`
    : `สงสัย ${other} อยู่ ถาม ${name} ดูก่อน ถ้ารีบปกป้องก็น่าคิดว่าเป็นพวกเดียวกัน`
  return [{ type: 'question', target, reason: { kind: 'sounding', day, about } }, remembering(m, target, why), { move: 'set', with: target }]
}

/** The one they found may be the cub, who would drag them down. Then the village needs somebody innocent to go by. */
const fearsTheCub = (m: Mind) =>
  m.view.mode === 'hard' && isSharp(m) && m.facts.dragged.size === 0 && m.view.day < 3 && accusedToday(m).length < 2 && !(m.view.seerResults ?? []).some((r) => !r.isWolf && isAlive(m, r.target))
/** How often a sharp seer asks around before saying whom they found. */
const SOUNDS_OUT = 0.9
/** How often they then tell although the one they found may drag them down. */
const DARES = 0.6
/** The answer is in, whatever it was. Now everybody hears what the seer knew all along. */
function closeSounding(m: Mind): Line | null {
  if (m.view.role !== 'seer' || m.view.mode !== 'hard') return null
  const { day } = m.view
  const asked = soundingsIn(m.facts.said).find((q) => q.day === day && q.by === m.me)
  const found = asked && m.view.seerResults?.find((r) => r.isWolf && r.target === asked.about && isAlive(m, r.target))
  if (!asked || !found || myClaims(m).some((c) => c.target === found.target)) return null
  const hasMoved = m.facts.said.length - asked.at > 4
  if (asked.answer === null && !hasMoved) return null
  // On its own the find is still not worth being dragged down by a cub for.
  if (asked.answer !== 'for' && fearsTheCub(m) && createRng(String(m.p.quirk), `dares:${day}`)() >= DARES) return null
  const [wolf, name] = [nameOf(m, found.target), nameOf(m, asked.whom)]
  const why = asked.answer === 'for' ? `${name} รีบปกป้อง ${wolf} ที่เราตรวจเจอว่าเป็นหมาป่า ได้ทีเดียวสองคน เฉลยเลย` : `${name} ไม่ได้ปกป้อง ${wolf} พอแล้ว บอกผลตรวจให้ทุกคนรู้`
  return [{ type: 'claim_result', night: found.day, target: found.target, isWolf: true }, why, { move: 'spring', with: asked.whom }]
}

/** Whoever says they were the bodyguard last night, when I know better. */
const thiefOf = (m: Mind): PlayerId | null => {
  const { role, day, bodyguard } = m.view
  if (role !== 'bodyguard' || bodyguard?.save?.day !== day) return null
  return m.facts.said.findLast((s) => s.day === day && s.speaker !== m.me && s.intent.type === 'claim_guard' && s.intent.night === day && isAlive(m, s.speaker))?.speaker ?? null
}
/** How often the real one plays along, and how often somebody else is simply curious. If only the real one asked, asking would give them away. */
const PLAYS_ALONG = 0.85
const CURIOUS = 0.12
/** Somebody takes credit for a save. The real bodyguard admires it, and waits to see who else does. */
function admireSave(m: Mind): Line | null {
  const { day, mode, role } = m.view
  if (mode !== 'hard' || !isSharp(m) || isWolf(role) || role === 'jester') return null
  const thief = thiefOf(m)
  // The real one takes the chance whenever it comes. Others leave the table to whoever is at it already.
  if (baitsIn(m.facts.said).some((b) => b.day === day) || (thief === null && (lureOn(m.facts, day) !== null || triedOn(m.facts.said, day)))) return null
  const told = m.facts.said.findLast((s) => s.day === day && s.speaker !== m.me && s.intent.type === 'claim_guard' && s.intent.night === day && isAlive(m, s.speaker))
  if (told?.intent.type !== 'claim_guard' || told.intent.target === m.me || stoodAgainst(m, told.speaker) || hasClaimed(m)) return null
  if (!chance(m, thief !== null ? PLAYS_ALONG : CURIOUS)) return null
  const [name, whom] = [nameOf(m, told.speaker), nameOf(m, told.intent.target)]
  const why = thief !== null ? `${name} ขโมยผลงานเราไปหน้าตาเฉย ทำเป็นชมก่อน ดูว่าใครจะรีบเข้าข้าง แล้วค่อยเปิดตัว` : `อยากรู้ว่า ${name} คิดยังไงถึงเลือกกัน ${whom} คนกันจริงน่าจะตอบได้`
  return [{ type: 'question', target: told.speaker, reason: { kind: 'how_saved', day, whom: told.intent.target } }, why, { move: 'set', with: told.speaker }]
}
/** Everyone has shown where they stand. */
function unmaskThief(m: Mind): Line | null {
  const thief = thiefOf(m)
  const bait = baitsIn(m.facts.said).find((b) => b.day === m.view.day && b.by === m.me)
  if (thief === null || bait === undefined || hasClaimed(m)) return null
  const fans = [...new Set(m.facts.said.slice(bait.at).flatMap((s) => (s.speaker !== m.me && s.speaker !== thief && speaksFor(s.intent, thief) ? [s.speaker] : [])))]
  if (fans.length < 2 && tallyOf(m).size === 0 && m.facts.said.length - bait.at < 6) return null
  const save = m.view.bodyguard!.save!
  const name = nameOf(m, thief)
  const why = fans.length > 0 ? `${name} โกหก แล้ว ${fans.map((id) => nameOf(m, id)).join(' กับ ')} ก็รีบเข้าข้าง จำไว้แล้ว ถึงเวลาบอกว่าคนที่กันคือเรา` : `${name} ได้ใจไปนานพอแล้ว ถึงเวลาบอกว่าคนที่กันจริงๆ คือเรา`
  return [{ type: 'claim_guard', night: save.day, target: save.target, exposes: thief }, why, { move: 'spring', with: thief }]
}

/** What makes someone agree to words they never said. */
const AGREES = { wolf: 0.26, slow: 0.5, stress: 0.3, villager: 0.05, dull: 0.7 }
/** How often the sharp ask back when that was supposed to be, and how often someone will not choose. */
const ASKS_WHEN = 0.55
const WILL_NOT = 0.12
/** A cunning wolf may name the other one. It costs little, and looks good for days. */
const NAMES_OWN = 0.35

/** Answers somebody who has just tried me out. */
function answerTrick(m: Mind, asked: Said): Line | null {
  const { speaker: by, intent, day } = asked
  if (intent.type !== 'question' || day !== m.view.day || doneToday(m, (i) => (i.type === 'deny' && i.accuser === by) || (i.type === 'question' && i.target === by && i.reason.kind === 'made_up') || (i.type === 'accuse' && i.answers === by)) > 0) return null
  const [name, wolf] = [nameOf(m, by), isWolf(m.view.role)]
  if (intent.reason.kind === 'misquote') {
    const { about } = intent.reason
    const other = nameOf(m, about)
    const lapse = Math.max(0, SHARP - m.p.wit)
    const nerves = m.view.pack?.includes(by) ? 0 : wolf ? (m.p.wit >= CUNNING ? 0 : AGREES.wolf + lapse * AGREES.slow + m.stress * AGREES.stress) : AGREES.villager + lapse * AGREES.dull
    if (chance(m, nerves)) return [{ type: 'deny', accuser: by, stung: true }, wolf ? `เราพูดเรื่อง ${other} ไปตอนไหน จำไม่ได้แล้วว่าโกหกอะไรไว้บ้าง รับๆ ไปก่อน` : `จำไม่ได้ว่าพูดเรื่อง ${other} ไว้ไหม แต่ ${name} ว่างั้นก็คงใช่`, { move: 'bite', with: by }]
    if (isSharp(m) && !m.view.pack?.includes(by) && chance(m, ASKS_WHEN)) return [{ type: 'question', target: by, reason: { kind: 'made_up', day, whom: m.me, about } }, `ไม่เคยเข้าข้าง ${other} สักคำ ${name} จงใจพูดผิดให้เราเผลอรับ ถามกลับให้ทุกคนไปเลื่อนอ่านเอง`, { move: 'smell', with: by }]
    return [{ type: 'deny', accuser: by }, `ไม่เคยพูดแบบนั้นเรื่อง ${other} ต้องแย้งไว้ก่อน`]
  }
  if (intent.reason.kind === 'how_saved') return [{ type: 'deny', accuser: by }, wolf ? `${name} ถามว่าทำไมเลือกกันคนนี้ ต้องแต่งเหตุผลให้เนียน` : `${name} อยากรู้ว่าทำไมเลือกกันคนนี้ ตอบไปตามจริง`]
  if (intent.reason.kind === 'sounding') return giveOpinion(m, by, intent.reason.about)
  if (intent.reason.kind !== 'choose') return null
  const { one, other } = intent.reason
  const free = [one, other].filter((id) => id !== m.friend && !hasBacked(m, id) && !hasCleared(m, id))
  const ours = [one, other].filter((id) => m.view.pack?.includes(id))
  if (free.length === 0 || chance(m, WILL_NOT)) return [{ type: 'deny', accuser: by }, `${name} จะเอาคำตอบเราไปใช้ทีหลังแน่ ไม่เลือกให้หรอก`, isSharp(m) ? { move: 'smell', with: by } : undefined]
  const isCold = ours.length > 0 && m.p.wit >= CUNNING && !isNearlyWon(m) && chance(m, NAMES_OWN)
  const choices = isCold ? ours : free.filter((id) => !ours.includes(id))
  if (choices.length === 0) return [{ type: 'deny', accuser: by }, `ตัวเลือกมีแต่คนที่เราไม่อยากชี้ เลี่ยงไปก่อน`]
  const pick = ranked(m.score, choices)[0]!
  const over = pick === one ? other : one
  const why = isCold ? `${nameOf(m, pick)} พวกเราเอง แต่ตอบชื่อนี้ไว้ ถ้าวันหลัง ${nameOf(m, pick)} โดนจับได้ เราจะดูสะอาดไปเลย`
    : ours.length > 0 ? `${nameOf(m, over)} พวกเรา ต้องตอบ ${nameOf(m, pick)} อยู่แล้ว หวังว่าจะไม่มีใครจำคำตอบนี้ได้`
    : `ถ้าต้องเลือกจริงๆ ${nameOf(m, pick)} น่าสงสัยกว่า ${nameOf(m, over)}`
  return [{ type: 'accuse', target: pick, reason: { kind: 'chose', day, by, over }, answers: by }, why]
}

/** How often a choice is brought up again once it has turned out to matter: by whoever offered it, and by others who are sharp. */
const RECALLS = { mine: 0.9, theirs: 0.2 }
/** One of the two was a wolf, and they had named the other one. That is what the question was for. */
function recallChoice(m: Mind): Line | null {
  if (!isSharp(m) || m.facts.said.some((s) => 'reason' in s.intent && s.intent.reason.kind === 'spared_wolf')) return null
  const telling = choicesIn(m.facts.said).filter((c) => c.pick !== null && !m.facts.caught.has(c.pick) && c.names.some((id) => m.facts.caught.has(id)) && m.prey.includes(c.whom) && mayTry(m, c.whom))
  const choice = telling.find((c) => c.by === m.me) ?? telling[0]
  if (choice === undefined || !chance(m, choice.by === m.me ? RECALLS.mine : RECALLS.theirs)) return null
  const wolf = choice.names.find((id) => id !== choice.pick)!
  const [name, spared, chosen] = [nameOf(m, choice.whom), nameOf(m, wolf), nameOf(m, choice.pick!)]
  const why = isWolf(m.view.role) ? `${name} เคยตอบ ${chosen} แทน ${spared} พอดี ขุดขึ้นมา คนจะได้หันไปทาง ${name}` : `ให้เลือกระหว่าง ${spared} กับ ${chosen} ไว้ก็เพื่อวันนี้ ${spared} เป็นหมาป่า แล้ว ${name} เลี่ยงชื่อนั้น`
  return [{ type: chance(m, 0.5) ? 'question' : 'accuse', target: choice.whom, reason: { kind: 'spared_wolf', day: choice.day, wolf, chosen: choice.pick! } }, remembering(m, choice.whom, why), { move: 'spring', with: choice.whom }]
}

/** How often a wolf stands up for the other one when asked about them. The cunning know better, and give them up. */
const COVERS = { dull: 0.65, sharp: 0.4 }
const GIVES_UP = 0.75
/** Says what they make of somebody, because `by` wants to know. */
function giveOpinion(m: Mind, by: PlayerId, about: PlayerId): Line {
  const [name, other] = [nameOf(m, by), nameOf(m, about)]
  const nothing = (why: string, isSeen = false): Line => [{ type: 'deny', accuser: by }, why, isSeen ? { move: 'smell', with: by } : undefined]
  const stand = (why: string, ploy?: Ploy): Line | null => {
    const word = vouch(m, about, why)
    return word?.[0].type === 'defend' ? [{ ...word[0], answers: by }, why, ploy] : null
  }
  const against = (why: string, ploy?: Ploy): Line => [{ type: 'accuse', target: about, reason: reasonFor(m, about), answers: by }, why, ploy]
  if (m.view.pack?.includes(about)) {
    if (m.p.wit >= CUNNING && !isNearlyWon(m) && !hasBacked(m, about)) return chance(m, GIVES_UP) ? against(`${name} ถามเรื่อง ${other} ลอยๆ แบบนี้ต้องรู้อะไรมา ปกป้องเมื่อไหร่ก็โดนไปด้วย ทิ้ง ${other} ไปเลยดีกว่า`, { move: 'smell', with: by }) : nothing(`${name} ลองหยั่งเสียงเรื่อง ${other} ไม่ปกป้อง ไม่ซ้ำ ตอบกลางๆ`, true)
    if (chance(m, isSharp(m) ? COVERS.sharp : COVERS.dull)) return stand(`${name} ถามถึง ${other} พวกเรา ต้องรีบช่วยพูดให้ก่อนคนจะสงสัย`, { move: 'bite', with: by }) ?? nothing(`${name} ถามถึง ${other} พวกเรา เลี่ยงไปก่อน`)
    return nothing(`${name} ถามถึง ${other} พวกเรา ตอบมากไปจะมีพิรุธ เลี่ยงไว้ก่อน`)
  }
  if (about === m.friend) return stand(`${other} เป็นเพื่อนเรา ${name} ถามมาก็ต้องพูดให้`) ?? nothing(`${other} เป็นเพื่อนเรา ไม่อยากพูดอะไรมาก`)
  if (m.score[about]! > LOOKS_BAD && !hasBacked(m, about) && !hasCleared(m, about)) return against(`${name} ถามถึง ${other} พอดี กำลังสงสัยอยู่เหมือนกัน`)
  if (m.score[about]! < 0.3 && chance(m, 0.4)) return stand(`${name} ถามถึง ${other} เท่าที่ดูก็ยังไม่มีอะไร`) ?? nothing(`ยังไม่มีความเห็นเรื่อง ${other}`)
  return nothing(`ยังไม่มีความเห็นเรื่อง ${other} รอดูไปก่อน`)
}

/** Somebody agreed to words I had made up: now everybody hears that nobody ever said them. */
function closeQuote(m: Mind): Line | null {
  const { day, role } = m.view
  const quote = misquotesIn(m.facts.said).find((q) => q.day === day && q.by === m.me && q.answer === 'along')
  if (quote === undefined || !m.prey.includes(quote.whom) || !mayTry(m, quote.whom) || doneToday(m, (i) => 'reason' in i && i.reason.kind === 'went_along') > 0 || !chance(m, 0.95)) return null
  const [name, about] = [nameOf(m, quote.whom), nameOf(m, quote.about)]
  const why = isWolf(role) ? `${name} รับคำที่เราแต่งขึ้นเองเฉยเลย บอกให้ทุกคนรู้ ทีนี้ใครจะเชื่อ ${name} อีก` : `${name} ไม่เคยเข้าข้าง ${about} แต่กลับรับว่าเคย คนพูดจริงไม่ต้องจำว่าตัวเองพูดอะไรไว้`
  return [{ type: 'accuse', target: quote.whom, reason: { kind: 'went_along', day, by: m.me, about: quote.about } }, remembering(m, quote.whom, why), { move: 'spring', with: quote.whom }]
}

/** The trap has caught someone: now everybody hears what it was. */
function closeTrap(m: Mind): Line | null {
  const { day } = m.view
  const mask = unmask(m) ?? callOutPusher(m) ?? closeQuote(m) ?? closeSounding(m) ?? unmaskThief(m)
  if (mask) return mask
  const lure = lureOn(m.facts, day)
  if (lure?.by !== m.me || sprungOn(m.facts, day) !== null) return null
  // Nobody would listen while a wolf has just been named.
  const [hot] = topicsOf(m.facts, day)
  if (hot?.kind === 'wolf_claim' && hot.heat >= URGENT) return null
  const caught = openBites(m.facts, day).map((b) => b.by).filter((id) => m.prey.includes(id) && id !== m.friend && !hasBacked(m, id) && !hasCleared(m, id) && m.score[id]! > -50)
  if (caught.length === 0 || !chance(m, 0.92)) return null
  const target = rivalAmong(m, caught) ?? best(m, caught, (id) => m.score[id]!)
  const pusher = bitesOn(m.facts, day).find((b) => b.by === target)!.pushedBy
  const slip = pusher !== null ? `ถึง ${nameOf(m, pusher)} จะเป็นคนทัก แต่คนไม่มีอะไรไม่น่าลนขนาดนี้` : lure.about === null ? 'ทั้งที่เรายังไม่ได้พูดชื่อใครเลย' : `รีบลง ${nameOf(m, lure.about)} ทั้งที่เราไม่ได้บอกเหตุผลสักข้อ`
  const why = isWolf(m.view.role) ? `${nameOf(m, target)} งับเหยื่อ สวยเลย ชี้ให้ทั้งวงเห็น จะได้ไม่มีใครมองเรา` : `${nameOf(m, target)} งับเหยื่อ ${slip} เฉลยให้ทุกคนเห็น`
  return [{ type: 'spring', target, about: lure.about }, remembering(m, target, why), { move: 'spring', with: target }]
}

/*
 * Plans that are laid on one day and collected on the next. What is still running is read back every time from
 * what was said, from who died, and for a wolf from whom the pack went for.
 */

/** How often a sharp wolf brings up a death the pack arranged, before anyone has and after. The cunning leave the first word to others, for whoever is first looks eager, until they have spoken this often without anyone thinking of it. */
const COLLECTS = { first: 0.95, after: 0.35, patience: 1, vote: 0.25 }
/** The same reason as anybody would give, with the plan behind it. */
function collectBlame(m: Mind): Line | null {
  const frame = isSharp(m) ? frameLaid(m.facts, m.view) : null
  if (frame === null || frame.onto === m.friend || hasBacked(m, frame.onto) || sawWolf(m, frame.onto) || doneToday(m, (i) => 'reason' in i && isBlameFor(i.reason, frame.victim)) > 0) return null
  const push = pushOn(m.facts, m.view.day, frame.onto)
  // Everybody saw the votes, so there is less to be gained from bringing one up.
  if (frame.reason.kind === 'victim_voted' && !chance(m, COLLECTS.vote)) return null
  const isCunning = m.p.wit >= CUNNING
  const hasWaited = doneToday(m, (i) => i.type !== 'vote') >= COLLECTS.patience
  if (push === null ? (isCunning && !hasWaited) || !chance(m, COLLECTS.first) : push.by === partnerOf(m) || !chance(m, COLLECTS.after)) return null
  const [victim, onto] = [nameOf(m, frame.victim), nameOf(m, frame.onto)]
  const why =
    push !== null ? (isCunning ? `รออยู่ว่าใครจะพูดเรื่อง ${victim} ก่อน ${nameOf(m, push.by)} พูดให้แล้ว ทีนี้แค่เติมอีกแรง ไม่มีใครว่าเรารีบ` : `${nameOf(m, push.by)} เปิดเรื่อง ${victim} ให้แล้ว เข้าทางเราเลย ช่วยดันให้ถึง ${onto}`)
    : isCunning ? `รอมาตั้งนาน ไม่มีใครนึกถึงเรื่อง ${victim} กับ ${onto} เลย แกล้งถามขึ้นมาเฉยๆ เดี๋ยวคนอื่นก็ไปต่อเอง`
    : frame.reason.kind === 'left_word' ? `${victim} สั่งไว้เองว่าให้ดู ${onto} เราเก็บ ${victim} ให้แล้ว เหลือแค่เตือนให้ทุกคนจำได้`
    : `เก็บ ${victim} ไปเมื่อคืนก็เพื่อแบบนี้ หยิบเรื่องที่เขาจี้ ${onto} ขึ้นมา ให้ทั้งวงหันไปทางนั้น`
  return [{ type: push === null && isCunning ? 'question' : 'accuse', target: frame.onto, reason: frame.reason }, why, { move: 'spring', with: frame.onto }]
}
/** Whether this is the pack's own work and nobody has mentioned it yet. A sharp wolf does so on purpose or not at all. */
const isOwnWork = (m: Mind, reason: Reason): boolean => {
  if (reason.kind !== 'victim_suspected' && reason.kind !== 'victim_voted' && reason.kind !== 'left_word') return false
  const frame = isSharp(m) ? frameLaid(m.facts, m.view) : null
  return frame !== null && isBlameFor(reason, frame.victim) && pushOn(m.facts, m.view.day, frame.onto) === null
}

/** How often someone sharp says that a death fits too well, and how many of them a day will bother. */
const SEES_THROUGH = { easy: 0, normal: 0.5, hard: 0.8 }
const SEEN_THROUGH = 2
/** Who would kill somebody to have everyone look their way? The sharp speak up for the one who gets the blame, or wonder who was so quick to hand it out. */
function doubtBlame(m: Mind): Line | null {
  const push = pushOn(m.facts, m.view.day)
  if (push === null || !isSharp(m) || isWolf(m.view.role) || m.view.mode === 'easy' || push.by === m.me || push.onto === m.me || !isAlive(m, push.onto)) return null
  const doubters = doubtersOfPush(m.facts, m.view.day)
  if (doubters.length >= SEEN_THROUGH || doubters.includes(m.me) || m.facts.said.length - push.at > STILL_FRESH) return null
  // An inspection outweighs any reckoning, and so does a role that only I can hold.
  if (stoodAgainst(m, push.onto) || liesToMe(m, push.onto) || m.score[push.onto]! > 50 || m.facts.claims.some((c) => c.target === push.onto && c.isWolf && mayBeSeer(m.facts, c.speaker))) return null
  if (!chance(m, SEES_THROUGH[m.view.mode])) return null
  const [victim, onto, by] = [nameOf(m, push.victim), nameOf(m, push.onto), nameOf(m, push.by)]
  const mayTurn = isTooHandy(m.facts, push, m.view.day) && push.by !== m.friend && isAlive(m, push.by) && !hasBacked(m, push.by) && !hasCleared(m, push.by) && m.score[push.by]! > -50
  if (mayTurn && m.score[push.by]! > m.score[push.onto]!) {
    const reason: Reason = { kind: 'quick_to_blame', day: m.view.day, victim: push.victim, against: push.onto }
    return [{ type: chance(m, 0.5) ? 'question' : 'accuse', target: push.by, reason }, `${victim} ตายแล้วทุกคนต้องมอง ${onto} คนฆ่าก็อยากได้แบบนั้น แล้ว ${by} ก็รีบพูดขึ้นมาคนแรกพอดี`, { move: 'smell', with: push.onto }]
  }
  return [{ type: 'defend', target: push.onto, reason: push.reason }, `ถ้า ${onto} เป็นหมาป่า จะฆ่า ${victim} ให้คนมองตัวเองทำไม มีคนจัดฉากให้เรามอง ${onto} มากกว่า`, { move: 'smell', with: push.onto }]
}

/** How much suspicion a villager needs before they stake their life on it, and how far from the one they suspect the most it may be. */
const STAKE = { least: 2.2, within: 1 }
/** How often a sharp player leaves a word behind when the day is nearly over and there is a name for it. */
const LEAVES_WORD = { village: 0.8, bold: 0.2, wolf: 0.04, deceit: 0.05 }
/**
 * "If I die tonight, look at them." From a villager it is a bet: a wolf who has been named that way cannot come for
 * them without pointing at itself. From a wolf it costs nothing, since it knows that it will wake up tomorrow.
 */
function leaveWord(m: Mind): Line | null {
  const { day, role, mode, phase } = m.view
  if (mode === 'easy' || day === 0 || phase !== 'vote' || !isSharp(m) || role === 'jester' || m.facts.alive.length < 5) return null
  // One trap a day, and nobody makes a habit of this. The second to say it would only sound like the first.
  if (lureOn(m.facts, day) !== null || m.facts.said.some((s) => s.intent.type === 'bequeath')) return null
  const tally = tallyOf(m)
  const lead = Math.max(0, ...tally.values())
  // Neither someone who is about to be voted out nor a name that is will matter tomorrow. A single vote can go unanswered, but nothing else can.
  if (cornered(m) || unanswered(m.facts, m.me, day).some((s) => s.intent.type !== 'vote')) return null
  const names = m.prey.filter((id) => id !== m.friend && !hasBacked(m, id) && !hasCleared(m, id) && !sawWolf(m, id) && !m.facts.jesterClaimers.has(id) && (tally.get(id) ?? 0) < Math.max(2, lead) && m.score[id]! > -50)
  const worst = Math.max(...m.prey.map((id) => m.score[id]!))
  const target = isWolf(role) ? scapegoat(m, names) : ranked(m.score, names).find((id) => m.score[id]! > Math.max(STAKE.least, worst - STAKE.within))
  if (target === undefined || !chance(m, isWolf(role) ? LEAVES_WORD.wolf + m.p.deceit * LEAVES_WORD.deceit : LEAVES_WORD.village + m.p.boldness * LEAVES_WORD.bold)) return null
  const name = nameOf(m, target)
  const why =
    isWolf(role) ? `คืนนี้เราไม่ตายอยู่แล้ว พูดแบบนี้ให้ดูเหมือนคนที่หมาป่าอยากเก็บ แถมได้ฝังชื่อ ${name} ไว้ในหัวทุกคน`
    : m.score[target]! > 50 ? `ตรวจแล้ว ${name} เป็นหมาป่า ถ้าเราตายคืนนี้อย่างน้อยทุกคนก็รู้ว่าต้องไปหาใคร`
    : m.p.wit >= CUNNING ? `ถ้า ${name} เป็นหมาป่า มันต้องเว้นเรา ถ้าไม่ใช่ หมาป่าตัวจริงคงฆ่าเราแล้วโยนให้ ${name} เช้าพรุ่งนี้ก็รู้`
    : `ถ้า ${name} เป็นหมาป่า คืนนี้ไม่กล้าแตะเราแน่ เพราะแตะก็เท่ากับชี้ตัวเอง`
  return [{ type: 'bequeath', target }, why, { move: 'set', with: target }]
}

/** Whoever left the word died for it, or so it looks. The slow go straight for the name, and the sharp ask who else heard it. */
function onLeftWord(m: Mind, { subject, by }: Topic): Line | null {
  const [name, dead] = [nameOf(m, subject), nameOf(m, by)]
  const reason: Reason = { kind: 'left_word', day: m.view.day - 1, by }
  // The pack has a plan of its own for this, or a name of its own to keep out of it.
  if (isWolf(m.view.role) && (isSharp(m) || m.view.pack?.includes(subject))) return null
  if (m.score[subject]! < -50 || subject === m.friend || hasBacked(m, subject) || doneToday(m, (i) => 'reason' in i && i.reason.kind === 'left_word') > 0) return null
  if (isSharp(m) && ranked(m.score, m.others)[0] !== subject) return [{ type: 'question', target: subject, reason }, `${dead} พูดดังขนาดนั้น หมาป่าทุกตัวก็ได้ยิน อาจไม่ใช่ ${name} ก็ได้ ขอฟังก่อน`]
  return [{ type: chance(m, 0.3) ? 'question' : 'accuse', target: subject, reason }, isWolf(m.view.role) ? `${dead} ฝากชื่อ ${name} ไว้พอดี ไม่ใช่พวกเรา ตามน้ำไปเลย` : `${dead} บอกไว้แล้วว่าถ้าตายให้ดู ${name} แล้วก็ตายจริง ต้องเชื่อ ${dead} ก่อน`]
}

/** How often someone who left a word and lived comes back to it, and how often somebody sharp wonders why they are still here. */
const COMES_BACK = { easy: 0.45, normal: 0.45, hard: 0.8 }
const WONDERS_AT_WORD = { easy: { wolf: 0.3, exposed: 0.5, village: 0.1 }, normal: { wolf: 0.3, exposed: 0.5, village: 0.1 }, hard: { wolf: 0.55, exposed: 0.8, village: 0.25 } }
/** The one who left the word is still alive, and somebody else is dead. Either the wolves were afraid of where it would point, or there never was any danger. */
function afterTheWord(m: Mind): Line | null {
  const word = wordSince(m.facts, m.view.day)
  if (word === null || word.died || !m.facts.victims.some((v) => v.day === m.view.day)) return null
  const [by, about] = [nameOf(m, word.by), nameOf(m, word.about)]
  if (word.by === m.me) {
    if (doneToday(m, (i) => 'reason' in i && i.reason.kind === 'left_word') > 0 || hasBacked(m, word.about) || !chance(m, COMES_BACK[m.view.mode])) return null
    const why = isWolf(m.view.role) ? `แน่อยู่แล้วว่าไม่ตาย เอามาทวงต่อ ให้ดูเหมือน ${about} ไม่กล้าแตะเรา` : `เมื่อคืนหมาป่าเลี่ยงเราไปเก็บคนอื่น ถ้า ${about} ไม่ใช่พวกมัน มันคงฆ่าเราแล้วโยนให้ ${about} ไปแล้ว`
    return [{ type: 'accuse', target: word.about, reason: { kind: 'left_word', day: word.day, by: m.me } }, why, { move: 'spring', with: word.about }]
  }
  if (!isSharp(m) || m.view.role === 'jester' || m.view.pack?.includes(word.by) || word.by === m.friend || m.score[word.by]! < -50) return null
  if (hasBacked(m, word.by) || stoodAgainst(m, word.by) || m.facts.said.some((s) => s.day === m.view.day && 'reason' in s.intent && s.intent.reason.kind === 'outlived_word')) return null
  const isOurs = m.view.pack?.includes(word.about) || (isWolf(m.view.role) && word.about === m.me)
  const often = WONDERS_AT_WORD[m.view.mode]
  if (!chance(m, isOurs ? often.exposed : isWolf(m.view.role) ? often.wolf : often.village)) return null
  const why =
    isOurs ? `ถ้าเก็บ ${by} คนก็หันมาหา ${word.about === m.me ? 'เรา' : about} เว้นไว้แล้วถามกลับดีกว่า ว่าทำไมหมาป่าไม่แตะ`
    : isWolf(m.view.role) ? `เราเว้น ${by} ไว้เอง แต่คนอื่นไม่รู้ ถามให้วงสงสัยว่าทำไมหมาป่าไม่แตะ`
    : `${by} พูดเหมือนจะตาย แต่หมาป่าเว้นไว้ ถ้า ${by} เป็นหมาป่าเอง จะพูดแบบนั้นก็สบายมาก`
  return [{ type: chance(m, 0.65) ? 'question' : 'accuse', target: word.by, reason: { kind: 'outlived_word', day: word.day, about: word.about } }, why, { move: 'smell', with: word.by }]
}

/** What last night has made of the day before. */
const overnight = (m: Mind): Line | null => collectBlame(m) ?? doubtBlame(m) ?? afterTheWord(m)

/** The talk moves on after this many lines, and nobody comes back to a hint. */
const STINGS = 7
/** What makes people jump when someone claims to know: having something to hide, nerves, and seeing ghosts. */
const NERVES = { wolf: 0.24, slow: 0.45, stress: 0.55, villager: 0.09, paranoia: 0.2, tense: 0.25 }
/** A sharp jester sees what a guilty face is worth. */
const PLAYS_GUILTY = 0.2
/** How often the sharp answer a trap they see. In a hard game few of them let it lie. */
const ANSWERS_BAIT = {
  usual: { withheld: { wolf: 0.45, village: 0.25 }, floated: { wolf: 0.45, village: 0.3 } },
  hard: { withheld: { wolf: 0.95, village: 0.35 }, floated: { wolf: 0.85, village: 0.75 } },
} as const
/** Whether today is a day on which this one cannot sit still. It is settled once, so that another turn is not another chance. */
const isRattled = (m: Mind, nerves: number) => createRng(String(m.p.quirk), `rattled:${m.me}:${m.view.day}`)() < nerves
/** Someone says they know who it is. The slow may give themselves away, and the sharp hear a trap. */
function onWithheld(m: Mind, { subject, since }: Topic): Line | null {
  const { role, day } = m.view
  if (m.facts.said.length - since > STINGS || m.view.pack?.includes(subject) || keepsName(m.facts, subject) === null) return null
  const name = nameOf(m, subject)
  const dare: SpeechIntent = { type: 'question', target: subject, reason: { kind: 'withheld', day } }
  // There is nothing unprompted about an answer to somebody else.
  const isUntouched = !m.facts.said.some((s) => s.day === day && s.intent.type !== 'vote' && attackedBy(s.intent) === m.me)
  const jump = (why: string): Line =>
    isUntouched && chance(m, 0.7)
      ? [{ type: 'deny', accuser: null }, `${why} ต้องรีบบอกว่าไม่ใช่`, { move: 'bite', with: subject }]
      : [{ type: 'accuse', target: subject, reason: { kind: 'withheld', day } }, `${why} อย่าให้ใครเชื่อ ${name}`, { move: 'bite', with: subject }]
  // Seeing the trap is one thing. Only the coolest heads can be sure of their face as well.
  if (isRattled(m, nervesOver(m))) return jump(isWolf(role) ? `${name} รู้ได้ไง หรือหมายถึงเรา` : `${name} มองมาทางเราหรือเปล่า กลัวโดนเข้าใจผิด`)
  if (isSharp(m)) {
    if (role === 'jester') return isRattled(m, PLAYS_GUILTY) ? jump(`${name} กำลังรอคนร้อนตัว จัดให้เลย ยิ่งดูมีพิรุธยิ่งดี`) : null
    if (expectsTrap(m, subject)) return chance(m, isWolf(role) ? WARY.wolf : WARY.village) ? [dare, remembering(m, subject, 'วันนี้มาบอกว่ารู้แล้ว ต้องเป็นหลุมแน่ๆ ถามหาชื่อกลับไปก่อน'), { move: 'smell', with: subject }] : null
    const push = pushSomebody(m)
    if (push) return push
    if (!chance(m, ANSWERS_BAIT[m.view.mode === 'hard' ? 'hard' : 'usual'].withheld[isWolf(role) ? 'wolf' : 'village'])) return null
    const why = isWolf(role)
      ? `${name} ไม่ได้รู้จริงหรอก รอดูว่าใครจะสะดุ้ง ถ้าเราแก้ตัวก็เสร็จมัน ถามหาชื่อกลับไป ให้มันเป็นฝ่ายลำบากแทน`
      : `${name} พูดลอยๆ แบบนี้เหมือนล่อให้คนร้อนตัว อยากรู้ว่ามีชื่อจริงไหม`
    return [dare, why, { move: 'smell', with: subject }]
  }
  return chance(m, 0.1 + m.p.boldness * 0.2) ? [dare, `${name} รู้แล้วทำไมไม่บอก อยากได้ชื่อ`] : null
}

/** What makes people go along with a name nobody has argued for: being glad that it is somebody else, and following the herd. */
const GLAD = { wolf: 0.26, slow: 0.4, villager: 0.04, meek: 0.14 }
/** Someone has thrown out a name without a word of why. */
function onFloated(m: Mind, { subject, by, since }: Topic): Line | null {
  const { role } = m.view
  if (m.facts.said.length - since > STINGS || lureOn(m.facts, m.view.day)?.at !== since || m.view.pack?.includes(by) || hasBacked(m, subject) || stoodAgainst(m, subject) || m.score[subject]! < -50) return null
  const [name, setter] = [nameOf(m, subject), nameOf(m, by)]
  const isMate = m.view.pack?.includes(subject) ?? false
  if (isRattled(m, eagerFor(m, subject))) {
    return [{ type: 'accuse', target: subject, reason: { kind: 'gut' } }, isWolf(role) ? `${setter} ยกชื่อ ${name} มาให้เอง ไม่ใช่พวกเรา รีบเอาด้วยเลย` : `${setter} ว่ามาก็คงมีเหตุผล เอาตามนั้นแหละ`, { move: 'bite', with: by }]
  }
  if (isMate) return chance(m, 0.3) ? vouch(m, subject, `${setter} ยกชื่อ ${name} พวกเราขึ้นมา ต้องเบรกไว้ก่อน แต่อย่าให้ดูรีบ`) : null
  const wary = expectsTrap(m, by)
  const push = wary ? null : pushSomebody(m)
  if (push) return push
  if (!isSharp(m) || !chance(m, wary ? (isWolf(role) ? WARY.wolf : WARY.village) : ANSWERS_BAIT[m.view.mode === 'hard' ? 'hard' : 'usual'].floated[isWolf(role) ? 'wolf' : 'village'])) return null
  const word = vouch(m, subject, '')
  if (word === null) return null
  if (wary) return [word[0], remembering(m, by, `อยู่ดีๆ มาโยนชื่อ ${name} ต้องรอดูว่าใครตามแน่ๆ ค้านไว้ก่อน`), { move: 'smell', with: by }]
  return [word[0], isWolf(role) ? `${setter} ไม่ให้เหตุผลสักข้อ รอดูว่าใครตามแน่ๆ ออกมาค้านดีกว่า ไม่ตกหลุม แถมได้ใจ ${name} ด้วย` : `${setter} ไม่ให้เหตุผลสักข้อ แปลกๆ ไม่ตามน้ำ`, { move: 'smell', with: by }]
}

/** How likely someone is to give themself away when a name is held back. */
const nervesOver = (m: Mind) =>
  isWolf(m.view.role)
    ? m.p.wit >= CUNNING ? 0 : NERVES.wolf + (SHARP - m.p.wit) * NERVES.slow + m.stress * NERVES.stress
    : isSharp(m) ? 0 : NERVES.villager + m.p.paranoia * NERVES.paranoia + m.stress * NERVES.tense
/** How likely someone is to go along with a name that was thrown out. */
const eagerFor = (m: Mind, name: PlayerId) =>
  m.view.pack?.includes(name) || name === m.friend ? 0
    : isWolf(m.view.role) ? (m.p.wit >= CUNNING ? 0 : GLAD.wolf + (SHARP - m.p.wit) * GLAD.slow)
    : isSharp(m) ? 0 : GLAD.villager + (1 - m.p.boldness) * GLAD.meek

/** How often a sharp player turns an open trap on somebody else: a wolf to have them fall for it instead, far sooner when there is someone who looks shaky, and the others because they really wonder. */
const PUSHES = { usual: { shaky: 0.7, steady: 0.12, deceit: 0.2, village: 0.28 }, hard: { shaky: 0.8, steady: 0.3, deceit: 0.2, village: 0.4 } }
/** How much harder it is to sit still for someone who has been singled out. */
const SINGLED_OUT = 0.3
/** How bad someone has to look before an honest player asks whether they are the one. */
const LOOKS_BAD = 0.7

/** What anyone could tell of a player's nerves and care, from today's talk and what is held against them. */
function shakiness(m: Mind, id: PlayerId): number {
  const kinds = new Set(reasonsAgainst(m.facts, m.me, id).map((r) => r.kind))
  const count = (...signs: readonly Reason['kind'][]) => signs.filter((kind) => kinds.has(kind)).length
  return voicesAgainst(m.facts, id, m.view.day) + count('nervous', 'snapped', 'slipped', 'took_bait') + count('no_reason', 'followed', 'dodged', 'mismatch') * 0.6
}

/** Makes somebody else feel meant by a name held back, or asks them about one that was thrown out. Once a day is enough. */
function pushSomebody(m: Mind): Line | null {
  const { role, day } = m.view
  const lure = lureOn(m.facts, day)
  if (lure === null || !isSharp(m) || role === 'jester' || pushesIn(m.facts.said, day).length > 0 || bitesOn(m.facts, day).length > 0) return null
  const today = m.facts.said.filter((s) => s.day === day)
  const since = m.facts.said.slice(lure.at)
  // Only someone who has said nothing to it yet, and whom the one who said it has not brought up themself.
  const open = m.prey.filter(
    (id) =>
      id !== lure.by && id !== lure.about && id !== m.friend && id !== m.trusted && !hasBacked(m, id) && !hasCleared(m, id) && !since.some((s) => s.speaker === id) &&
      !today.some((s) => (s.speaker === lure.by && peopleIn(s.intent).includes(id)) || (lure.about !== null && s.speaker === id && peopleIn(s.intent).includes(lure.about))),
  )
  // A wolf takes whoever is nearest to losing their nerve. The others ask only someone they have their doubts about.
  const marks = isWolf(role) ? open : open.filter((id) => m.score[id]! > LOOKS_BAD && ranked(m.score, m.others).indexOf(id) < 3)
  if (marks.length === 0) return null
  const mark = best(m, marks, (id) => (isWolf(role) ? shakiness(m, id) + m.rng() * 0.5 : m.score[id]!))
  const often = PUSHES[m.view.mode === 'hard' ? 'hard' : 'usual']
  if (!chance(m, isWolf(role) ? (shakiness(m, mark) > 0 ? often.shaky : often.steady) + m.p.deceit * often.deceit : often.village)) return null
  const [name, setter] = [nameOf(m, mark), nameOf(m, lure.by)]
  const why =
    lure.about === null
      ? isWolf(role) ? `${setter} รอดูอยู่ว่าใครจะสะดุ้ง ไม่จำเป็นต้องเป็นเรานี่ ทำให้ ${name} รู้สึกว่าโดนหมายหัว เดี๋ยวก็หลุดแทนเรา` : `${setter} อาจหมายถึง ${name} ก็ได้ เราก็คาใจอยู่ ถามตรงๆ ดูว่าจะสะดุ้งไหม`
      : isWolf(role) ? `${setter} รอดูอยู่ว่าใครจะรีบเอา ${nameOf(m, lure.about)} ส่งให้ ${name} ตอบก่อน ถ้าตามน้ำก็โดนแทนเรา เรามือสะอาด` : `${name} น่าสงสัยอยู่ อยากรู้ว่าจะว่ายังไงกับชื่อ ${nameOf(m, lure.about)}`
  return [{ type: 'question', target: mark, reason: { kind: 'meant_you', day, by: lure.by, about: lure.about } }, why, isWolf(role) ? { move: 'smell', with: lure.by } : undefined]
}

/** Answers somebody who has just turned it on me: gives myself away as if I had jumped alone, turns it back, or keeps calm. */
function answerPush(m: Mind, asked: Said): Line | null {
  const { speaker: pusher, intent } = asked
  if (intent.type !== 'question' || intent.reason.kind !== 'meant_you') return null
  const { by: setter, about, day } = intent.reason
  const [name, other] = [nameOf(m, pusher), nameOf(m, setter)]
  const calm = (why: string, isSeen = false): Line => [{ type: 'deny', accuser: pusher }, why, isSeen ? { move: 'smell', with: setter } : undefined]
  const isAtOnce = asked === m.facts.said.at(-1)
  // Whoever knows that the other wolf is only fishing has nothing to be afraid of.
  const nerves = m.view.pack?.includes(setter) ? 0 : about === null ? nervesOver(m) : eagerFor(m, about)
  const isActing = m.view.role === 'jester' && isSharp(m) && isRattled(m, PLAYS_GUILTY + SINGLED_OUT)
  if ((isAtOnce && nerves > 0 && isRattled(m, nerves + SINGLED_OUT)) || (isAtOnce && isActing)) {
    const bite = { move: 'bite', with: setter } as const
    if (about !== null) return [{ type: 'accuse', target: about, reason: { kind: 'gut' }, answers: pusher }, isWolf(m.view.role) ? `${name} ถามมาพอดี ${nameOf(m, about)} ไม่ใช่พวกเรา เอาด้วยเลย` : `${name} ถามมาแล้ว ไม่รู้จะค้านทำไม เอา ${nameOf(m, about)} ก็ได้`, bite]
    const why = isActing ? `${name} ส่งมาให้ถึงที่ ทำเป็นลนให้ ${other} เห็นเลย ยิ่งน่าสงสัยยิ่งดี` : isWolf(m.view.role) ? `${name} ทักมาแบบนี้ แปลว่า ${other} รู้เรื่องเราจริงเหรอ ต้องรีบปฏิเสธ` : `อยู่ๆ ${name} ก็ว่า ${other} หมายถึงเรา ตกใจหมด ต้องรีบบอกว่าไม่ใช่`
    return [{ type: 'deny', accuser: pusher, stung: true }, why, bite]
  }
  if (!isSharp(m)) return about === null ? null : calm(`${other} ยังไม่บอกเหตุผลเลย จะให้เอาด้วยได้ไง`)
  if (!m.view.pack?.includes(pusher) && !isCalledOut(m, pusher) && chance(m, m.p.wit >= CUNNING ? 0.5 : 0.3)) {
    return [{ type: 'question', target: pusher, reason: { kind: 'dragged_in', day, whom: m.me, by: setter } }, `${other} ไม่ได้พูดถึงเราเลย ${name} ต่างหากที่ลากเราเข้าไป อยากให้เราหลุดแทนใคร`, { move: 'smell', with: pusher }]
  }
  return calm(`${name} จะให้เราเป็นคนหลุดในเกมของ ${other} ตอบนิ่งๆ พอ`, true)
}

/** Whether anybody has taken this player to task today for pushing somebody else in. */
const isCalledOut = (m: Mind, pusher: PlayerId) => m.facts.said.some((s) => s.day === m.view.day && calledOut(s.intent) === pusher)
/** After this many lines the push is old news. */
const PUSH_FRESH = 9
/** How often someone looks past the one who fell, at the one who pushed: whoever laid the trap, and anyone else who has been listening. */
const SEES_PUSH = {
  usual: { cunning: { setter: 0.75, other: 0.25 }, sharp: { setter: 0.15, other: 0.08 } },
  hard: { cunning: { setter: 0.85, other: 0.5 }, sharp: { setter: 0.35, other: 0.25 } },
}
/** Whoever jumped had been pushed. That says less about them than about the one who did it. */
function callOutPusher(m: Mind): Line | null {
  const { day, role } = m.view
  const lure = lureOn(m.facts, day)
  const push = pushesIn(m.facts.said, day).at(-1)
  if (lure === null || push === undefined || !isSharp(m) || push.by === m.me || push.whom === m.me || !m.prey.includes(push.by) || push.by === m.friend) return null
  if (sprungOn(m.facts, day) !== null || isCalledOut(m, push.by) || hasBacked(m, push.by) || hasCleared(m, push.by) || push.by === m.trusted || m.facts.said.length - push.at > PUSH_FRESH) return null
  if (topicsOf(m.facts, day).some((t) => t.kind === 'wolf_claim' && t.heat >= URGENT)) return null
  const isSetter = lure.by === m.me
  const hasFallen = bitesOn(m.facts, day).some((b) => b.by === push.whom && b.pushedBy === push.by)
  // The others let the one who was asked have their say first, and nobody leaves a question to themself unanswered for this.
  if (isSetter ? !hasFallen : askedOfMe(m) !== null || !m.facts.said.slice(push.at).some((s) => s.speaker === push.whom)) return null
  if (!chance(m, SEES_PUSH[m.view.mode === 'hard' ? 'hard' : 'usual'][m.p.wit >= CUNNING ? 'cunning' : 'sharp'][isSetter ? 'setter' : 'other'])) return null
  const [name, whom, setter] = [nameOf(m, push.by), nameOf(m, push.whom), nameOf(m, lure.by)]
  const why = isSetter
    ? isWolf(role) ? `${name} ดัน ${whom} ออกมารับแทน แปลว่าอ่านเราออก คนแบบนี้อันตรายกว่า ชี้ให้วงมอง ${name} ดีกว่า` : `${whom} หลุดก็เพราะโดน ${name} ดัน ปล่อย ${whom} ไปก่อน คนที่น่ามองคือ ${name} เราไม่ได้ถามสักคำ`
    : isWolf(role) ? `${name} ลาก ${whom} เข้ามาเอง หยิบมาพูดก่อน คนจะได้มอง ${name} แทนเรา` : `${setter} ไม่ได้ถาม ${name} สักคำ แต่ ${name} รีบโยนไปให้ ${whom} เหมือนหาคนมารับแทนตัวเอง`
  return [{ type: chance(m, isSetter ? 0.35 : 0.6) ? 'question' : 'accuse', target: push.by, reason: { kind: 'dragged_in', day, whom: push.whom, by: lure.by } }, why, { move: 'smell', with: push.by }]
}

/** Whom a cub would gladly take along: whoever says they can see, or guard. */
const worthDragging = (m: Mind): PlayerId[] =>
  m.prey.filter((id) => seerWorth(m.facts, id) > 0 || (m.facts.held.get(id)?.role === 'bodyguard' && !m.facts.discredited.has(id)))
/** The other wolf, while they are both in. */
const partnerOf = (m: Mind) => m.view.pack?.find((id) => isAlive(m, id))
/** Whether one more wrong vote wins the game for the pack. From then on nobody in it can afford to lose the other one. */
const isNearlyWon = (m: Mind) => partnerOf(m) !== undefined && m.facts.alive.length - 1 <= 2 * (1 + (m.view.pack ?? []).filter((id) => isAlive(m, id)).length)
/** Whether a seer everyone knows to be real has named the other wolf. Nothing can be done for it then. */
const isGivenAway = (m: Mind, id: PlayerId) => m.facts.standing.some((c) => c.speaker === m.facts.provenSeer && c.isWolf && c.target === id)
/** The last word on any line a wolf has in mind: with the game in reach, it is never the one to point at its partner. */
function faithful(m: Mind, line: Line): Line {
  const partner = partnerOf(m)
  const [intent] = line
  if (partner === undefined || !strikes(intent, partner) || (intent.type === 'question' && intent.reason.kind === 'gut') || !isNearlyWon(m) || isPastSaving(m, partner)) return line
  const waiting = unanswered(m.facts, m.me, m.view.day)
  const other = suspectAmong(m, m.prey.filter((id) => !hasBacked(m, id) && !m.facts.jesterClaimers.has(id)))
  if (waiting.length > 0 || other === undefined) return keepTo(m, `อีกโหวตเดียวก็ชนะ ไม่ใช่เวลามาชี้ ${nameOf(m, partner)}`)
  return accuse(m, other, `อีกโหวตเดียวก็ชนะ ต้องกันสายตาออกจาก ${nameOf(m, partner)} ไปลงที่ ${nameOf(m, other)}`)
}

/** A cub with a wolf behind it and someone to take along loses nothing by being voted out. */
const isBait = (m: Mind) => m.view.role === 'cub' && isSharp(m) && m.facts.dragged.size === 0 && partnerOf(m) !== undefined && worthDragging(m).length > 0

/** The cub steps in front of the wolf a seer has named. */
function drawFire(m: Mind): Line | null {
  const partner = partnerOf(m)
  if (partner === undefined || !isBait(m)) return null
  const seer = m.facts.standing.findLast((c) => c.isWolf && c.target === partner && m.prey.includes(c.speaker))?.speaker
  if (seer === undefined || stoodAgainst(m, seer)) return null
  const why = `${nameOf(m, seer)} จับ ${nameOf(m, partner)} ได้แล้ว เราเป็นลูกหมาป่า ออกหน้าแทน ถ้าโดนโหวตก็ลาก ${nameOf(m, seer)} ไปด้วย`
  return !hasClaimed(m) && !friendHolds(m, 'seer') && !hasBacked(m, seer) && !contradictsMe(m) && chance(m, 0.6) ? fakeResult(m, seer, true, why) : accuse(m, seer, why)
}

/** How often the second wolf plays along when the first has somebody by the throat. */
const GOOD_COP = { easy: 0.3, normal: 0.3, hard: 0.5 }
/** One presses, the other comes to the rescue. Whoever is rescued remembers it, and nobody looks for two wolves on opposite sides. */
function playGoodCop(m: Mind): Line | null {
  const quarrel = stageQuarrel(m)
  if (quarrel) return quarrel
  const partner = partnerOf(m)
  if (partner === undefined || !isSharp(m) || m.view.day === 0 || accusedToday(m).length > 0) return null
  const victim = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === partner && (s.intent.type === 'accuse' || s.intent.type === 'press'))?.intent
  if (victim === undefined || !('target' in victim) || !m.prey.includes(victim.target) || stoodAgainst(m, victim.target) || hasBacked(m, victim.target)) return null
  // It must not cost the pack the vote it needs.
  if (isNearlyWon(m) || m.facts.jesterClaimers.has(victim.target) || !chance(m, GOOD_COP[m.view.mode])) return null
  const [name, other] = [nameOf(m, victim.target), nameOf(m, partner)]
  return [{ type: 'defend', target: victim.target, reason: { kind: 'gut' } }, `${other} บี้ ${name} อยู่ เราเล่นเป็นคนดีเข้าช่วย ${name} จะได้ไว้ใจเรา แล้วไม่มีใครคิดว่าเรากับ ${other} พวกเดียวกัน`, { move: 'set', with: victim.target }]
}

/** How often a cunning wolf falls out with the other one in front of everybody, over somebody the other is after. */
const STAGED = 0.6
/** Two people who disagree all day and never have a word against each other look like what they are. One level deeper, they have a word. */
function stageQuarrel(m: Mind): Line | null {
  const partner = partnerOf(m)
  const { day } = m.view
  if (partner === undefined || m.p.wit < CUNNING || day === 0 || isNearlyWon(m) || accusedToday(m).length > 0 || stoodAgainst(m, partner) || letGo(m, partner)) return null
  const victims = m.prey.filter((id) => wentAfter(m, partner, id) && !stoodAgainst(m, id) && !m.facts.jesterClaimers.has(id))
  const victim = victims.find((id) => hasBacked(m, id)) ?? victims.find((id) => areQuarrelling(m, partner, id))
  // With more people on the other one, even a word in play may cost the pack a wolf.
  if (victim === undefined || !areQuarrelling(m, partner, victim) || voicesAgainst(m.facts, partner, day) > 1 || !chance(m, STAGED)) return null
  const [name, other] = [nameOf(m, victim), nameOf(m, partner)]
  return [{ type: 'side', with: victim, against: partner }, `${other} บี้ ${name} อยู่ ถ้าเราช่วย ${name} แต่ไม่ว่า ${other} สักคำ คนช่างสังเกตจะจับได้ ว่า ${other} ไปด้วยเลย ใครจะคิดว่าพวกเดียวกัน`, { move: 'set', with: victim }]
}

/** How often a sharp player says out loud what two others have been doing, and how often once one of them has turned out to be a wolf. */
const NAMES_ACT = { easy: { suspected: 0, caught: 0 }, normal: { suspected: 0.3, caught: 0.75 }, hard: { suspected: 0.6, caught: 0.9 } }
/** One pressed, the other came to the rescue, neither said a word against the other, and they voted as one. */
function nameTheAct(m: Mind): Line | null {
  const { day, role, mode } = m.view
  if (mode === 'easy' || !isSharp(m) || isWolf(role) || m.facts.said.some((s) => s.day === day && 'reason' in s.intent && s.intent.reason.kind === 'double_act')) return null
  const seen = doubleActs(m.facts)
    .filter((a) => a.day >= day - 1 || m.facts.caught.get(a.attacker) === day - 1 || m.facts.caught.get(a.rescuer) === day - 1)
    .flatMap((a) => [{ ...a, id: a.attacker, other: a.rescuer }, { ...a, id: a.rescuer, other: a.attacker }])
    .filter(({ id, other, over }) => m.others.includes(id) && id !== m.friend && id !== m.trusted && !hasBacked(m, id) && !hasCleared(m, id) && m.score[id]! > -50 && !m.facts.notWolf.has(other) && !m.facts.caught.has(over) && other !== m.me)
  if (seen.length === 0) return null
  const isCaught = (a: (typeof seen)[number]) => m.facts.caught.has(a.other)
  const act = seen.find(isCaught) ?? seen.reduce((a, b) => (m.score[b.id]! > m.score[a.id]! ? b : a))
  if (!chance(m, NAMES_ACT[mode][isCaught(act) ? 'caught' : 'suspected'])) return null
  const [name, other, over] = [nameOf(m, act.id), nameOf(m, act.other), nameOf(m, act.over)]
  const why = isCaught(act)
    ? `${other} เป็นหมาป่า แล้วเรื่อง ${over} ที่ ${name} ทำเป็นเห็นต่างกับ ${other} แต่ไม่เคยว่ากันเลย โหวตก็เหมือนกัน น่าจะเล่นเป็นคู่`
    : `คนนึงบี้ คนนึงโอ๋ ${over} แต่ ${name} กับ ${other} ไม่ว่ากันเองสักคำ โหวตก็เหมือนกัน ยังไม่ใช่หลักฐาน แต่ต้องพูดให้คนอื่นจับตา`
  return [{ type: isCaught(act) && chance(m, 0.5) ? 'accuse' : 'question', target: act.id, reason: { kind: 'double_act', day: act.day, with: act.other, over: act.over } }, why]
}

/** Whoever is voted out by the one who stood up for them the same day knows what that was worth, and so does everyone else. The sharp think of it. */
const wouldShow = (m: Mind, id: PlayerId) => isSharp(m) && isBound(m, id)

/** Going after the other wolf early on makes one look clean when the other is caught. */
function keepDistance(m: Mind): Line | null {
  const partner = partnerOf(m)
  if (partner === undefined || !isSharp(m) || voicesAgainst(m.facts, partner, m.view.day) > 1 || !chance(m, 0.12)) return null
  if (letGo(m, partner) || m.facts.said.some((s) => s.speaker === m.me && s.day > 0 && attackedBy(s.intent) === partner)) return null
  return accuse(m, partner, `แกล้งสงสัย ${nameOf(m, partner)} พวกเดียวกัน ถ้าใครโดนจับได้ อีกคนจะดูสะอาด`)
}

function wolfTalk(m: Mind): Line {
  const exposer = m.facts.standing.findLast((c) => c.target === m.me && c.isWolf && isAlive(m, c.speaker))
  if (exposer && exposer.speaker === m.facts.provenSeer) {
    // Nobody will take a wolf's word over a proven seer's, so only a bluff or somebody else's name can help.
    const bluff = bluffRole(m)
    if (bluff) return bluff
  } else if (exposer) {
    if (!hasClaimed(m) && !friendHolds(m, 'seer') && !hasBacked(m, exposer.speaker) && !contradictsMe(m) && chance(m, 0.25 + m.p.deceit * 0.35)) {
      return fakeResult(m, exposer.speaker, true, `โดน ${nameOf(m, exposer.speaker)} จับได้ สวนกลับว่าเราต่างหากคือผู้หยั่งรู้`)
    }
    const bluff = bluffRole(m)
    if (bluff) return bluff
    return accuse(m, exposer.speaker, `ต้องทำให้ ${nameOf(m, exposer.speaker)} ดูเป็นคนโกหก`)
  }

  const pose = keepPosing(m) ?? wolfPose(m) ?? takeCredit(m)
  if (pose) return pose

  const bluff = cornered(m) ? bluffRole(m) : null
  if (bluff) return bluff
  const distance = keepDistance(m)
  if (distance) return distance

  const crowd = m.prey
    .map((id) => ({ id, n: accusersOf(m.facts, id, m.view.day).length }))
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n)[0]
  if (crowd && chance(m, 0.15 * (1 - m.p.wit))) return accuse(m, crowd.id, `มีคนสงสัย ${nameOf(m, crowd.id)} อยู่แล้ว เกาะกระแสไป`)
  // Standing up for someone nobody mentioned would only look odd.
  // Nor would a sharp wolf help a seer it would rather see voted out.
  const friends = m.others.filter((id) => !stoodAgainst(m, id) && accusersOf(m.facts, id, m.view.day).length > 0 && !(isSharp(m) && stillAlive(m.facts, id, m.view.day) !== null))
  if (friends.length > 0 && chance(m, 0.1)) {
    const friend = pick(m.rng, friends)
    return [{ type: 'defend', target: friend, reason: { kind: 'gut' } }, `ช่วยพูดให้ ${nameOf(m, friend)} จะได้ดูเป็นคนดี`]
  }
  const [intent, outwardly] = villagerTalk(m)
  return [intent, `ทำตัวกลืนไปกับชาวบ้าน พูดเหมือนคนที่คิดว่า: ${outwardly}`]
}

function bodyguardTalk(m: Mind): Line {
  const accusers = accusedToday(m)
  const save = m.view.bodyguard?.save
  const claimed = m.facts.held.get(m.me)?.role === 'bodyguard'
  const toldOfSave = m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'claim_guard')
  if ((!claimed || (save && !toldOfSave)) && (cornered(m) || (accusers.length === 1 && chance(m, m.p.boldness * 0.4)))) {
    return save && !toldOfSave
      ? [{ type: 'claim_guard', night: save.day, target: save.target }, 'โดนสงสัยหนัก เปิดตัวพร้อมหลักฐานว่ากันสำเร็จ']
      : claimAs(m, 'bodyguard', 'โดนสงสัยหนัก ต้องเปิดตัวกันโดนโหวต')
  }
  const decoy = save && !claimed && !toldOfSave ? nameWrongly(m, save.day, save.target) : null
  if (decoy) return decoy
  const spoke = m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'defend' && s.intent.reason.kind === 'no_death')
  // The pack knows whom it went for. A word for them is as good as saying who stood in the way, and the sharp think of that.
  if (save && !spoke && !isSharp(m) && !stoodAgainst(m, save.target) && isAlive(m, save.target) && save.target !== m.me && chance(m, 0.75 - m.p.deceit * 0.5)) {
    return [
      { type: 'defend', target: save.target, reason: { kind: 'no_death', day: save.day } },
      `เรากัน ${nameOf(m, save.target)} สำเร็จ คนนี้ไม่ใช่หมาป่าแน่ เผลอพูดเป็นนัยออกไป`,
    ]
  }
  return villagerTalk(m)
}

/** How often a sharp bodyguard says that they saved somebody else. */
const MISNAMES = 0.45
/** Nobody but the pack knows whom it went for. So the bodyguard names someone else, and listens for whoever finds that odd. */
function nameWrongly(m: Mind, night: number, real: PlayerId): Line | null {
  const { day } = m.view
  if (night !== day || !isSharp(m) || holdersOf(m.facts, 'bodyguard').length > 0 || sprungOn(m.facts, day) !== null || !chance(m, MISNAMES)) return null
  // Everyone will take whoever is named for innocent, so it has to be someone who most likely is.
  const names = ranked(m.score, m.others.filter((id) => id !== real && id !== m.friend && m.score[id]! < 0.9 && accusersOf(m.facts, id, day).length === 0))
  const decoy = names.at(-1)
  if (decoy === undefined) return null
  return [
    { type: 'claim_guard', night, target: decoy },
    `จริงๆ กัน ${nameOf(m, real)} ไว้ แต่บอกว่าเป็น ${nameOf(m, decoy)} คนเดียวที่จะรู้สึกแปลกคือหมาป่า เพราะมันรู้ว่าเมื่อคืนตีใคร`,
    { move: 'set', with: null },
  ]
}
/** Whom I said I had saved, when it was somebody else, until I have put that right. */
function stillWrong(m: Mind): { readonly night: number; readonly said: PlayerId; readonly real: PlayerId; readonly day: number } | null {
  const save = m.view.bodyguard?.save
  const at = m.facts.said.findLastIndex((s) => s.speaker === m.me && s.intent.type === 'claim_guard')
  const told = m.facts.said[at]
  if (!save || told?.intent.type !== 'claim_guard' || told.intent.target === save.target) return null
  const isRight = m.facts.said.slice(at).some((s) => s.speaker === m.me && (s.intent.type === 'unmask' || s.intent.type === 'set_right'))
  return isRight ? null : { night: told.intent.night, said: told.intent.target, real: save.target, day: told.day }
}
/** How soon the truth comes out when nobody has walked into it. */
const SETS_RIGHT = 0.92
/** With the votes on the table, whoever was going to give themself away has done so. Everybody would go on taking the wrong one for innocent, and there may be no other day. */
function setRight(m: Mind): Line | null {
  const wrong = stillWrong(m)
  if (wrong === null || (wrong.day === m.view.day && tallyOf(m).size === 0) || !chance(m, SETS_RIGHT)) return null
  const { night, said, real } = wrong
  return [{ type: 'set_right', night, said, real }, `ไม่มีใครทักเรื่อง ${nameOf(m, said)} เลย หมาป่าคงรู้ทัน บอกไปดีกว่าว่าจริงๆ กัน ${real === m.me ? 'ตัวเอง' : nameOf(m, real)} เผื่อคืนนี้เราไม่รอด`, { move: 'spring', with: null }]
}
/** Someone found the wrong name odd. */
function unmask(m: Mind): Line | null {
  const save = m.view.bodyguard?.save
  const told = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === m.me && s.intent.type === 'claim_guard')?.intent
  if (!save || told?.type !== 'claim_guard' || told.target === save.target || sprungOn(m.facts, m.view.day) !== null) return null
  const caught = doubtersOfSave(m.facts, m.me, m.view.day).filter((id) => isAlive(m, id) && m.score[id]! > -50 && !hasBacked(m, id))
  if (caught.length === 0) return null
  const target = rivalAmong(m, caught) ?? best(m, caught, (id) => m.score[id]!)
  return [{ type: 'unmask', target, said: told.target, real: save.target }, `${nameOf(m, target)} ทักว่า ${nameOf(m, told.target)} ไม่น่าโดน รู้ได้ไงถ้าไม่ได้เป็นคนตีเอง เฉลยเลย`, { move: 'spring', with: target }]
}

function jesterTalk(m: Mind): Line {
  const more = keepPosing(m)
  if (more) return more
  const roll = m.rng()
  const someone = pick(m.rng, m.others)
  if (roll < 0.12 && accusedToday(m).length === 0 && isUnasked(m)) return [{ type: 'deny', accuser: null }, 'ร้อนตัวทั้งที่ยังไม่มีใครว่า ให้คนเอะใจ']
  // Whoever plays the seer is killed at night, and a jester has to live to be voted out.
  if (roll < 0.14 && !hasClaimed(m) && !isSharp(m)) {
    return fakeResult(m, someone, stoodAgainst(m, someone) || (!hasBacked(m, someone) && chance(m, 0.5)), 'อ้างเป็นผู้หยั่งรู้แบบมีพิรุธ ล่อให้คนโหวตเรา')
  }
  if (roll < 0.26) {
    return [{ type: 'accuse', target: someone, reason: { kind: 'gut' } }, `กล่าวหา ${nameOf(m, someone)} ลอยๆ ให้ดูไม่น่าเชื่อ`]
  }
  const [top] = ranked(m.score, m.others)
  // Shielding whoever looks worst is what a careless wolf would do.
  if (roll < (isSharp(m) ? 0.5 : 0.32) && !stoodAgainst(m, top!)) {
    return [{ type: 'defend', target: top!, reason: { kind: 'gut' } }, `ปกป้อง ${nameOf(m, top!)} ที่น่าสงสัย ให้ตัวเองดูแปลกตาม`]
  }
  return villagerTalk(m)
}

/** How likely each role is to give each answer when asked who they are. The rest call themselves villagers. */
const INTRODUCTIONS: Readonly<Record<Role, Readonly<Partial<Record<ClaimedRole | 'hidden', number>>>>> = {
  villager: { hidden: 0.14, seer: 0.02, jester: 0.02, bodyguard: 0.02 },
  wolf: { hidden: 0.12, seer: 0.03, jester: 0.03, bodyguard: 0.04 },
  cub: { hidden: 0.12, seer: 0.03, jester: 0.04, bodyguard: 0.04 },
  seer: { hidden: 0.24, seer: 0.05, jester: 0.01, bodyguard: 0.02 },
  bodyguard: { hidden: 0.24, seer: 0.02, jester: 0.01, bodyguard: 0.05 },
  jester: { hidden: 0.18, seer: 0.07, jester: 0.1, bodyguard: 0.03 },
}
const ROLE_THOUGHT: Readonly<Record<ClaimedRole, string>> = { villager: 'ชาวบ้าน', seer: 'ผู้หยั่งรู้', bodyguard: 'บอดี้การ์ด', jester: 'ตัวตลก', cub: 'ลูกหมาป่า' }

export function decideIntroduction(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  let roll = rng()
  let role: ClaimedRole | null = 'villager'
  for (const [answer, share] of Object.entries(INTRODUCTIONS[view.role]) as [ClaimedRole | 'hidden', number][]) {
    if (answer === 'bodyguard' && view.mode === 'easy') continue
    roll -= share
    if (roll < 0) {
      role = answer === 'hidden' ? null : answer
      break
    }
  }
  // The real bodyguard is sitting right there. Only a slow wolf would take that name on the first morning.
  if (role === 'bodyguard' && isWolf(view.role) && isSharp(m)) role = 'villager'
  const thought =
    role === null ? 'ยังไม่อยากให้ใครรู้บท เลี่ยงไว้ก่อน'
    : role === view.role ? `บอกไปตามจริงว่าเป็น${ROLE_THOUGHT[role]}`
    : `บอกว่าเป็น${ROLE_THOUGHT[role]}ไปก่อน ของจริงเก็บไว้`
  return { value: { type: 'introduce', role }, thought, suspicion: m.score, stress: m.stress }
}

/** Small talk before the first night. Nothing has happened yet, so nobody is accused. */
export function decideChat(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const line = chat(m)
  const point = pointOf(m.facts, line[0])
  // Nobody is out to be voted for yet, so a clash that two have already remarked on is simply left to those in it.
  const isWorn = point?.startsWith('role:') && !claimsIt(m, m.me, point) && voicesFor(m, point).length >= ENOUGH
  return decided(m, isWorn ? [{ type: 'remark' }, 'เรื่องบทซ้ำพูดกันแล้ว ปล่อยให้สองคนนั้นเคลียร์กันเอง'] : line)
}

function chat(m: Mind): Line {
  const mine = reclaim(m)
  const asked = askedOfMe(m)
  if (asked) return mine && settles(mine[0], asked.speaker) ? mine : denyAll(m, [asked])
  if (mine) return mine
  const waiting = unanswered(m.facts, m.me, m.view.day)
  if (waiting.length > 0) return denyAll(m, waiting)
  const reply = answersTo(m.facts, m.me, m.view.day).at(-1)
  const point = reply && myPointAgainst(m, reply.speaker)
  if (reply && point && point.kind !== 'gut' && chance(m, 0.4)) {
    return [{ type: 'press', target: reply.speaker, reason: point }, `${nameOf(m, reply.speaker)} ตอบเลี่ยงไปหน่อย ถามต่อ`]
  }

  const { friend } = m
  if (friend !== null && !m.facts.said.some((s) => s.speaker === m.me && 'reason' in s.intent && s.intent.reason.kind === 'friend') && chance(m, 0.3)) {
    return [{ type: 'question', target: friend, reason: { kind: 'friend' } }, `${nameOf(m, friend)} เป็นเพื่อนเรา อยากรู้ว่าจะยอมบอกความจริงไหม`]
  }
  const near = peopleAtHand(m.facts, m.view.day).filter((id) => m.others.includes(id))
  const quiet = isHiding(m.facts, m.me) ? undefined : [...near, ...m.others].find((id) => m.facts.introduced.get(id) === null && !explained(m.facts, id, 'hid_role') && doneToday(m, (i) => 'target' in i && i.target === id) === 0)
  if (quiet !== undefined && chance(m, near.includes(quiet) ? 0.6 : 0.4)) return [{ type: 'question', target: quiet, reason: { kind: 'hid_role' } }, `${nameOf(m, quiet)} ไม่ยอมบอกบท น่าถามต่อ`]
  const topic = topicsOf(m.facts, m.view.day).find((t) => t.kind === 'same_role' && t.subject !== m.me && t.by !== m.me && !weighedIn(m.facts, m.me, t))
  const doubt = (topic && chance(m, 0.8) && onSameRole(m, topic)) || disputeClaim(m)
  if (doubt) return doubt
  // Whoever has just asked someone else can expect to be asked in turn.
  const back = askInTurn(m)
  if (back) return back
  const open = m.others.filter((id) => !hasNamedAnyone(m, id))
  const close = open.filter((id) => near.includes(id))
  const other = pick(m.rng, close.length > 0 && chance(m, 0.5) ? close : open.length > 0 ? open : m.others)
  if (m.facts.introduced.get(other) === 'villager' && chance(m, 0.25)) {
    return [{ type: 'dispute', target: other, role: 'villager' }, `ใครๆ ก็บอกว่าเป็นชาวบ้าน ลองแหย่ ${nameOf(m, other)} ดู`]
  }
  if (open.length > 0 && chance(m, 0.65)) return [{ type: 'question', target: other, reason: { kind: 'gut' } }, `อยากรู้ว่า ${nameOf(m, other)} คิดยังไง`]
  return [{ type: 'remark' }, 'ยังไม่มีอะไรให้จับ คุยเล่นไปก่อน']
}

/** How likely each role is to call itself the cub when it is about to go. Only the cub means it. */
function nerveToThreaten(m: Mind, exposed: boolean): number {
  switch (m.view.role) {
    case 'cub':
      return exposed ? 0.3 + m.stress * 0.3 : 0.08 + m.stress * 0.12
    case 'wolf':
      return exposed ? 0.1 : 0.02
    case 'jester':
      return isSharp(m) ? 0.08 : 0.03
    case 'villager':
      return m.p.deceit > 0.6 ? 0.012 : 0
    default:
      return 0
  }
}

/** "Vote me out and I take you with me." It may be the truth or a desperate lie. */
function threaten(m: Mind): Line | null {
  // Everyone has seen the cub go, so the threat is empty from then on.
  if (m.view.mode !== 'hard' || m.facts.threats.has(m.me) || m.facts.dragged.size > 0) return null
  const exposer = m.facts.standing.findLast((c) => c.target === m.me && c.isWolf && isAlive(m, c.speaker))
  const against = new Set(accusedToday(m))
  // A jester who knows the game wants to look like a cub with nothing to lose.
  if (!exposer && against.size < (m.view.role === 'jester' && isSharp(m) ? 2 : 3)) return null
  if (!chance(m, nerveToThreaten(m, exposer !== undefined))) return null
  const target = exposer?.speaker ?? best(m, [...against], (id) => (m.facts.seerClaimers.has(id) ? 2 : 0) + m.rng())
  if (m.view.pack?.includes(target)) return null
  const name = nameOf(m, target)
  return [
    { type: 'threaten', target },
    m.view.role === 'cub' ? `ปิดต่อไปก็ไม่รอด เปิดบทลูกหมาป่าขู่ ${name} ให้คนไม่กล้าโหวต` : m.view.role === 'jester' ? `แกล้งเป็นลูกหมาป่าที่จะลาก ${name} ไปด้วย คนที่อยากจับหมาป่าจะได้โหวตเรา` : `แกล้งเป็นลูกหมาป่า ขู่ว่าจะลาก ${name} ไปด้วย คนจะได้ไม่กล้าโหวตเรา`,
  ]
}

/** A fight over one role gets this many rounds a day before it bores everyone. */
const MAX_CONTESTS = 2

/** Someone else says they hold my role, or the one I pretend to hold. */
function reclaim(m: Mind): Line | null {
  const mine = m.facts.held.get(m.me)?.role
  const rivals = rivalsOf(m.facts, m.me)
  const contested = doneToday(m, (i) => i.type === 'contest')
  const { provenSeer } = m.facts
  if (mine === 'seer' && provenSeer !== null && provenSeer !== m.me && m.view.role !== 'seer' && m.view.role !== 'jester') {
    if (accusedToday(m).length === 0 || !chance(m, isWolf(m.view.role) ? 0.3 : 0.6)) return null
    return [{ type: 'claim_role', role: 'villager' }, `${nameOf(m, provenSeer)} พิสูจน์ไปแล้วว่าเป็นตัวจริง อ้างต่อไม่ได้ ยอมรับดีกว่า`]
  }
  if (contested >= MAX_CONTESTS || (m.facts.discredited.has(m.me) && m.view.role !== 'jester')) return null
  if (mine === undefined || rivals.length === 0) return stepForward(m)
  // Two people who both want to be the jester have said all there is to say in one day.
  if (mine === 'jester' && m.facts.said.some((s) => s.day < m.view.day && s.speaker === m.me && s.intent.type === 'contest') && rivals.every((id) => m.facts.said[m.facts.held.get(id)!.since]!.day < m.view.day)) return null
  // Someone else being named a wolf is bigger than who holds which role.
  const named = topicsOf(m.facts, m.view.day).find((t) => t.kind === 'wolf_claim' && t.heat >= URGENT)
  if (named && named.subject !== m.me && !rivals.includes(named.by) && !rivals.includes(named.subject) && !weighedIn(m.facts, m.me, named)) return null
  const challenger = unanswered(m.facts, m.me, m.view.day).findLast((s) => rivals.includes(s.speaker))?.speaker
  const target = challenger ?? rivals.at(-1)!
  const name = nameOf(m, target)

  if (challenger !== undefined && m.view.role !== mine && m.view.role !== 'seer' && m.view.role !== 'bodyguard') {
    if (chance(m, m.view.role === 'villager' ? 0.22 : 0.04)) return [{ type: 'claim_role', role: 'villager' }, `โดน ${name} ทวงบท ไปต่อไม่ไหวแล้ว ยอมรับว่าไม่ได้เป็น`]
    const proof = mine === 'bodyguard' ? fakeSave(m) : null
    if (proof) return proof
  }
  if (contested > 0 && !chance(m, 0.45 + m.p.boldness * 0.3 + m.stress * 0.2)) return null
  if (contested === 0 && !chance(m, 0.95)) return null
  return [
    { type: 'contest', target, role: mine },
    m.view.role === mine ? `${name} เอาบทเราไปอ้าง ต้องทวงคืน` : `${name} อ้างบทเดียวกับที่เราปลอม ถอยไม่ได้ ต้องเถียงให้ชนะ`,
  ]
}

/** The holder of a role, or a troublemaker, hears someone else claim it. */
function stepForward(m: Mind): Line | null {
  const { role } = m.view
  const early = m.view.day === 0
  if (m.facts.held.get(m.me)?.role === role || (role === 'jester' && hasClaimed(m))) return null
  if (role === 'bodyguard' || role === 'jester') {
    const fake = holdersOf(m.facts, role).at(-1)
    const nerve = role === 'jester' ? 0.2 : early ? 0.12 : 0.3 + m.p.boldness * 0.4
    if (fake === undefined || !chance(m, nerve)) return null
    return [{ type: 'contest', target: fake, role }, `${nameOf(m, fake)} เอาบทเราไปอ้าง ทนไม่ได้ ต้องออกมาทวง`]
  }
  if (!isWolf(role) || early || hasClaimed(m) || m.view.mode === 'easy') return null
  // The real one always answers back, and few wolves survive that. Only the slow try it.
  const guards = holdersOf(m.facts, 'bodyguard')
  if (guards.length !== 1 || !m.prey.includes(guards[0]!) || !chance(m, (0.04 + m.p.deceit * 0.12) * Math.max(0, 1 - m.p.wit * 1.6))) return null
  return [{ type: 'contest', target: guards[0]!, role: 'bodyguard' }, `แย่งบท ${nameOf(m, guards[0]!)} ให้วงสับสนว่าใครตัวจริง`]
}

/** A fake bodyguard takes credit for a night when nobody died. */
function fakeSave(m: Mind): Line | null {
  if (m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'claim_guard')) return null
  const quiet = Array.from({ length: m.view.day }, (_, i) => i + 1).findLast((day) => !m.facts.victims.some((v) => v.day === day))
  // Nobody stands guard over someone they have been after.
  const saved = m.others.filter((id) => !m.facts.said.some((s) => s.speaker === m.me && s.day > 0 && strikes(s.intent, id)))
  if (quiet === undefined || saved.length === 0 || !chance(m, 0.45)) return null
  const target = pick(m.rng, saved)
  return [{ type: 'claim_guard', night: quiet, target }, `ปั้นเรื่องว่ากัน ${nameOf(m, target)} ไว้ ให้ดูเหมือนบอดี้การ์ดตัวจริง`]
}

const TALK = { wolf: wolfTalk, cub: wolfTalk, seer: seerTalk, bodyguard: bodyguardTalk, jester: jesterTalk, villager: plainVillagerTalk }

export function decideSpeech(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  return decided(m, fumble(m, faithful(m, unfooled(m, steady(m, varied(m, heed(m, speech(m))))))))
}

function speech(m: Mind): Line {
  const usual = TALK[m.view.role](m)
  const asked = askedOfMe(m)
  if (asked) return replyTo(m, asked, usual, false)
  return lashOut(m) ?? answerPlea(m) ?? closeTrap(m) ?? setRight(m) ?? faceFriend(m) ?? admireSave(m) ?? pressing(m, usual) ?? recallChoice(m) ?? (isWolf(m.view.role) ? null : connect(m)) ?? debunk(m) ?? grieve(m) ?? deduce(m) ?? standByFriend(m) ?? overnight(m) ?? aboutTheSpared(m) ?? nameTheAct(m) ?? playGoodCop(m) ?? layTrap(m) ?? discredit(m) ?? (isWolf(m.view.role) ? connect(m) : null) ?? faceRival(m) ?? joinIn(m) ?? usual
}

const rivalAmong = (m: Mind, ids: readonly PlayerId[]): PlayerId | null => (m.rival !== null && ids.includes(m.rival.id) ? m.rival.id : null)
/** A thought about someone, which starts with what lies between us if that one is my rival. */
const remembering = (m: Mind, id: PlayerId, why: string): string => (m.rival?.id === id ? `${memoryOf(m.rival, m.view)} ${why}` : why)
/** Few are cool enough to take whatever their rival throws out for bait. */
const expectsTrap = (m: Mind, id: PlayerId) => m.p.wit >= CUNNING && m.rival?.id === id
/** How often they then say so, one way or another. */
const WARY = { wolf: 0.95, village: 0.75 }

/** Whether nothing bigger than an old quarrel is waiting for a word from me. */
const isCalm = (m: Mind, about: PlayerId) => !topicsOf(m.facts, m.view.day).some((t) => t.heat >= URGENT && t.subject !== about && t.subject !== m.me && t.by !== m.me && !weighedIn(m.facts, m.me, t))
/** Whether this one may be gone after before the votes are on the table: not a jester, who would only be glad, nor anyone I gave my word for, or have dealt with already. */
const isOpen = (m: Mind, id: PlayerId) =>
  tallyOf(m).size === 0 && !m.facts.jesterClaimers.has(id) && !hasBacked(m, id) && !hasCleared(m, id) && m.score[id]! > -50 && doneToday(m, (i) => 'target' in i && i.target === id) === 0 && voicesAgainst(m.facts, id, m.view.day) < 3

/** How often a new day starts with whoever there is a score to settle with. */
const FACES = 0.85
/** The day before is not forgotten. How hard they go at each other still depends on what there is to say. */
function faceRival(m: Mind): Line | null {
  // Whoever has seen a wolf has better things to do.
  if (m.rival === null || m.view.seerResults?.some((r) => r.isWolf && isAlive(m, r.target))) return null
  const { id } = m.rival
  if (!isOpen(m, id) || !isCalm(m, id) || !chance(m, FACES)) return null
  const reason = reasonFor(m, id)
  if (reason.kind === 'gut' && hasNamedAnyone(m, id)) return null
  const doubts = reason.kind !== 'gut' && m.score[id]! > 1.8 - m.p.boldness
  const why =
    m.view.role === 'jester' ? 'ไปหาเรื่องต่อเลย ยิ่งทะเลาะกันคนยิ่งมองเรา'
    : isWolf(m.view.role) ? (doubts ? 'วันนี้ต้องเล่นงานก่อน อย่าให้ตั้งตัวทัน' : 'วันนี้ไปแหย่ก่อนเลย จะได้รู้ว่ายังติดใจเราอยู่ไหม')
    : doubts ? 'วันนี้ขอเคลียร์กับคนนี้ก่อน' : 'วันนี้ขอเริ่มถามจากคนนี้ก่อน'
  return [{ type: doubts ? 'accuse' : 'question', target: id, reason }, `${memoryOf(m.rival, m.view)} ${why}`]
}

/** What makes people stop listening to someone: they were wrong before, or do not keep to their word. */
const BLUNDERS: readonly Reason['kind'][] = ['false_claim', 'false_alarm', 'voted_seer', 'doubted_seer', 'voted_for', 'defended_wolf', 'retracted', 'mismatch', 'changed_story']
/** How often a wolf with a plan goes at the word of whoever is after the pack. */
const DISCREDITS = { easy: 0, normal: 0.6, hard: 0.9 }
/** Killing whoever is after the pack would point straight back at it. So their word goes first, as long as nobody has begun to go by it. */
function discredit(m: Mind): Line | null {
  const { view, facts } = m
  if (!isWolf(view.role) || !isSharp(m) || view.mode === 'easy' || view.day < 2) return null
  const pack = [m.me, ...(view.pack ?? [])]
  const foes = m.prey.filter((id) => (m.rival?.id === id || chasedBy(facts, pack, id, view.day - 1).length > 0) && wordsFail(facts, pack, id, view.day - 1) === null && isOpen(m, id) && isCalm(m, id))
  const stains = (id: PlayerId) => reasonsAgainst(facts, m.me, id).filter((r) => BLUNDERS.includes(r.kind) && !isWorn(m, r))
  const marks = foes.filter((id) => stains(id).length > 0)
  if (marks.length === 0 || !chance(m, DISCREDITS[view.mode])) return null
  const foe = rivalAmong(m, marks) ?? best(m, marks, (id) => chasedBy(facts, pack, id, view.day - 1).length + stains(id).length * 0.1)
  return [{ type: 'accuse', target: foe, reason: reasonFrom(m, stains(foe), foe) }, `${m.rival?.id === foe ? memoryOf(m.rival, m.view) : `${nameOf(m, foe)} ไล่พวกเราอยู่`} ถ้าฆ่าเลยคนจะมองมาทางเรา เอาที่เคยพลาดมาพูดให้คนเลิกเชื่อก่อน`]
}

/** The question, plea or threat put to me just now, if the last line was one. */
function askedOfMe(m: Mind): Said | null {
  const last = m.facts.said.at(-1)
  if (last?.day === m.view.day && last.intent.type === 'threaten' && last.intent.target === m.me) return last
  const question = pendingQuestion(m.facts, m.view.day)
  return question?.to === m.me ? question.said : null
}

/** Whoever has just been asked answers that person, whatever else they had in mind and whoever else is waiting. */
function replyTo(m: Mind, asked: Said, usual: Line, closing: boolean): Line {
  if (asked.intent.type === 'plead') return answerPlea(m) ?? usual
  const trap = closeTrap(m)
  if (trap) return trap
  const ready = [closing ? null : lashOut(m), claiming(m, usual)].find((line) => line && settles(line[0], asked.speaker) && !isBesideThePoint(line[0], asked.intent))
  return ready ?? (closing ? null : nameSuspect(m, asked)) ?? answerAttack(m, [asked], closing)
}

/** How readily someone says whom they suspect when asked. Boldness and a strong hunch make it likelier. */
const candour = (m: Mind, suspect: PlayerId) => 0.1 + m.p.boldness * 0.4 + Math.min(2, Math.max(0, m.score[suspect]!)) * 0.2

/** How often a sharp player in a hard game turns a question about their trap round. */
const READS_BACK = 0.85
/** Nobody jumped, and one of them asked for the name at once. Whoever has nothing to fear is seldom that quick, and in any case they have something to answer for now. */
function readBack(m: Mind, asked: Said): Line | null {
  const { day, mode, role } = m.view
  const reader = asked.speaker
  if (mode !== 'hard' || !isSharp(m) || asked.intent.type !== 'question' || asked.intent.reason.kind !== 'withheld' || readerOf(m.facts, m.me, day) !== reader || bitesOn(m.facts, day).length > 0) return null
  if (!m.prey.includes(reader) || !mayTry(m, reader)) return null
  // Many a clear head sees a trap. It says something only about somebody who looked wrong before.
  if (!isWolf(role) && !ranked(m.score, m.prey).slice(0, 3).includes(reader)) return null
  if (!chance(m, READS_BACK)) return null
  const name = nameOf(m, reader)
  const why = isWolf(role)
    ? `ไม่มีใครสะดุ้งเลย แต่ ${name} รู้ทัน คนแบบนี้ปล่อยไว้ไม่ได้ พลิกให้ความรู้ทันของเขาดูน่าสงสัยแทน`
    : `ไม่มีใครสะดุ้ง แต่ ${name} รีบถามหาชื่อคนแรก หมาป่าที่ระวังตัวอยู่ก็ทำแบบนี้เป๊ะ ลองย้อนถามดูว่าจะตอบยังไง`
  return [{ type: chance(m, 0.7) ? 'question' : 'accuse', target: reader, reason: { kind: 'read_bait', day, by: m.me } }, remembering(m, reader, why), { move: 'spring', with: reader }]
}

/** Asked for their own opinion, people with a real hunch say a name, though never that of someone they stood up for today. */
function nameSuspect(m: Mind, asked: Said): Line | null {
  const isDared = asked.intent.type === 'question' && asked.intent.reason.kind === 'withheld'
  if (m.view.day === 0 || !(isDared || asksOpinion(m.facts, asked, m.me))) return null
  const back = readBack(m, asked)
  if (back) return back
  // Whoever they have been after all day is the answer.
  const named = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === m.me && (s.intent.type === 'accuse' || s.intent.type === 'vote'))?.intent
  if (named && 'target' in named && named.target !== asked.speaker && m.prey.includes(named.target) && !letGo(m, named.target)) {
    return [{ type: 'accuse', target: named.target, reason: reasonFor(m, named.target), answers: asked.speaker }, `ก็บอกไปแล้วว่าสงสัย ${nameOf(m, named.target)}`]
  }
  const target = suspectAmong(m, m.prey.filter((id) => id !== asked.speaker && doneToday(m, (i) => speaksFor(i, id)) === 0))
  if (target === undefined || !chance(m, candour(m, target))) return null
  const [asker, name] = [nameOf(m, asked.speaker), nameOf(m, target)]
  // Old stories can wait when the one they have in mind has just fallen apart.
  const reason = snappedOn(m.facts, target, m.view.day) ? reasonFrom(m, reasonsAgainst(m.facts, m.me, target).filter((r) => OF_AN_OUTBURST.includes(r.kind)), target) : reasonFor(m, target)
  return [
    { type: 'accuse', target, reason, answers: asked.speaker },
    isWolf(m.view.role) ? `${asker} ถามว่าสงสัยใคร ตอบ ${name} ไปให้เหมือนคนที่คิดมาแล้ว` : `${asker} ถามว่าสงสัยใคร ในใจมี ${name} อยู่แล้ว บอกไปเลย`,
  ]
}

/** Whether this player claims the very role I hold. Whoever holds it is the only one who can be sure of the lie. */
const liesToMe = (m: Mind, id: PlayerId) => id !== m.me && UNIQUE_ROLES.includes(m.view.role as ClaimedRole) && m.facts.held.get(id)?.role === m.view.role

/** A word in favour of a pretender would be a lie nobody asked for. A doubt says as much as is safe to say. */
function unfooled(m: Mind, line: Line): Line {
  const liar = m.others.find((id) => speaksFor(line[0], id) && liesToMe(m, id))
  if (liar === undefined) return line
  const waiting = unanswered(m.facts, m.me, m.view.day)
  if (waiting.length > 0) return denyAll(m, waiting)
  const role = m.view.role as ClaimedRole
  if (hasDisputed(m, liar, role)) return [{ type: 'remark' }, `${nameOf(m, liar)} โกหกเรื่องบทของเรา แต่ยังไม่ถึงเวลาพูด`]
  return [{ type: 'dispute', target: liar, role }, `${nameOf(m, liar)} อ้างบทของเรา รู้ว่าโกหก แต่ยังไม่อยากเปิดตัว ขอทักไว้ก่อน`]
}

/** Nobody turns on a player they stood up for the same day, unless something new has come out since. */
function steady(m: Mind, line: Line): Line {
  const [intent] = line
  const ward = m.facts.held.get(m.me)?.role === 'bodyguard' ? wardOf(m) : null
  if (ward !== null && (intent.type === 'accuse' || intent.type === 'press') && intent.target === ward) return keepTo(m, `บอกไปแล้วว่ากัน ${nameOf(m, ward)} ไว้ จะมาบอกว่าเป็นหมาป่าไม่ได้`)
  if (intent.type === 'dispute' && intent.role === 'seer' && stanceOn(m.facts, m.me, intent.target, m.view.day) === 'for') return keepTo(m, `วันนี้เพิ่งเชื่อ ${nameOf(m, intent.target)} ไปเอง จะมาบอกว่าปลอมไม่ได้`)
  // Nor does anyone back a seer they called a fake, or a second one while they stand by the first.
  if (intent.type === 'side' && m.facts.held.get(intent.with)?.role === 'seer' && m.facts.held.get(intent.against)?.role === 'seer') {
    const elsewhere = isFakeToMe(m, intent.with) || [...m.facts.seerClaimers].some((id) => id !== intent.with && stanceOn(m.facts, m.me, id, m.view.day) === 'for')
    if (elsewhere) return [{ type: 'remark' }, `ไม่เชื่อทั้ง ${nameOf(m, intent.with)} และ ${nameOf(m, intent.against)} ไม่เข้าข้างใคร`]
  }
  const vote = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === m.me && s.intent.type === 'vote')?.intent
  if (vote?.type === 'vote' && speaksFor(intent, vote.target)) return keepTo(m, `เพิ่งโหวต ${nameOf(m, vote.target)} ไป จะมาพูดให้ก็แปลก`)
  // There is no asking for a name that has been given.
  if (intent.type === 'question' && intent.reason.kind === 'gut' && hasNamedAnyone(m, intent.target)) return keepTo(m, `${nameOf(m, intent.target)} บอกไปแล้วว่าสงสัยใคร ไม่ต้องถามซ้ำ`)
  const newsOf = (id: PlayerId, from: number) =>
    m.facts.said.slice(from + 1).some((s) => (s.speaker === id && isNews(s.intent)) || (s.intent.type === 'claim_result' && s.intent.target === id))
  // Nor does anyone take the side of someone they were just after.
  if (intent.type === 'side') {
    const last = m.facts.said.findLastIndex((s) => s.day === m.view.day && s.speaker === m.me && s.intent.type !== 'question' && (strikes(s.intent, intent.with) || isFor(s, intent.with)))
    if (last >= 0 && strikes(m.facts.said[last]!.intent, intent.with) && !newsOf(intent.with, last)) return keepTo(m, `เพิ่งว่า ${nameOf(m, intent.with)} ไป จะไปเข้าข้างตอนนี้ก็แปลก`)
  }
  const against = intent.type === 'accuse' || (intent.type === 'question' && intent.reason.kind !== 'gut') ? intent.target : intent.type === 'side' ? intent.against : null
  if (against === null) return line
  const stood = m.facts.said.findLastIndex((s) => s.day === m.view.day && s.speaker === m.me && isFor(s, against))
  if (stood < 0) return line
  return newsOf(against, stood) ? line : keepTo(m, `เพิ่งพูดให้ ${nameOf(m, against)} ไป ยังไม่มีอะไรใหม่ ไม่กลับคำ`)
}

/** Says something else instead: an answer to whoever is waiting for one, or nothing much. */
function keepTo(m: Mind, why: string): Line {
  const waiting = unanswered(m.facts, m.me, m.view.day)
  return waiting.length > 0 ? denyAll(m, waiting) : [{ type: 'remark' }, why]
}

/** How sure someone must be that a friend is a wolf before they stop taking their side. */
const DOUBTFUL = 1.3

/** A friend begged for help: stand up for them, or tell them no. */
function answerPlea(m: Mind): Line | null {
  const friend = pleaTo(m.facts, m.me, m.view.day)
  if (friend === null) return null
  const name = nameOf(m, friend)
  if (stoodAgainst(m, friend) || liesToMe(m, friend) || m.score[friend]! > DOUBTFUL - 0.6 + m.rng() * 0.9) return [{ type: 'refuse', target: friend }, `${name} ขอให้ช่วย แต่เรายังไม่ไว้ใจพอจะรับรองให้`]
  return [{ type: 'defend', target: friend, reason: { kind: 'friend' } }, `${name} ขอให้ช่วย เพื่อนกันจะปล่อยไว้ได้ไง`]
}

/** The first thing on someone's mind once a friend is gone. */
function grieve(m: Mind): Line | null {
  const loss = freshLoss(m.facts, m.me, m.view.day)
  // With people voting already, the moment for it has gone.
  if (!loss || tallyOf(m).size > 0) return null
  const [hot] = topicsOf(m.facts, m.view.day)
  const pressed = hot !== undefined && hot.heat >= URGENT && hot.kind !== 'slipped' && hot.subject !== m.me && !weighedIn(m.facts, m.me, hot)
  if (!chance(m, !pressed ? 0.95 : hot.kind === 'wolf_claim' ? 0.3 : 0.75)) return null
  const name = nameOf(m, loss.friend)
  const why = { killed: `${name} ตายไปแล้ว เพื่อนเราทั้งคน ต้องพูดอะไรสักอย่าง`, innocent: `${name} โดนโหวตออกฟรีๆ โกรธอยู่`, wolf: `${name} เป็นหมาป่า เพื่อนเราแท้ๆ คนต้องมองเราด้วยแน่`, dragged: `${name} โดนลากไปต่อหน้า ยังทำใจไม่ได้` }[loss.how]
  return [{ type: 'mourn', target: loss.friend, how: loss.how }, why]
}

/** Someone goes after my friend, and I have not said a word yet. */
function standByFriend(m: Mind): Line | null {
  const { friend } = m
  if (friend === null || m.facts.forsaken.get(m.me) === m.view.day || stoodAgainst(m, friend) || liesToMe(m, friend) || doneToday(m, (i) => speaksFor(i, friend)) > 0 || m.score[friend]! > DOUBTFUL + m.rng() * 0.6) return null
  const attacker = accusersOf(m.facts, friend, m.view.day).findLast((id) => id !== m.me && isAlive(m, id) && !hasConfessed(m.facts, id))
  if (attacker === undefined) return null
  const [hot] = topicsOf(m.facts, m.view.day)
  const pressed = hot !== undefined && hot.heat >= URGENT && hot.subject !== friend && hot.subject !== m.me && !weighedIn(m.facts, m.me, hot)
  // The longer ago it was, the less there is to be gained from bringing it back.
  const isFresh = peopleAtHand(m.facts, m.view.day).some((id) => id === friend || id === attacker)
  if (!chance(m, pressed ? 0.15 : isFresh ? 0.8 : 0.25)) return null
  const why = `${nameOf(m, attacker)} มาเล่นงาน ${nameOf(m, friend)} เพื่อนเรา อยู่เฉยไม่ได้`
  if (areQuarrelling(m, attacker, friend) && chance(m, 0.4)) return [{ type: 'side', with: friend, against: attacker }, why]
  return [{ type: 'defend', target: friend, reason: { kind: 'friend' } }, why]
}

/** Outnumbered, with a friend at the table who has kept quiet. */
function plead(m: Mind): Line | null {
  const { friend } = m
  if (friend === null || hasConfessed(m.facts, m.me) || !cornered(m) || m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'plead')) return null
  const theirs = m.facts.said.filter((s) => s.day === m.view.day && s.speaker === friend)
  if (stoodAgainst(m, friend) || theirs.some((s) => attackedBy(s.intent) === m.me || speaksFor(s.intent, m.me)) || !chance(m, 0.45 + m.stress * 0.3)) return null
  return [{ type: 'plead', target: friend }, `โดนรุมอยู่ แต่ ${nameOf(m, friend)} ยังเงียบ ขอให้เพื่อนช่วยพูดหน่อย`]
}

/** Whether I lost control today. */
const isBroken = (m: Mind) => snappedOn(m.facts, m.me, m.view.day)
/** Everyone who went after me today, the latest last. */
const tormentors = (m: Mind) =>
  m.facts.said.flatMap((s) => (s.day === m.view.day && s.speaker !== m.me && strikes(s.intent, m.me) && m.prey.includes(s.speaker) ? [s.speaker] : []))

/** What slips out differs by role, but nothing that slips out belongs to one role alone. */
function blurtOf(m: Mind): ClaimedRole | 'wolf' | null {
  const { role } = m.view
  const held = m.facts.held.get(m.me)?.role
  const roll = m.rng()
  if (role === 'seer' || role === 'bodyguard') return roll < 0.45 ? role : roll < 0.65 ? 'wolf' : null
  if (role === 'jester') return roll < 0.45 ? 'wolf' : roll < 0.65 ? 'jester' : null
  // Whoever has been keeping up a lie may let go of it, or cling to it.
  if (held && UNIQUE_ROLES.includes(held)) return roll < 0.4 ? (role === 'villager' ? 'villager' : held) : roll < 0.6 ? 'wolf' : null
  return roll < 0.28 ? 'wolf' : roll < 0.5 ? 'villager' : null
}

/** The moment stress reaches 100 percent. It cannot wait for a turn. */
export function decideSnap(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const target = tormentors(m).at(-1) ?? ranked(m.score, m.prey)[0]!
  const blurt = blurtOf(m)
  const slip =
    blurt === null ? 'คุมตัวเองไม่อยู่แล้ว'
    : blurt === 'wolf' ? (isWolf(view.role) ? 'คุมตัวเองไม่อยู่ หลุดความจริงออกไปจนได้' : 'ประชดไปแล้วว่าเป็นหมาป่า ทั้งที่ไม่ใช่')
    : blurt === view.role ? `คุมตัวเองไม่อยู่ หลุดปากว่าเป็น${ROLE_THOUGHT[blurt]}`
    : `สติแตกแล้วก็ยังเกาะเรื่องที่โกหกไว้ว่าเป็น${ROLE_THOUGHT[blurt]}`
  return { value: { type: 'snap', target, blurt }, thought: `${nameOf(m, target)} ทำให้ทนไม่ไหวแล้ว ${slip}`, suspicion: m.score, stress: m.stress }
}

const REACTION_THOUGHT: Readonly<Record<Reaction, string>> = {
  died: 'ตื่นมาก็มีคนหายไปแล้ว ตกใจ',
  nobody_died: 'เมื่อคืนรอดกันครบ โล่งอก',
  news: 'ได้ยินแล้วตกใจ หลุดปากออกไปก่อนคิด',
  tease: 'เพื่อนพูดมาแค่นี้ ขอแซวหน่อย',
}
/** A word thrown in. It is the same for every role, since nobody thinks before a gasp. */
export function decideReaction(view: PlayerView, p: Personality, rng: Rng, what: Reaction, to: PlayerId | null): Decision<SpeechIntent> {
  return decided(think(view, p, rng), [{ type: 'react', what, to }, REACTION_THOUGHT[what]])
}

/** For the rest of the day, whoever is nearest gets it. */
function lashOut(m: Mind): Line | null {
  if (!isBroken(m) || !chance(m, 0.65)) return null
  const target = tormentors(m).at(-1) ?? pick(m.rng, m.prey)
  return [{ type: 'accuse', target, reason: grudge(m, target) }, `สติหลุดไปแล้ว พาลใส่ ${nameOf(m, target)} ก่อนเลย`]
}

/** "You went after me" is reason enough for someone who lost control. */
const grudge = (m: Mind, target: PlayerId): Reason =>
  sawWolf(m, target) ? { kind: 'seer_said', by: m.me } : reasonsAgainst(m.facts, m.me, target).findLast((r) => r.kind === 'accused_me' && r.day === m.view.day) ?? { kind: 'gut' }

/** A threat, or a claim worth making. */
function claiming(m: Mind, usual: Line): Line | null {
  const threat = threaten(m) ?? drawFire(m)
  if (threat) return threat
  return usual[0].type.startsWith('claim') ? usual : reclaim(m)
}

/** What cannot wait: a claim, a word on what everyone has just heard, or an attack that needs an answer. */
function pressing(m: Mind, usual: Line, closing = false): Line | null {
  const urgent = claiming(m, usual) ?? (closing ? null : react(m))
  if (urgent) return urgent
  const waiting = unanswered(m.facts, m.me, m.view.day)
  if (waiting.length === 0) return null
  const cry = closing ? null : plead(m)
  if (cry) return cry
  return !closing && isBickering(m, waiting) && chance(m, 0.75) ? null : answerAttack(m, waiting, closing)
}

/** Going another round with someone already answered today, while the table has something far bigger to settle. */
function isBickering(m: Mind, waiting: readonly Said[]): boolean {
  const petty = waiting.every(({ speaker, intent }) =>
    intent.type !== 'claim_result' && intent.type !== 'threaten' && intent.type !== 'snap' &&
    doneToday(m, (i) => attackedBy(i) === speaker || (i.type === 'deny' && (i.accuser === speaker || (i.also?.includes(speaker) ?? false)))) > 0,
  )
  return petty && topicsOf(m.facts, m.view.day).some((t) => t.heat >= URGENT && t.kind !== 'attack' && t.subject !== m.me && t.by !== m.me && !weighedIn(m.facts, m.me, t))
}

/**
 * How likely someone is to take up what the table is talking about. Bold people change the
 * subject more, and a small matter wears thin once a few people have had their say.
 */
function drawnBy(m: Mind, { kind, heat, subject }: Topic, isAtHand: boolean): number {
  if (kind === 'wolf_claim' || kind === 'threat' || kind === 'same_role' || kind === 'snapped' || kind === 'slipped' || kind === 'fake_seer' || kind === 'retraction' || kind === 'clearing') return 1 - 0.05 * m.p.boldness
  // A few voices settle this one. After that there is more to learn elsewhere.
  if (kind === 'seer_proved') return [1, 0.95, 0.8, 0.7][creditors(m, subject)] ?? 0.45
  if (kind === 'wolf_friend') return [0.65, 0.4, 0.15][voicesAgainst(m.facts, subject, m.view.day)] ?? 0
  const pull = heat >= URGENT ? 0.85 : heat >= 4 ? 0.7 : heat >= 2 ? 0.45 : 0.1
  const worn = Math.max(0, voicesAgainst(m.facts, subject, m.view.day) - 1) * 0.3
  return pull + (isAtHand ? 0.45 : 0) - 0.2 * m.p.boldness - worn
}

/** How often someone takes up what was only just said before turning to anything of their own. */
const HEEDS_NEWS = 0.95

/** Someone has just laid a role bare, slipped or fallen apart, and it was not aimed at me. Nobody talks past that. */
function react(m: Mind): Line | null {
  const news = m.facts.said.at(-1)
  if (m.view.day === 0 || news?.day !== m.view.day || news.speaker === m.me || !(isNews(news.intent) || news.intent.type === 'float') || strikes(news.intent, m.me) || !chance(m, HEEDS_NEWS)) return null
  const near = peopleAtHand(m.facts, m.view.day)
  for (const topic of topicsOf(m.facts, m.view.day)) {
    if (topic.subject === m.me || topic.by === m.me || !near.includes(topic.subject) || weighedIn(m.facts, m.me, topic)) continue
    const word = takeUp(m, topic)
    if (word) return word
  }
  return followUp(m, news)
}

/** Takes someone at their word for an inspection, or not, and asks whoever has just come out with a role why they said otherwise before. */
function followUp(m: Mind, { speaker, intent }: Said): Line | null {
  if (sawWolf(m, speaker)) return [{ type: 'accuse', target: speaker, reason: { kind: 'seer_said', by: m.me } }, `${nameOf(m, speaker)} จะอ้างอะไรก็ช่าง เราตรวจมาแล้ว`]
  const turncoat = intent.type === 'claim_result' && !isWolf(m.view.role) ? reasonsAgainst(m.facts, m.me, speaker).find((r) => r.kind === 'took_their_word') : undefined
  if (turncoat && !hasBacked(m, speaker) && doneToday(m, (i) => attackedBy(i) === speaker) === 0 && !m.facts.said.some((s) => s.day === m.view.day && 'reason' in s.intent && s.intent.reason.kind === 'took_their_word' && s.intent.target === speaker) && chance(m, 0.7)) {
    return [{ type: 'question', target: speaker, reason: turncoat }, `${nameOf(m, speaker)} เคยเชื่อผู้หยั่งรู้คนอื่นอยู่เลย แล้วมาบอกว่าตัวเองคือตัวจริง ต้องถาม`]
  }
  if (intent.type === 'claim_result') return intent.isWolf || intent.target === m.me || !mayBeSeer(m.facts, speaker) ? null : onClearing(m, { subject: intent.target, by: speaker })
  const reason = intent.type === 'claim_role' || intent.type === 'claim_guard' ? reasonsAgainst(m.facts, m.me, speaker).find((r) => r.kind === 'changed_story') : undefined
  return reason ? [{ type: 'question', target: speaker, reason }, `${nameOf(m, speaker)} เพิ่งเปิดบท ไม่ตรงกับที่บอกไว้ตอนแรก ขอถามก่อน`] : null
}

/** Has a say on the matter at hand, or else on the hottest one, before starting anything new. */
function joinIn(m: Mind): Line | null {
  const warning = remind(m)
  if (warning) return warning
  const open = topicsOf(m.facts, m.view.day).filter((t) => t.subject !== m.me && t.by !== m.me && !weighedIn(m.facts, m.me, t))
  // Once the main matter has had its share, someone remembers the other big one nobody has touched.
  const forgotten = open.slice(1).find((t) => t.heat >= URGENT && (voicesAgainst(m.facts, t.subject, m.view.day) === 0 || (t.kind === 'same_role' && isUnheeded(m.facts, t))))
  // Nobody talks past a wolf who has been named this very moment.
  const fresh = open.find((t) => t.kind === 'wolf_claim' && t.since === m.facts.said.length - 1)
  const unheeded = open.find((t) => t.heat >= URGENT && isUnheeded(m.facts, t))
  const near = peopleAtHand(m.facts, m.view.day)
  const atHand = open.find((t) => near.includes(t.subject)) ?? open.find((t) => near.includes(t.by))
  const topic = fresh ?? (forgotten && voicesAgainst(m.facts, open[0]!.subject, m.view.day) >= 2 && chance(m, 0.7) ? forgotten : (unheeded ?? atHand ?? open[0]))
  if (!topic || !chance(m, drawnBy(m, topic, near.includes(topic.subject)))) return null
  // Whoever has nothing to say on it turns to the next matter.
  const next = open.find((t) => t !== topic && t.heat >= URGENT)
  return takeUp(m, topic) ?? (next ? takeUp(m, next) : null)
}

function takeUp(m: Mind, topic: Topic): Line | null {
  switch (topic.kind) {
    case 'wolf_claim':
      return onWolfClaim(m, topic)
    case 'seer_proved':
      return onProof(m, topic)
    case 'fake_seer':
      return onFakeSeer(m, topic)
    case 'jester_claim':
      return onJesterClaim(m, topic)
    case 'retraction':
      return onRetraction(m, topic)
    case 'clearing':
      return onClearing(m, topic)
    case 'wolf_vote':
      return onWolfVote(m, topic)
    case 'wolf_friend':
      return onWolfFriend(m, topic)
    case 'threat':
      return onThreat(m, topic)
    case 'same_role':
      return onSameRole(m, topic)
    case 'snapped':
      return onSnap(m, topic)
    case 'slipped':
      return onSlip(m, topic)
    case 'false_claim':
      return [
        { type: 'accuse', target: topic.subject, reason: { kind: 'false_claim', about: topic.by } },
        `${nameOf(m, topic.subject)} อ้างผลตรวจผิด ต้องเอาเรื่องนี้ให้ชัด`,
      ]
    case 'role_claim':
      return onRoleClaim(m, topic)
    case 'withheld':
      return onWithheld(m, topic)
    case 'floated':
      return onFloated(m, topic)
    case 'left_word':
      return onLeftWord(m, topic)
    case 'attack':
      return onAttack(m, topic)
  }
}

const hasDisputed = (m: Mind, target: PlayerId, role: ClaimedRole) =>
  m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'dispute' && s.intent.target === target && s.intent.role === role)
/** Whether I went after this player today. An open question does not count. */
const stoodAgainst = (m: Mind, id: PlayerId) =>
  m.facts.said.some(
    (s) => s.day === m.view.day && s.speaker === m.me && strikes(s.intent, id) && !(s.intent.type === 'question' && s.intent.reason.kind === 'gut'),
  )
/** Nobody stands up for someone they went after the same day. */
const vouch = (m: Mind, target: PlayerId, why: string): Line | null =>
  stoodAgainst(m, target) || liesToMe(m, target) ? null : [{ type: 'defend', target, reason: whyTrust(m, target) }, why]
/** Being cleared by a proven seer is the best reason there is. */
function whyTrust(m: Mind, target: PlayerId): Reason {
  const seer = clearedByProven(m.facts, target)
  if (seer !== null && seer !== m.me && seer === m.trusted) return { kind: 'cleared', seer }
  const wolf = m.view.mode === 'easy' ? null : hunterOf(m.facts, target)
  const isTold = m.facts.said.some((s) => s.intent.type === 'defend' && s.intent.target === target && s.intent.reason.kind === 'hunted')
  return wolf !== null && !isTold ? { kind: 'hunted', wolf } : { kind: 'gut' }
}
/** Whether these two have already answered each other today. */
const areQuarrelling = (m: Mind, attacker: PlayerId, target: PlayerId) =>
  isAlive(m, attacker) && isAlive(m, target) && hasQuarrelled(m.facts, attacker, target, m.view.day)

/** Whether one went after the other today. */
const wentAfter = (m: Mind, a: PlayerId, b: PlayerId) =>
  m.facts.said.some((s) => s.day === m.view.day && s.speaker === a && s.intent.type !== 'vote' && strikes(s.intent, b))

/** How many people have brought up the proven seer today. */
const creditors = (m: Mind, seer: PlayerId) =>
  new Set(m.facts.said.flatMap((s) => (s.day === m.view.day && ((s.intent.type === 'credit' && s.intent.target === seer) || ('reason' in s.intent && 'seer' in s.intent.reason && s.intent.reason.seer === seer)) ? [s.speaker] : []))).size

/** Yesterday's vote proved someone right: say so, own up to having doubted it, or turn to those who stood in the way. */
function onProof(m: Mind, { subject: seer, by: wolf }: Topic): Line | null {
  // Nobody praises the real one while playing the part themselves.
  if (fakeSeers(m.facts).includes(m.me)) return null
  const [right, exposed] = [nameOf(m, seer), nameOf(m, wolf)]
  const crossed = m.facts.votes.some((v) => v.voter === m.me && v.target === seer) || stanceAgainstSeer(m.facts, m.me, seer) !== null
  const credit: Line = [{ type: 'credit', target: seer, wolf }, crossed ? `เคยไม่เชื่อ ${right} แต่เขาพูดจริง ต้องยอมรับ` : `${right} ชี้ ${exposed} ถูกจริง คนนี้คือผู้หยั่งรู้ตัวจริง`]
  const spoken = creditors(m, seer)
  if (spoken === 0 || (crossed && chance(m, 0.5))) return credit
  const against = (id: PlayerId) => reasonsAgainst(m.facts, m.me, id).find((r) => r.kind === 'voted_seer' || r.kind === 'doubted_seer')
  const suspect = ranked(m.score, m.others).find((id) => m.score[id]! > -50 && against(id) !== undefined && voicesAgainst(m.facts, id, m.view.day) < 4)
  if (suspect !== undefined && chance(m, 0.8)) {
    return [{ type: 'accuse', target: suspect, reason: against(suspect)! }, `${right} พูดจริง แล้ว ${nameOf(m, suspect)} ไปขวางทำไม ต้องถาม`]
  }
  return spoken < 3 ? credit : null
}

/** Someone claims to be the seer after another was proven right. It is a lie, and maybe a lure. */
function onFakeSeer(m: Mind, { subject, by: seer }: Topic): Line | null {
  // They may have dropped the story since.
  if (m.trusted !== seer || m.facts.held.get(subject)?.role !== 'seer') return null
  const [fake, real] = [nameOf(m, subject), nameOf(m, seer)]
  // Someone who lies about the role and was still found to be no wolf can only want the votes.
  const lure = clearedByProven(m.facts, subject) !== null && m.view.role !== 'jester' ? 0.6 : 0.1 + jesterRisk(m, subject) * 0.2
  if (warnings(m, subject) < 2 && chance(m, lure)) return warn(m, subject)
  return [{ type: 'accuse', target: subject, reason: { kind: 'fake_seer', seer } }, `${real} พิสูจน์แล้วว่าเป็นผู้หยั่งรู้ ${fake} โกหกแน่`]
}

/** Someone admits their role was made up: hold it against them, or stand by whoever held it all along. */
function onRetraction(m: Mind, { subject }: Topic): Line | null {
  const role = m.facts.retracted.get(subject)
  if (!role || m.facts.held.get(subject)?.role !== 'villager') return null
  const [holder, ...rest] = holdersOf(m.facts, role)
  const real = holder !== undefined && rest.length === 0 && holder !== m.me ? holder : null
  const relief = real !== null && chance(m, 0.3) ? vouch(m, real, `${nameOf(m, subject)} ถอยแล้ว ${nameOf(m, real)} น่าจะเป็น${ROLE_THOUGHT[role]}ตัวจริง`) : null
  return relief ?? [{ type: 'accuse', target: subject, reason: { kind: 'retracted', role } }, `${nameOf(m, subject)} ยอมรับเองว่าโกหกเรื่องบท ต้องระวัง`]
}

/** Someone voted the way a wolf did while everyone else was voting that wolf out. */
function onWolfVote(m: Mind, { subject, by: wolf }: Topic): Line | null {
  const reason = reasonsAgainst(m.facts, m.me, subject).find((r) => r.kind === 'voted_with_wolf')
  if (!reason || m.score[subject]! < -50) return null
  return [{ type: 'accuse', target: subject, reason }, `เมื่อวาน ${nameOf(m, subject)} โหวตเหมือน ${nameOf(m, wolf)} ที่เป็นหมาป่า ต้องถาม`]
}

/** Yesterday's wolf had a friend at the table. Surely they knew something. */
function onWolfFriend(m: Mind, { subject, by: wolf }: Topic): Line | null {
  const reason = reasonsAgainst(m.facts, m.me, subject).find((r) => r.kind === 'friend_was_wolf')
  if (!reason || m.score[subject]! < -50) return null
  return [{ type: chance(m, 0.6) ? 'question' : 'accuse', target: subject, reason }, `${nameOf(m, wolf)} เป็นหมาป่า ${nameOf(m, subject)} เป็นเพื่อนกันน่าจะรู้อะไรบ้าง`]
}

/** An inspection speaks for someone the table was after: let them go, or doubt whoever says so. */
function onClearing(m: Mind, { subject, by }: Pick<Topic, 'subject' | 'by'>): Line | null {
  const [name, seer] = [nameOf(m, subject), nameOf(m, by)]
  const doubted = stanceOn(m.facts, m.me, by, m.view.day) === 'against' || m.facts.held.get(m.me)?.role === 'seer'
  const believes = by === m.trusted || (!doubted && m.score[by]! < 1.6 + m.rng() && !(isWolf(m.view.role) && chance(m, 0.5)))
  // Two people have repeated it by now. The third thinks of something else to say.
  const told = new Set(m.facts.said.flatMap((s) => (s.day === m.view.day && s.intent.type === 'defend' && s.intent.reason.kind === 'cleared' && s.intent.target === subject ? [s.speaker] : []))).size
  // Nor does anybody need letting go who has gone already.
  if (believes && (told >= 2 || !isAlive(m, subject))) return null
  if (believes) return [{ type: 'defend', target: subject, reason: { kind: 'cleared', seer: by } }, `${seer} ตรวจ ${name} แล้วว่าไม่ใช่ ปล่อย ${name} ไปก่อน`]
  if (by !== m.trusted && !hasDisputed(m, by, 'seer')) return [{ type: 'dispute', target: by, role: 'seer' }, `${seer} บอกว่า ${name} ไม่ใช่หมาป่า แต่เราไม่เชื่อว่าเป็นผู้หยั่งรู้จริง`]
  return null
}

/** Speaks up before the table votes a self-declared jester out. Even someone who joined in may remember what that would mean. */
function remind(m: Mind): Line | null {
  const danger = lureToday(m)
  return danger !== null && chance(m, stoodAgainst(m, danger) ? 0.35 : m.view.mode === 'hard' ? 0.85 : 0.65) ? warn(m, danger) : null
}

/** Someone the table is after who says they are the jester, unless a seer has named them. Two reminders are enough. */
function lureToday(m: Mind): PlayerId | null {
  const { said, standing, held } = m.facts
  // Whoever claims the role themself has nothing to warn about.
  if (m.view.role === 'jester' || held.get(m.me)?.role === 'jester') return null
  const tally = tallyOf(m)
  const reminded = (id: PlayerId) => said.filter((s) => s.day === m.view.day && s.intent.type === 'warn' && s.intent.target === id)
  const found = m.others.find(
    (id) =>
      held.get(id)?.role === 'jester' && (voicesAgainst(m.facts, id, m.view.day) >= 2 || (tally.get(id) ?? 0) >= 2) &&
      !standing.some((c) => c.isWolf && c.target === id && mayBeSeer(m.facts, c.speaker)) &&
      reminded(id).length < 2 && !reminded(id).some((s) => s.speaker === m.me),
  )
  return found ?? null
}

const warnings = (m: Mind, id: PlayerId) => new Set(m.facts.said.flatMap((s) => (s.intent.type === 'warn' && s.intent.target === id ? [s.speaker] : []))).size
const warn = (m: Mind, target: PlayerId): Line => [{ type: 'warn', target }, `${nameOf(m, target)} อาจเป็นตัวตลก ถ้าโหวตออกก็แพ้กันหมด`]

/** Someone says they are the jester: a wolf's trick, or a reason to keep them in. */
function onJesterClaim(m: Mind, { subject }: Topic): Line | null {
  const doubt = 0.2 + m.p.paranoia * 0.4 + (m.score[subject]! > 2 ? 0.2 : 0)
  if (!isWolf(m.view.role) && !hasDisputed(m, subject, 'jester') && chance(m, doubt)) {
    return [{ type: 'dispute', target: subject, role: 'jester' }, `${nameOf(m, subject)} อาจอ้างเป็นตัวตลกให้คนไม่กล้าโหวต`]
  }
  return m.view.role === 'jester' || warnings(m, subject) >= 3 ? null : warn(m, subject)
}

/** Someone named a wolf: believe it, doubt it, or put it to the one who was named. */
function onWolfClaim(m: Mind, { subject, by }: Topic): Line | null {
  const [named, claimant] = [nameOf(m, subject), nameOf(m, by)]
  if (m.facts.held.get(m.me)?.role === 'seer') return null
  const reason: Reason = { kind: 'seer_said', by }
  // Standing by one seer rules out taking a rival's word against them.
  const backed = (id: PlayerId) => stanceOn(m.facts, m.me, id, m.view.day) === 'for'
  const doubted = m.facts.standing.some((c) => c.speaker === by && c.target === m.me && c.isWolf) || stanceOn(m.facts, m.me, by, m.view.day) === 'against' || backed(subject) || [...m.facts.seerClaimers].some((id) => id !== by && backed(id))
  const believes = by === m.trusted || (!doubted && ((m.facts.notWolf.has(by) && chance(m, 0.85)) || m.score[subject]! + 0.4 > m.score[by]!))
  if (believes && m.score[subject]! > -50) {
    if (areQuarrelling(m, by, subject) && chance(m, 0.4)) return [{ type: 'side', with: by, against: subject }, `เชื่อผลตรวจของ ${claimant} มากกว่าคำแก้ตัวของ ${named}`]
    if (chance(m, 0.3)) return [{ type: 'question', target: subject, reason }, `${claimant} บอกว่า ${named} เป็นหมาป่า ต้องให้ ${named} ตอบ`]
    return [{ type: 'accuse', target: subject, reason }, `${claimant} ตรวจเจอ ${named} เรื่องนี้ใหญ่กว่าเรื่องอื่น`]
  }
  if (!isAlive(m, by)) return vouch(m, subject, `ไม่เชื่อผลตรวจของ ${claimant} คิดว่า ${named} ไม่ใช่`)
  if (!hasDisputed(m, by, 'seer') && !rightAbout(m.view, m.facts, by) && stanceOn(m.facts, m.me, by, m.view.day) !== 'for' && chance(m, 0.7)) return [{ type: 'dispute', target: by, role: 'seer' }, `ไม่เชื่อว่า ${claimant} เป็นผู้หยั่งรู้จริง`]
  if (areQuarrelling(m, by, subject)) return [{ type: 'side', with: subject, against: by }, `เชื่อ ${named} มากกว่าผลตรวจของ ${claimant}`]
  return vouch(m, subject, `ไม่เชื่อผลตรวจของ ${claimant} คิดว่า ${named} ไม่ใช่`)
}

/** Someone calls themself the cub: call the bluff, or take them at their word. */
function onThreat(m: Mind, { subject, by }: Topic): Line | null {
  const name = nameOf(m, subject)
  if (subject === m.friend || m.view.pack?.includes(subject)) return callItABluff(m, subject)
  if (!hasDisputed(m, subject, 'cub') && chance(m, 0.35 + m.p.boldness * 0.25)) {
    return [{ type: 'dispute', target: subject, role: 'cub' }, `${name} ขู่ให้กลัวมากกว่า ไม่น่าใช่ลูกหมาป่าจริง`]
  }
  // A seer who has reported them already goes by that, whatever they say about themselves now.
  const reason: Reason = sawWolf(m, subject) ? { kind: 'seer_said', by: m.me } : { kind: 'claimed_cub' }
  return [{ type: 'accuse', target: subject, reason }, `${name} บอกเองว่าเป็นหมาป่า จะขู่ลาก ${nameOf(m, by)} ก็ช่าง`]
}

/** How much worse it looks to claim a role after someone else has than to be the first. */
const CAME_SECOND = 0.7

/** Two players claim one role: back one, doubt one, demand proof, or lose track of it all. */
function onSameRole(m: Mind, { subject, by }: Topic): Line | null {
  const role = m.facts.held.get(subject)?.role
  // One of them may have left or backed down since.
  if (!role || m.facts.held.get(by)?.role !== role || !isAlive(m, subject) || !isAlive(m, by)) return null
  const seen = [subject, by].find((id) => sawWolf(m, id))
  if (seen !== undefined) return [{ type: 'accuse', target: seen, reason: { kind: 'seer_said', by: m.me } }, `${nameOf(m, seen)} จะอ้างบทอะไรก็ช่าง เราตรวจมาแล้ว`]
  // With nothing solid to go on, people split over whom to believe.
  const [first, second] = saidFirst(m.facts, subject, by) ? [subject, by] : [by, subject]
  const lean = (m.rng() - 0.5) * 2.4 + (subject === second ? CAME_SECOND : -CAME_SECOND)
  // Whoever has already spoken for or against one of them today stands by it.
  const stood = (id: PlayerId) => (role === 'seer' ? stanceOn(m.facts, m.me, id, m.view.day) : null)
  const settled =
    m.facts.discredited.has(by) || stood(by) === 'against' || stood(subject) === 'for' ? [by, subject]
    : m.facts.discredited.has(subject) || stood(subject) === 'against' || stood(by) === 'for' ? [subject, by]
    : null
  const [fake, real] = (settled ?? (m.score[subject]! + lean > m.score[by]! ? [subject, by] : [by, subject])) as [PlayerId, PlayerId]
  const [doubted, believed] = [nameOf(m, fake), nameOf(m, real)]
  const what = ROLE_THOUGHT[role]
  const reason: Reason = { kind: 'same_role', role, with: real }
  const roll = m.rng()
  if (roll < 0.42 && (wentAfter(m, real, fake) || wentAfter(m, fake, real))) {
    return [{ type: 'side', with: real, against: fake }, `${what}มีคนเดียว เราว่า ${believed} จริงกว่า ${doubted}`]
  }
  if (roll < 0.62) return [{ type: 'accuse', target: fake, reason }, `${what}ซ้ำกันสองคน เราว่า ${doubted} ปลอม`]
  if (roll < 0.84) {
    // Whoever waited until someone else had said it has the most to explain.
    const asked = settled ? fake : chance(m, 0.92) ? second : first
    return [{ type: 'question', target: asked, reason: { kind: 'same_role', role, with: asked === fake ? real : fake } }, `${what}ซ้ำกัน ${asked === second ? `${nameOf(m, asked)} มาทีหลัง ต้องอธิบาย` : `ต้องให้ ${nameOf(m, asked)} พิสูจน์`}`]
  }
  if (roll < 0.93 && !hasDisputed(m, fake, role)) return [{ type: 'dispute', target: fake, role }, `ไม่เชื่อว่า ${doubted} เป็น${what}ตัวจริง`]
  return [{ type: 'remark' }, `งงไปหมดแล้วว่าใครเป็น${what}ตัวจริง`]
}

/** Someone fell apart: calm them down, or take it for guilt. */
function onSnap(m: Mind, { subject }: Topic): Line | null {
  const name = nameOf(m, subject)
  const reason = reasonsAgainst(m.facts, m.me, subject).findLast((r) => (r.kind === 'snapped' || r.kind === 'blurted_wolf') && r.day === m.view.day)
  if (!reason) return null
  const cold = 0.2 + m.p.paranoia * 0.35 + (reason.kind === 'blurted_wolf' ? 0.2 : 0) + (isWolf(m.view.role) ? 0.1 : 0)
  if (chance(m, cold)) {
    return [{ type: 'accuse', target: subject, reason }, reason.kind === 'blurted_wolf' ? `${name} หลุดปากเองว่าเป็นหมาป่า จะปล่อยผ่านได้ไง` : `${name} โวยวายขนาดนี้ ต้องมีอะไรปิดอยู่`]
  }
  return vouch(m, subject, `${name} ไม่ไหวแล้ว ให้พักก่อนดีกว่า`) ?? [{ type: 'remark' }, `${name} สติแตกไปแล้ว ไม่รู้จะพูดอะไรดี`]
}

/** Something slipped out. The sharp catch it, and the slow let it pass. */
function onSlip(m: Mind, { subject }: Topic): Line | null {
  const reason = reasonsAgainst(m.facts, m.me, subject).findLast((r) => r.kind === 'slipped' && r.day === m.view.day)
  if (!reason || m.view.pack?.includes(subject) || letGo(m, subject) || !chance(m, 0.4 + m.p.wit * 0.6)) return null
  const name = nameOf(m, subject)
  return chance(m, subject === m.friend ? 0.9 : 0.45)
    ? [{ type: 'question', target: subject, reason }, `${name} หลุดปากอะไรแปลกๆ ออกมา ต้องให้อธิบาย`]
    : [{ type: 'accuse', target: subject, reason }, `${name} หลุดปากแล้ว คนไม่มีอะไรไม่พูดแบบนั้น`]
}

const SLIPS: readonly Slip[] = ['we', 'plan', 'lost_track']
/** Under fire, the slow say more than they meant to. A wolf has more to give away. */
function fumble(m: Mind, line: Line): Line {
  const [intent] = line
  if (intent.type !== 'deny' || intent.accuser === null || intent.clearedBy !== undefined || hasConfessed(m.facts, m.me) || intent.stung) return line
  if (m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'deny' && s.intent.slip)) return line
  // Whoever blew up at them is in no state to press anyone.
  if (m.facts.said.findLast((s) => s.speaker === intent.accuser)?.intent.type === 'snap') return line
  const acting = m.view.role === 'jester' && isSharp(m)
  // One question alone rattles nobody. It takes a few people at once.
  const isCrowded = new Set(accusedToday(m)).size > 1
  const careless = isCrowded ? Math.max(0, 0.65 - m.p.wit) * (0.08 + m.stress * 0.45) * (isWolf(m.view.role) ? 1.5 : 1) : 0
  if (!chance(m, acting ? (m.view.mode === 'hard' ? 0.08 : 0.15) : careless)) return line
  const why = acting ? 'แกล้งหลุดปากให้เหมือนหมาป่ามือใหม่ คนจะได้โหวตเรา' : isWolf(m.view.role) ? 'โดนจี้จนเผลอหลุดปาก แย่แล้ว ใครจับได้ไหมเนี่ย' : 'โดนจี้จนลน พูดอะไรออกไปก็ไม่รู้'
  return [{ ...intent, slip: pick(m.rng, SLIPS) }, why]
}

/** What the votes and deaths add up to, for anyone who counts. */
function deductionsOf(m: Mind): Deduction[] {
  const { mode, events, day } = m.view
  const { caught, dragged, alive } = m.facts
  const left = ROLE_SETS[mode].filter(isWolf).length - caught.size
  const quiet = events.some((e) => e.type === 'dawn' && e.died === null && e.day === day)
  return [
    ...(alive.length - 2 <= left * 2 ? ['last_chance' as const] : []),
    ...(mode === 'hard' && dragged.size > 0 && left > 0 ? ['cub_gone' as const] : []),
    ...(mode === 'hard' && dragged.size === 0 && caught.size > 0 ? ['cub_left' as const] : []),
    // With somebody saying it was them, there is nobody unknown to thank.
    ...(quiet && holdersOf(m.facts, 'bodyguard').length === 0 ? ['guard_spent' as const] : []),
  ]
}
const WORKED_OUT: Readonly<Record<Deduction, string>> = {
  cub_left: 'โหวตหมาป่าออกไปแล้วไม่มีใครโดนลาก ตัวที่เหลือต้องเป็นลูกหมาป่า',
  cub_gone: 'ลูกหมาป่าออกไปแล้ว เหลือหมาป่าตัวเดียวที่ลากใครไม่ได้',
  guard_spent: 'มีคืนที่ไม่มีใครตาย บอดี้การ์ดใช้ครั้งที่กันได้ฟรีไปแล้ว',
  last_chance: 'นับคนแล้ว โหวตพลาดอีกครั้งเดียวก็จบ',
}
/** Says out loud what can be worked out, once, before anyone else has. */
function deduce(m: Mind): Line | null {
  if (!isSharp(m)) return null
  const told = new Set(m.facts.said.flatMap((s) => (s.intent.type === 'remark' && s.intent.note ? [s.intent.note] : [])))
  const note = deductionsOf(m).find((n) => !told.has(n))
  const [hot] = topicsOf(m.facts, m.view.day)
  const pressed = hot !== undefined && hot.heat >= URGENT && hot.subject !== m.me && !weighedIn(m.facts, m.me, hot)
  // It makes a good first word of the day, and an odd one in the middle of somebody else's quarrel.
  const isOpening = peopleAtHand(m.facts, m.view.day).length === 0
  if (note === undefined || (pressed && hot.kind === 'wolf_claim') || !chance(m, pressed ? 0.1 : isOpening ? 0.8 : 0.2)) return null
  return [{ type: 'remark', note }, isWolf(m.view.role) ? `${WORKED_OUT[note]} พูดให้ดูเหมือนช่วยคิด` : WORKED_OUT[note]]
}

/** What a link in a story is worth: how much more often it is true of a wolf than of anyone else, in games of ours. */
const LINKS: Readonly<Partial<Record<Reason['kind'], number>>> = {
  false_claim: 5, cleared_by_wolf: 5, took_their_word: 3, double_act: 3, changed_story: 3, mismatch: 2.5, switched: 2.5, victim_voted: 2, victim_suspected: 2, voted_with_wolf: 1.5, followed: 1.5, defended_wolf: 1, slipped: 1,
}
/** The wolves had every reason to be rid of a seer who had just voted for one of them. */
const SEERS_LAST_VOTE = 4
const worthOf = (m: Mind, r: Reason): number => (r.kind === 'victim_voted' && m.facts.claims.some((c) => c.speaker === r.victim) ? SEERS_LAST_VOTE : (LINKS[r.kind] ?? 0))
/** One of them has to be strong, and together they must come to this. */
const STORY = { best: 2.5, all: 4.5, most: 3 }
/** It takes a clear head, though not the sharpest of all. */
const JOINS_UP = 0.5
const TELLS_STORY = { village: 0.8, wolf: 0.75 }
/** So many of these a day, and no more, or nobody would listen any longer. */
const STORIES_A_DAY = 2
const linksTo = (m: Mind, id: PlayerId): Reason[] => {
  const kinds = new Set<Reason['kind']>()
  return reasonsAgainst(m.facts, m.me, id)
    .filter((r) => LINKS[r.kind] !== undefined && !isOwnWork(m, r) && (r.kind !== 'double_act' || isSharp(m)))
    // What the whole table has been over already joins nothing up.
    .filter((r) => voicesFor(m, pointOf(m.facts, { type: 'accuse', target: id, reason: r }) ?? '').length < ENOUGH)
    .sort((a, b) => worthOf(m, b) - worthOf(m, a))
    .filter((r) => !kinds.has(r.kind) && kinds.add(r.kind) !== undefined)
    .slice(0, STORY.most)
}
/** The sharp put together what everyone has seen and nobody has joined up. A wolf does it to somebody else, with things just as true. */
function connect(m: Mind): Line | null {
  const { view, facts } = m
  if (view.mode === 'easy' || view.day < 2 || m.p.wit < JOINS_UP || view.role === 'jester' || hasConfessed(facts, m.me)) return null
  // Whoever has told of a wolf they saw needs no other story, and somebody who owns up needs no working out.
  if (m.others.some((id) => sawWolf(m, id) || hasConfessed(facts, id))) return null
  // With a jester about to go, there are more pressing things to say.
  if ([...facts.jesterClaimers].some((id) => isAlive(m, id) && voicesAgainst(facts, id, view.day) + (tallyOf(m).get(id) ?? 0) >= 2)) return null
  const told = facts.said.filter((s) => s.intent.type === 'accuse' && s.intent.links)
  if (told.filter((s) => s.day === view.day).length >= STORIES_A_DAY || told.some((s) => s.speaker === m.me && s.day === view.day)) return null
  const worth = (links: readonly Reason[]) => links.reduce((sum, r) => sum + worthOf(m, r), 0)
  const marks = m.prey.filter((id) => {
    if (id === m.friend || facts.jesterClaimers.has(id) || hasBacked(m, id) || hasCleared(m, id) || m.score[id]! < -50 || told.some((s) => 'target' in s.intent && s.intent.target === id && s.day === view.day)) return false
    const links = linksTo(m, id)
    return links.length >= 2 && worthOf(m, links[0]!) >= STORY.best && worth(links) >= STORY.all
  })
  if (marks.length === 0) return null
  const wolf = isWolf(view.role)
  // A death the pack arranged is worth more said on its own, and said first.
  const frame = wolf && isSharp(m) ? frameLaid(facts, view) : null
  if (frame !== null && pushOn(facts, view.day, frame.onto) === null) return null
  const target = wolf ? best(m, marks, (id) => worth(linksTo(m, id)) + heatOn(m, id)) : ranked(m.score, m.others)[0]!
  // Whoever has somebody worse in mind does not waste a story on another.
  if (!marks.includes(target) || !chance(m, wolf ? TELLS_STORY.wolf : TELLS_STORY.village)) return null
  const [reason, ...links] = linksTo(m, target)
  return [
    { type: 'accuse', target, reason: reason!, links },
    wolf ? `ทุกข้อเป็นเรื่องจริงทั้งนั้น แค่เอามาต่อให้มันชี้ไปที่ ${nameOf(m, target)} คนก็เชื่อแล้ว` : `ทีละเรื่องดูไม่มีอะไร แต่พอเอามาต่อกัน ทุกอย่างชี้ไปที่ ${nameOf(m, target)}`,
  ]
}

/** What makes people say that a save sounds wrong: knowing whom the pack went for, and a suspicious mind. */
const ODD = { wolf: 0.3, slow: 0.5, villager: 0.05, paranoia: 0.12 }
/** Someone says whom they saved last night. A wolf knows whether that is true, and must not show it. */
function wonderAtSave(m: Mind, guard: PlayerId): Line | null {
  const { day, role, lastAttack, mode } = m.view
  const told = m.facts.said.findLast((s) => s.day === day && s.speaker === guard && s.intent.type === 'claim_guard')?.intent
  if (mode === 'easy' || told?.type !== 'claim_guard' || told.night !== day || told.target === m.me || told.target === guard || m.view.pack?.includes(guard)) return null
  if (doubtersOfSave(m.facts, guard, day).includes(m.me) || hasBacked(m, guard)) return null
  const [name, saved] = [nameOf(m, guard), nameOf(m, told.target)]
  const reason: Reason = { kind: 'odd_save', day, whom: told.target }
  if (!isWolf(role)) {
    if (isSharp(m) || !isRattled(m, ODD.villager + m.p.paranoia * ODD.paranoia)) return null
    return [{ type: 'question', target: guard, reason }, `หมาป่าจะไปตี ${saved} ทำไม ฟังแล้วแปลกๆ`]
  }
  if (lastAttack === undefined || lastAttack === null || told.target === lastAttack) return null
  const real = nameOf(m, lastAttack)
  if (m.p.wit < CUNNING && isRattled(m, ODD.wolf + (SHARP - m.p.wit) * ODD.slow)) {
    return [{ type: chance(m, 0.5) ? 'question' : 'accuse', target: guard, reason }, `เมื่อคืนเราตี ${real} ต่างหาก ${name} โกหกชัดๆ ต้องทักให้คนอื่นรู้`, { move: 'bite', with: guard }]
  }
  if (!isSharp(m)) return null
  const word = vouch(m, guard, '')
  return word && [word[0], `เมื่อคืนเราตี ${real} ไม่ใช่ ${saved} ${name} จงใจพูดผิด รอดูว่าใครจะทัก ถ้าทักก็เท่ากับบอกว่าเรารู้ แกล้งเชื่อไปเลย`, { move: 'smell', with: guard }]
}

function onRoleClaim(m: Mind, { subject }: Topic): Line | null {
  const role = m.facts.story.get(subject)
  if (!role || m.facts.discredited.has(subject)) return null
  const odd = wonderAtSave(m, subject)
  if (odd) return odd
  // Better to let them talk for now.
  if (thiefOf(m) === subject && m.view.mode === 'hard' && isSharp(m)) return null
  if (liesToMe(m, subject)) return hasDisputed(m, subject, role) || !chance(m, 0.6) ? null : [{ type: 'dispute', target: subject, role }, `${nameOf(m, subject)} อ้างบทของเรา รู้ว่าโกหก แต่ยังไม่อยากเปิดตัว ขอทักไว้ก่อน`]
  const doubt = 0.1 + m.p.paranoia * 0.3 + (role === 'seer' && m.facts.seerClaimers.size > 1 ? 0.35 : 0) + (m.score[subject]! > 2 ? 0.2 : 0)
  if (m.score[subject]! > -50 && !(role === 'seer' && rightAbout(m.view, m.facts, subject)) && !hasDisputed(m, subject, role) && chance(m, doubt)) {
    return [{ type: 'dispute', target: subject, role }, `${nameOf(m, subject)} เพิ่งอ้างบท ยังไม่อยากเชื่อง่ายๆ`]
  }
  return chance(m, 0.6) ? vouch(m, subject, `${nameOf(m, subject)} กล้าเปิดตัว น่าจะเชื่อได้`) : null
}

/** How often a sharp villager explains why the wolves may have left a seer alone. */
const EXPLAINS = 0.7
/** The question is answered while people still have it in mind. */
const STILL_FRESH = 8
/** A seer who is still alive proves nothing: the wolves may want exactly this. It is worth saying once. */
function seeThrough(m: Mind, seer: PlayerId): Line | null {
  if (!isSharp(m) || isWolf(m.view.role)) return null
  const today = m.facts.said.filter((s) => s.day === m.view.day && 'reason' in s.intent && s.intent.reason.kind === 'still_alive' && s.intent.target === seer)
  const charge = today.findLast((s) => s.intent.type !== 'defend')
  if (charge === undefined || !('reason' in charge.intent) || charge.intent.reason.kind !== 'still_alive' || m.facts.said.length - m.facts.said.indexOf(charge) > STILL_FRESH) return null
  // One answer to each question is enough, and nobody gives theirs twice.
  const explained = today.filter((s) => s.intent.type === 'defend')
  if (explained.length * 2 >= today.length || explained.some((s) => s.speaker === m.me) || !mayBeSeer(m.facts, seer)) return null
  if (charge.speaker === m.me || stoodAgainst(m, seer) || liesToMe(m, seer) || isFakeToMe(m, seer) || stanceAgainstSeer(m.facts, m.me, seer) !== null) return null
  // Without a bodyguard the pack had no reason to wait, and another seer's word weighs more than a guess.
  if (guardIsGone(m.facts) || m.facts.standing.some((c) => c.target === seer && c.isWolf && mayBeSeer(m.facts, c.speaker)) || !chance(m, EXPLAINS)) return null
  return [{ type: 'defend', target: seer, reason: charge.intent.reason }, `หมาป่าอาจจงใจเว้น ${nameOf(m, seer)} ไว้ ให้เราไล่ออกเอง ไม่หลงกลหรอก`]
}

/** Why a seer is still here comes before most other talk: the pack left them there for that, and it needs an answer. */
function aboutTheSpared(m: Mind): Line | null {
  if (isWolf(m.view.role)) return wonderWhy(m)
  const doubted = m.facts.said.findLast((s) => s.day === m.view.day && 'reason' in s.intent && s.intent.reason.kind === 'still_alive' && s.intent.type !== 'defend')?.intent
  return doubted !== undefined && 'target' in doubted && isAlive(m, doubted.target) && doubted.target !== m.me ? seeThrough(m, doubted.target) : null
}

/** Called a fake seer by me today, so I will not be seen taking their side over something else. */
const isFakeToMe = (m: Mind, id: PlayerId) => stanceOn(m.facts, m.me, id, m.view.day) === 'against'

function onAttack(m: Mind, { subject, by }: Topic): Line | null {
  const [named, attacker] = [nameOf(m, subject), nameOf(m, by)]
  const trick = seeThrough(m, subject)
  if (trick) return trick
  const rank = ranked(m.score, m.others).indexOf(subject)
  if (areQuarrelling(m, by, subject) && by !== subject && chance(m, 0.5)) {
    const [against, friend] = m.score[by]! > m.score[subject]! ? [by, subject] : [subject, by]
    if (!isFakeToMe(m, friend)) return [{ type: 'side', with: friend, against }, `${attacker} กับ ${named} เถียงกัน เราไม่ไว้ใจ ${nameOf(m, against)} มากกว่า`]
  }
  if (rank < m.others.length / 2) {
    const reason = reasonFor(m, subject)
    // They have said whom they suspect already.
    if (reason.kind === 'gut' && hasNamedAnyone(m, subject)) return null
    // Without anything of one's own to add, asking is fairer than piling on.
    return reason.kind === 'gut'
      ? [{ type: 'question', target: subject, reason }, `${attacker} ว่า ${named} อยู่ อยากฟัง ${named} พูด`]
      : [{ type: 'accuse', target: subject, reason }, `${attacker} ว่า ${named} เราก็สงสัยเหมือนกัน`]
  }
  return vouch(m, subject, `${attacker} ว่า ${named} แต่เราว่า ${named} ไม่น่าใช่`)
}

/** Counts how often I already did this today. */
const doneToday = (m: Mind, test: (intent: SpeechIntent) => boolean) =>
  m.facts.said.filter((s) => s.day === m.view.day && s.speaker === m.me && test(s.intent)).length

/** What may be thrown at someone who has just fallen apart: the outburst itself, or the role that slipped out. */
const OF_AN_OUTBURST: readonly Reason['kind'][] = ['snapped', 'blurted_wolf', 'claimed_cub', 'same_role', 'late_claim', 'fake_seer', 'changed_story', 'retracted', 'seer_said']

/** Hits back with something the attacker did, or answers the point. */
function answerAttack(m: Mind, waiting: readonly Said[], closing: boolean): Line {
  const { speaker: attacker, intent: attack } = waiting.at(-1)!
  const pushed = answerPush(m, waiting.at(-1)!) ?? answerTrick(m, waiting.at(-1)!)
  if (pushed) return pushed
  const name = nameOf(m, attacker)
  // A vote cast in tears is part of the outburst.
  const isBeside = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === attacker && s.intent.type !== 'vote')?.intent.type === 'snap'
  // "You accused me" is only worth saying about another day. Today everyone just heard it.
  const ammunition = reasonsAgainst(m.facts, m.me, attacker).filter((r) => (r.kind !== 'accused_me' || r.day < m.view.day) && (!isBeside || OF_AN_OUTBURST.includes(r.kind)))
  const answered = doneToday(m, (i) => i.type === 'deny' && (i.accuser === attacker || (i.also?.includes(attacker) ?? false)))
  // Everyone wants to hear how a seer has lived through the night. Dodging it would look like an answer.
  if (answered === 0 && 'reason' in attack && attack.reason.kind === 'still_alive') return [{ type: 'deny', accuser: attacker }, `${name} ถามว่าทำไมเรายังไม่ตาย ต้องตอบให้ชัดก่อน`]
  const temper = 0.2 + m.p.boldness * 0.25 + answered * 0.2 + m.stress * 0.35
  // One counterattack cannot answer several people, and a closing word should not start a new fight.
  if (waiting.length === 1 && !closing && ammunition.length > 0 && chance(m, temper)) return [{ type: 'accuse', target: attacker, reason: reasonFrom(m, ammunition, attacker) }, remembering(m, attacker, `${name} มาว่าเราก่อน ต้องสวนกลับ`)]
  if (waiting.length > 1 || clearedByProven(m.facts, m.me) !== null) return denyAll(m, waiting)
  return [{ type: 'deny', accuser: attacker }, answered > 0 ? `${name} ยังไม่เลิก ต้องเถียงให้จบ` : remembering(m, attacker, `${name} เล่นงานเรา ปล่อยไว้ไม่ได้`)]
}

/** Whether a line speaks up for this player. */
const isFor = ({ intent }: Said, id: PlayerId) => speaksFor(intent, id)
/** Where today I last spoke about this player, if that was to stand up for them. Otherwise -1. */
function letGoAt(m: Mind, id: PlayerId): number {
  const last = m.facts.said.findLastIndex(
    ({ day, speaker, intent }) =>
      day === m.view.day && speaker === m.me && intent.type !== 'vote' && intent.type !== 'plead' && (('target' in intent && intent.target === id) || (intent.type === 'side' && (intent.with === id || intent.against === id))),
  )
  return last >= 0 && isFor(m.facts.said[last]!, id) ? last : -1
}
const letGo = (m: Mind, id: PlayerId) => letGoAt(m, id) >= 0
/** What keeps me from voting for someone I just spoke up for. Little is left of it once something big has come out about them. */
function loyalty(m: Mind, id: PlayerId): number {
  const at = letGoAt(m, id)
  if (at < 0) return hasForgiven(m, id) ? FORGIVEN : 0
  // A friend's own outburst or story is no reason to drop them. Only an inspection is.
  const news = m.facts.said.slice(at + 1).some(({ speaker, intent }) => (intent.type === 'claim_result' && intent.target === id) || (speaker === id && id !== m.friend && (intent.type === 'snap' || claimedIn(intent) !== null)))
  // The sharp weigh everything they know against a friend more heavily, and their word all the same.
  return news ? 1 : 4 * Math.max(1, 0.5 + m.p.wit)
}

/** Whether I gave my word for them today and nothing big has come out since. */
const isBound = (m: Mind, id: PlayerId) => loyalty(m, id) > 1

/** What I last held against `target` today, to repeat when their answer does not convince me. */
function myPointAgainst(m: Mind, target: PlayerId): Reason | null {
  const last = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === m.me && attackedBy(s.intent) === target)?.intent
  if (last === undefined || letGo(m, target)) return null
  if (last.type === 'claim_result') return mayBeSeer(m.facts, m.me) ? { kind: 'seer_said', by: m.me } : null
  // Whoever was asked about a name has said what there is to say to it.
  if (!('reason' in last) || (last.reason.kind === 'meant_you' && last.reason.about !== null) || last.reason.kind === 'misquote' || last.reason.kind === 'choose' || last.reason.kind === 'chose' || last.reason.kind === 'sounding' || last.reason.kind === 'how_saved') return null
  // Nor in blaming someone for a side I have taken myself since.
  const side = sideTaken(last.reason)
  if (side !== null && believesIn(m.facts, m.me, side, m.view.day)) return null
  // No point in pressing on with the word of a seer they have since turned against.
  const isDropped = last.reason.kind === 'seer_said' && (m.facts.held.get(last.reason.by)?.role !== 'seer' || stanceOn(m.facts, m.me, last.reason.by, m.view.day) === 'against')
  return isDropped || (last.reason.kind === 'cleared' && m.facts.held.get(last.reason.seer)?.role !== 'seer') ? null : last.reason
}

function judgeAnswer(m: Mind, reply: Said): Line | null {
  const other = reply.speaker
  if (misquotesIn(m.facts.said).some((q) => q.day === m.view.day && q.by === m.me && q.whom === other && q.answer === 'corrected') && doneToday(m, (i) => i.type === 'vote') === 0 && doneToday(m, (i) => i.type === 'accept' && i.target === other) === 0 && chance(m, 0.6)) {
    return [{ type: 'accept', target: other }, `${nameOf(m, other)} แย้งทันที ไม่เออออตาม คนที่มีเรื่องต้องปิดไม่น่าไวขนาดนี้ ปล่อยไปก่อน`]
  }
  const name = nameOf(m, other)
  // Whoever gave the name they were asked for owes nothing more.
  const point = reply.intent.type === 'deny' ? myPointAgainst(m, other) : null
  const lying = m.facts.discredited.has(other) || fakeSeers(m.facts).includes(other)
  // Nobody lets go of whoever has their vote.
  const hasMyVote = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === m.me && s.intent.type === 'vote' && s.intent.target === other) !== undefined
  const convinced = !isWolf(m.view.role) && !lying && !hasMyVote && m.score[other]! < 1.4 && chance(m, 0.55 - m.p.paranoia * 0.25 - m.stress * 0.3)
  if (convinced && doneToday(m, (i) => i.type === 'accept' && i.target === other) === 0) {
    return [{ type: 'accept', target: other }, `${name} อธิบายแล้วฟังขึ้น ลดความสงสัยลงหน่อย`]
  }
  // Once the talk has moved on, an old answer is not always worth going back to.
  const interest = peopleAtHand(m.facts, m.view.day).includes(other) ? 1 : 0.5
  if (point && chance(m, (0.45 + m.p.boldness * 0.35 + m.stress * 0.3) * interest)) return [{ type: 'press', target: other, reason: point }, `คำตอบของ ${name} ยังไม่น่าพอใจ ต้องจี้ต่อ`]
  return null
}

function takeSide(m: Mind): Line | null {
  const quarrel = quarrelWithout(m.facts, m.me, m.view.day)
  if (!quarrel) return null
  const { attacker, target } = quarrel
  const [against, friend] = m.score[attacker]! > m.score[target]! ? [attacker, target] : [target, attacker]
  if (isFakeToMe(m, friend) || doneToday(m, (i) => i.type === 'side' && (i.against === against || i.with === against)) > 0 || !chance(m, 0.75)) return null
  return [{ type: 'side', with: friend, against }, `${nameOf(m, friend)} กับ ${nameOf(m, against)} เถียงกัน เราไม่ไว้ใจ ${nameOf(m, against)} มากกว่า`]
}

function disputeClaim(m: Mind): Line | null {
  const doubted = claimants(m.facts, m.me).find(({ player, role }) => {
    if (hasDisputed(m, player, role) || (role === 'seer' && (m.trusted !== null || rightAbout(m.view, m.facts, player) || stanceOn(m.facts, m.me, player, m.view.day) === 'for'))) return false
    // Fighting over a role of one's own is not mere doubt.
    if (m.facts.held.get(player)?.role !== role || m.facts.held.get(m.me)?.role === role) return false
    const rivals = holdersOf(m.facts, role).length
    return chance(m, 0.1 + m.p.paranoia * 0.25 + (rivals > 1 ? 0.2 : 0) + (m.score[player]! > 2 ? 0.25 : 0))
  })
  if (!doubted) return null
  return [{ type: 'dispute', target: doubted.player, role: doubted.role }, `ไม่เชื่อที่ ${nameOf(m, doubted.player)} อ้างบท ต้องพูดให้คนอื่นระวัง`]
}

/** One turn in an open argument: answer an attack, press an answer, take a side, or start something new. */
export function decideArgument(view: PlayerView, p: Personality, rng: Rng, closing = false): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  return decided(m, fumble(m, faithful(m, unfooled(m, steady(m, varied(m, heed(m, argue(m, closing))))))))
}

function argue(m: Mind, closing: boolean): Line {
  const asked = askedOfMe(m)
  if (asked) return replyTo(m, asked, TALK[m.view.role](m), closing)
  const lash = closing ? null : lashOut(m)
  if (lash) return lash
  const reply = answerPlea(m) ?? closeTrap(m) ?? setRight(m) ?? faceFriend(m) ?? leaveWord(m)
  if (reply) return reply
  const usual = TALK[m.view.role](m)
  const urgent = pressing(m, usual, closing)
  if (urgent) return urgent
  const answer = answersTo(m.facts, m.me, m.view.day).at(-1)
  // Nobody goes back to a quarrel of their own while a fight over a role has not had a word from anyone.
  const isUnsettled = topicsOf(m.facts, m.view.day).some((t) => t.kind === 'same_role' && t.heat >= URGENT && t.subject !== m.me && t.by !== m.me && isUnheeded(m.facts, t))
  // With the votes on the table, the risk comes before any quarrel.
  const next = (tallyOf(m).size > 0 ? remind(m) : null) ?? (isUnsettled ? joinIn(m) : null) ?? (answer && judgeAnswer(m, answer)) ?? recallChoice(m) ?? grieve(m) ?? deduce(m) ?? standByFriend(m) ?? overnight(m) ?? nameTheAct(m) ?? playGoodCop(m) ?? discredit(m) ?? faceRival(m) ?? joinIn(m) ?? disputeClaim(m) ?? takeSide(m)
  if (next) return next
  if (usual[0].type !== 'remark') return usual
  const [top] = ranked(m.score, m.others)
  return [{ type: 'question', target: top!, reason: reasonFor(m, top!) }, `เงียบไม่ได้ ลองแหย่ ${nameOf(m, top!)} ให้พูด`]
}

const best = (m: Mind, ids: readonly PlayerId[], value: (id: PlayerId) => number): PlayerId => {
  const scored = ids.map((id) => ({ id, v: value(id) })).sort((a, b) => b.v - a.v)
  return scored[0]!.id
}

type VoteIntent = Extract<SpeechIntent, { type: 'vote' }>

/** Votes on the table right now. */
function tallyOf(m: Mind): Map<PlayerId, number> {
  const latest = new Map(m.facts.said.flatMap((s) => (s.day === m.view.day && s.intent.type === 'vote' ? [[s.speaker, s.intent.target] as const] : [])))
  const tally = new Map<PlayerId, number>()
  for (const target of latest.values()) tally.set(target, (tally.get(target) ?? 0) + 1)
  return tally
}

const heatOn = (m: Mind, id: PlayerId) => new Set(accusersOf(m.facts, id, m.view.day)).size
/**
 * How much each unprompted denial or groundless accusation makes voters smell a jester. A lone
 * wolf needs the cover more than a pair does, so voters on easy are less wary.
 */
const anticsWeight = (m: Mind) => (m.view.mode === 'easy' ? 0.35 : 1)

/** How likely this looks like a jester asking to be voted out, which loses the game for everyone else. */
function jesterRisk(m: Mind, id: PlayerId): number {
  const antics = m.facts.said.filter(
    (s) => s.speaker === id && ((s.intent.type === 'deny' && s.intent.accuser === null && !wasStung(m.facts, s)) || (s.day > 1 && s.intent.type === 'accuse' && s.intent.reason.kind === 'gut')),
  ).length
  const { jesterClaimers, standing } = m.facts
  const claimed = jesterClaimers.has(id) ? 1.25 - (isWolf(m.view.role) ? 0 : m.p.paranoia * 0.8) + warnings(m, id) * 0.1 : 0
  // Only one of several can mean it, and a wolf caught by a seer has every reason to say it.
  const shared = [...jesterClaimers].filter((other) => isAlive(m, other)).length
  const named = !isWolf(m.view.role) && standing.some((c) => c.isWolf && c.target === id && mayBeSeer(m.facts, c.speaker) && m.score[c.speaker]! < 0.8)
  const worried = m.facts.said.some((s) => s.speaker === m.me && ((s.intent.type === 'warn' && s.intent.target === id) || (s.intent.type === 'vote' && s.intent.from === id && jesterClaimers.has(id))))
  const claim = (claimed / Math.max(1, shared * 0.7)) * (named ? 0.3 : 1) + (worried ? 0.5 : 0) + (hasWarnedToday(m, id) ? OWN_WARNING : 0)
  // Nobody gains from claiming what everyone knows to be false, unless they want the votes.
  const { provenSeer } = m.facts
  const lure = provenSeer !== null && provenSeer === m.trusted && isShameless(m.facts, id) ? 2 - m.p.paranoia : 0
  // The sharp know that whoever tries too hard to look bad may want exactly that.
  return (claim + lure + Math.min(antics, 3) * anticsWeight(m)) * (0.6 + m.p.wit * 0.8)
}

/** What holds a voter back. Nobody but the jester gains from voting a jester out, and a cub takes someone along. */
function shield(m: Mind, id: PlayerId): number {
  if (isWolf(m.view.role)) return jesterRisk(m, id)
  // A threat weighs on everyone, and far more on whoever was named. It is empty once the cub is gone.
  const threatened = m.facts.dragged.size === 0 ? m.facts.threats.get(id) : undefined
  const fear = threatened === undefined ? 0 : threatened === m.me ? 1.2 * (1 - m.p.boldness) + m.stress * 1.2 : 0.4 * (1 - m.p.boldness) + m.stress * 0.4
  return jesterRisk(m, id) + fear
}
/** Stressed people lean on the crowd, and the sharp make up their own mind. */
const herdOf = (m: Mind) => Math.max(0, 0.8 - m.p.boldness * 0.6 + m.stress * 0.5 + (0.5 - m.p.wit) * 0.5)
/** How far a vote may stray from what the voter really thinks. */
const whimOf = (m: Mind) => (0.6 + m.stress * 0.8) * (2 - m.p.wit * 1.9)

function reasonToVote(m: Mind, target: PlayerId, moving = false): Reason {
  if (isBroken(m)) return grudge(m, target)
  // Changing one's vote is no reason to blame someone else for the same thing.
  const reason = reasonFrom(m, unworn(m, target, reasonsAgainst(m.facts, m.me, target).filter((r) => (!moving || r.kind !== 'moved_vote') && !isForSomeoneWhoDroppedMe(m, r))), target)
  // A story that hangs together moves more people than any one thing in it.
  const teller = casesAgainst(m.facts, target, m.view.day).find((id) => id !== m.me && id !== target && !letGo(m, id))
  if (teller !== undefined && reason.kind !== 'seer_said' && reason.kind !== 'claimed_cub' && !hasConfessed(m.facts, target) && !m.facts.said.some((s) => s.day === m.view.day && s.speaker === m.me && s.intent.type === 'accuse' && s.intent.target === target) && chance(m, 0.7)) return { kind: 'convinced', by: teller }
  const crowd = new Set(accusersOf(m.facts, target, m.view.day).filter((id) => id !== m.me)).size
  return reason.kind === 'gut' && crowd >= 2 ? { kind: 'crowd' } : reason
}

const withRegret = (m: Mind, target: PlayerId, thought: string) => (target === m.friend ? `${thought} ถึงจะเป็นเพื่อนกันก็ต้องทำ` : thought)
/** What keeps a hand from going up against a friend, on top of thinking better of them. */
const reluctance = (m: Mind, id: PlayerId) => (id === m.friend && !isBroken(m) ? 0.5 : 0)

/** The vote everyone declares once, with a reason. */
export function decideBallot(view: PlayerView, p: Personality, rng: Rng): Decision<VoteIntent> {
  const m = think(view, p, rng)
  const [target, thought] = chooseVote(m)
  return decided(m, [{ type: 'vote', target, reason: reasonToVote(m, target), from: null }, withRegret(m, target, thought)])
}

/** How often the pack votes as one. Two votes that move together decide many a close day, and leave a trail for whoever looks. */
const TOGETHER = 0.8
/** Whom the other wolf has declared against today, if it is one of the others. */
function partnerVote(m: Mind): PlayerId | undefined {
  const partner = partnerOf(m)
  const vote = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === partner && s.intent.type === 'vote')?.intent
  return vote?.type === 'vote' && m.prey.includes(vote.target) && !m.facts.jesterClaimers.has(vote.target) ? vote.target : undefined
}

/** Everyone outside the pack who has voted against this player today, or has yet to vote and was after them. */
function sureAgainst(m: Mind, id: PlayerId): number {
  const votes = new Map(m.facts.said.flatMap((s) => (s.day === m.view.day && s.intent.type === 'vote' ? [[s.speaker, s.intent.target] as const] : [])))
  const after = accusersOf(m.facts, id, m.view.day)
  return m.prey.filter((voter) => (votes.has(voter) ? votes.get(voter) === id : after.includes(voter))).length
}
/** Two votes together save the other wolf unless more than two are sure to go against it. */
const isPastSaving = (m: Mind, partner: PlayerId) => isGivenAway(m, partner) || sureAgainst(m, partner) > 2

/**
 * One more wrong vote wins, so the pack puts its votes together where the others have already put theirs.
 * Once the count says the partner is lost, whoever drops it first looks clean, and can still win alone.
 * Null when it is not that close.
 */
function winningVote(m: Mind, current?: PlayerId): readonly [PlayerId, string] | null {
  const partner = partnerOf(m)
  if (partner === undefined || !isNearlyWon(m)) return null
  // Whoever told the table that the partner is no wolf cannot be seen dropping it.
  if (isPastSaving(m, partner) && !hasCleared(m, partner)) return [partner, `นับแล้ว ${nameOf(m, partner)} โดนเกินสองเสียง ช่วยไม่ทัน หักเพื่อนให้เราดูสะอาด เหลือตัวเดียวก็ยังชนะได้`]
  const tally = tallyOf(m)
  const mates = partnerVote(m)
  // A vote for a jester would hand the win to somebody else.
  const marks = m.prey.filter((id) => !m.facts.jesterClaimers.has(id))
  if (marks.length === 0) return null
  const others = (id: PlayerId) => (tally.get(id) ?? 0) - (id === current ? 1 : 0)
  const target = best(m, marks, (id) => others(id) * 2 + (id === mates ? 1.5 : 0) + heatOn(m, id) * 0.5 - jesterRisk(m, id) + (id === current ? 0.4 : 0) + m.rng() * 0.3)
  return [target, `อีกโหวตเดียวก็ชนะ รวมเสียงกับ ${nameOf(m, partner)} ลง ${nameOf(m, target)} ให้ขาด`]
}

/** What catching someone in a trap adds to the wish to vote for them. */
const STANDS_BY_TRAP = 1.6
function chooseVote(mind: Mind): readonly [PlayerId, string] {
  const m = trueToMyWord(mind)
  const { view, p, rng } = m
  const mine = targetsOf(m.facts, m.me, view.day).filter((id) => m.others.includes(id) && !letGo(m, id) && !hasForgiven(m, id))
  // Whoever says they have seen a wolf votes for it, true or not. Anything else gives the story away.
  const told = m.others.find((id) => sawWolf(m, id))
  if (told !== undefined) return [told, `บอกไปแล้วว่าตรวจเจอ ${nameOf(m, told)} จะโหวตคนอื่นได้ไง`]
  const known = view.seerResults?.find((r) => r.isWolf && m.others.includes(r.target))
  if (known) return [known.target, `${nameOf(m, known.target)} คือหมาป่า โหวตแน่นอน`]
  if (isBroken(m) && chance(m, 0.85)) {
    const attacks = tormentors(m)
    const worst = attacks.length > 0 ? best(m, [...new Set(attacks)], (id) => attacks.filter((a) => a === id).length + rng() * 0.5) : null
    if (worst !== null) return [worst, `ไม่สนแล้วว่าใครเป็นหมาป่า โหวต ${nameOf(m, worst)} ที่ทำให้สติแตก`]
  }

  if (isWolf(view.role)) {
    // Whoever stands by a wolf that is going down goes down next, so the other one leaves early.
    // With someone else further ahead, or their own word given for it today, there is nothing to leave yet.
    const votes = tallyOf(m)
    const lead = Math.max(0, ...mind.prey.map((id) => votes.get(id) ?? 0))
    const isSinking = (id: PlayerId) => {
      const against = votes.get(id) ?? 0
      // My own voice is no sign of what the others will do.
      const voices = new Set(accusersOf(m.facts, id, view.day).filter((by) => by !== m.me)).size
      return (voices >= 3 || against >= 2) && against >= lead
    }
    const doomed = view.pack?.find((id) => m.others.includes(id) && isSinking(id) && !isBound(m, id) && !isNearlyWon(m))
    if (doomed !== undefined) return [doomed, `${nameOf(m, doomed)} ไม่รอดแล้ว โหวตเพื่อนเอาตัวรอดไปก่อน`]
    const winning = winningVote(m)
    if (winning !== null) return winning
    /** How well a vote for this one hides in the crowd. A vote nobody shares stands out. */
    const joined = partnerVote(m)
    if (joined !== undefined && joined !== m.friend && !isBound(m, joined) && chance(m, TOGETHER)) return [joined, `พวกเราลง ${nameOf(m, joined)} ไปแล้ว เติมให้อีกเสียง`]
    const cover = (id: PlayerId) => heatOn(m, id) + (votes.get(id) ?? 0) * 2 * p.wit
    const own = mine.findLast((id) => m.prey.includes(id) && !m.facts.jesterClaimers.has(id) && (cover(id) > 1 || !chance(m, p.wit)))
    if (own !== undefined && chance(m, 0.7 + p.wit * 0.4 - m.stress * 0.35)) return [own, `โหวตตามที่พูดไว้ จะได้ดูคงเส้นคงวา`]
    // A jester voted out beats the wolves too.
    const free = m.prey.filter((id) => !wouldShow(m, id))
    const target = best(m, free.length > 0 ? free : m.prey, (id) => cover(id) - shield(m, id) * 2 - reluctance(m, id) - loyalty(m, id) + rng() * 0.5)
    return [target, `เกาะกระแสโหวต ${nameOf(m, target)} ให้คนอื่นออกแทน`]
  }
  if (view.role === 'jester' && chance(m, isSharp(m) ? 0.2 : 0.12)) {
    // The sharp know what the table looks for: a vote nobody shares.
    const quiet = m.others.filter((id) => heatOn(m, id) === 0 && !tallyOf(m).has(id))
    const target = pick(rng, isSharp(m) && quiet.length > 0 ? quiet : m.others)
    return [target, isSharp(m) ? `โหวต ${nameOf(m, target)} อยู่คนเดียว เหมือนหมาป่าที่ไม่อยากให้ใครเห็นว่าช่วยใคร` : `โหวต ${nameOf(m, target)} แบบไม่เข้ากับที่พูด ให้ดูมีพิรุธ`]
  }
  // Whoever stood by a seer today does not vote for them, and goes after the one they named.
  const backed = [...m.facts.seerClaimers].filter((id) => stanceOn(m.facts, m.me, id, view.day) === 'for')
  const byStance = (id: PlayerId) => (backed.includes(id) ? -6 : m.facts.standing.some((c) => c.isWolf && c.target === id && backed.includes(c.speaker) && mayBeSeer(m.facts, c.speaker)) ? 1.8 : 0)
  // Whoever has just caught someone in front of everybody means it.
  const trapped = m.facts.said.findLast((s) => s.day === view.day && s.speaker === m.me && (s.intent.type === 'spring' || s.intent.type === 'unmask'))?.intent
  const caught = trapped !== undefined && 'target' in trapped ? trapped.target : null
  const target = best(m, m.others, (id) => m.score[id]! - shield(m, id) - reluctance(m, id) + byStance(id) + (id === caught ? STANDS_BY_TRAP : 0) + (mine.includes(id) ? 1.4 : -loyalty(m, id)) + (m.facts.jesterClaimers.has(id) ? 0 : heatOn(m, id) * herdOf(m) * 0.25) + rng() * whimOf(m))
  return [target, `รวมทุกอย่างแล้ว ${nameOf(m, target)} น่าสงสัยที่สุด`]
}

/** After the argument about the votes. Null means the vote stands. */
export function decideRecount(view: PlayerView, p: Personality, rng: Rng): Decision<VoteIntent> | null {
  const m = think(view, p, rng)
  if (isBroken(m)) return null
  const from = m.facts.said.findLast((s) => s.day === view.day && s.speaker === m.me && s.intent.type === 'vote')?.intent
  if (from?.type !== 'vote') throw new Error('nobody can change a vote they never declared')
  const move = betterVote(m, from.target)
  if (!move) return null
  const [target, thought] = move
  return decided(m, [{ type: 'vote', target, reason: reasonToVote(m, target, true), from: from.target }, withRegret(m, target, thought)])
}

function betterVote(mind: Mind, current: PlayerId): readonly [PlayerId, string] | null {
  const m = trueToMyWord(mind)
  if (m.view.seerResults?.some((r) => r.isWolf && r.target === current) || sawWolf(m, current)) return null
  // An inspection told after the vote was cast calls for another vote.
  const told = m.others.find((id) => sawWolf(m, id))
  if (told !== undefined) return [told, `เพิ่งบอกไปว่าตรวจเจอ ${nameOf(m, told)} ต้องย้ายโหวตไปให้ตรงกัน`]
  if (m.view.role === 'jester') return null
  const together = isWolf(m.view.role) ? winningVote(m, current) : null
  if (together !== null) return together[0] === current ? null : together
  const tally = tallyOf(m)
  const votes = (id: PlayerId) => tally.get(id) ?? 0
  // Someone who may well be the jester is worth leaving for anybody with a vote against them.
  const risky = m.facts.jesterClaimers.has(current) && jesterRisk(m, current) >= 0.5
  const rivals = m.others.filter((id) => id !== current && votes(id) >= (risky ? 1 : 2))
  if (rivals.length === 0) return null
  if (isWolf(m.view.role)) {
    const marks = rivals.filter((id) => m.prey.includes(id) && !m.facts.jesterClaimers.has(id) && !(id === m.friend && letGo(m, id)) && !wouldShow(m, id))
    if (marks.length === 0 || !m.prey.includes(current) || (isBait(m) && votes(m.me) > 0)) return null
    if (risky && chance(m, 0.85)) {
      const target = best(m, marks, (id) => votes(id) + m.rng() * 0.1)
      return [target, `${nameOf(m, current)} อาจเป็นตัวตลก ถ้าออกเราก็แพ้ ย้ายไป ${nameOf(m, target)} ดีกว่า`]
    }
    const target = best(m, marks, (id) => votes(id) + m.rng() * 0.1)
    // A cub on its way out takes a seer along, which is worth more than saving it.
    const sacrifice = m.view.mode === 'hard' && m.view.role === 'wolf' && isSharp(m) && !isNearlyWon(m) && worthDragging(m).length > 0
    const friend = sacrifice ? undefined : m.view.pack?.find((id) => votes(id) >= 2)
    // A wolf also tips a vote that is going the pack's way, and passes for one of the crowd. The sharp see it more often.
    const tips = votes(target) >= 2 && votes(target) > votes(current) && chance(m, 0.4 + m.p.wit * 0.6)
    if ((votes(m.me) < 2 && friend === undefined && !tips) || votes(target) < votes(current) || !chance(m, 0.75)) return null
    if (votes(m.me) < 2 && friend === undefined) return [target, `${nameOf(m, target)} ไม่ใช่พวกเราและคะแนนกำลังมา เติมอีกเสียงให้ออกไปเลย ใครจะรู้`]
    return [target, votes(m.me) >= 2 ? `คะแนนเราเริ่มเยอะ ย้ายไปดัน ${nameOf(m, target)} ให้ออกแทน` : `${nameOf(m, friend!)} กำลังจะโดน ย้ายไปดัน ${nameOf(m, target)} ช่วยเพื่อน`]
  }
  // The more votes a jester has, the closer everyone is to losing, so a crowd there is no comfort.
  const value = (id: PlayerId) => m.score[id]! - shield(m, id) - loyalty(m, id) - reluctance(m, id) + (m.facts.jesterClaimers.has(id) ? 0 : votes(id) * herdOf(m) * 0.45)
  const target = best(m, rivals, value)
  // A vote nobody shares decides nothing, so it is easier to give up.
  const wasted = votes(current) < 2 ? 1.5 : 0
  if (value(target) - value(current) + wasted < 0 || !chance(m, 0.6 + herdOf(m) * 0.5)) return null
  return [target, risky ? `${nameOf(m, current)} อาจเป็นตัวตลกจริง ไม่เสี่ยงดีกว่า` : `ฟังที่เถียงกันแล้ว ${nameOf(m, target)} น่าสงสัยกว่า ${nameOf(m, current)}`]
}

/** Whom the cub takes along once it has been voted out. */
export function decideDrag(view: PlayerView, p: Personality, rng: Rng): Decision<PlayerId> {
  const m = think(view, p, rng)
  const promised = m.facts.threats.get(m.me)
  const named = new Set(m.facts.standing.filter((c) => c.isWolf && (c.target === m.me || view.pack?.includes(c.target))).map((c) => c.speaker))
  const target = best(
    m,
    m.prey,
    (id) =>
      (named.has(id) ? 4 : 0) + seerWorth(m.facts, id) * 2 + (isSharp(m) && worthDragging(m).includes(id) ? 1.5 : 0) + (promised === id ? 2.5 : 0) +
      (m.facts.votes.some((v) => v.day === view.day && v.voter === id && v.target === m.me) ? 0.5 : 0) - m.score[id]! * 0.3 + rng() * 1.5 * (1.5 - p.wit),
  )
  const name = nameOf(m, target)
  const thought = named.has(target) ? `${name} จับเราได้ ลากไปด้วยกันให้หมู่บ้านไม่มีตา` : promised === target ? `ขู่ ${name} ไว้แล้ว ต้องทำตามที่พูด` : `ลาก ${name} ไปด้วย คนนี้อันตรายกับเพื่อนเราที่สุด`
  return { value: target, thought, suspicion: m.score, stress: m.stress }
}

/** How often a sharp bodyguard bets on the pack staying away from a seer who has just spoken up. */
const CALLS_BLUFF = { sharp: 0.3, cunning: 0.45 }
/** A seer who is sure to be watched will be spared tonight, or so the pack may reckon, and struck tomorrow. Whoever stands there tonight cannot do so then. */
function toLeaveOpen(m: Mind): PlayerId | null {
  const { view } = m
  if (view.mode === 'easy' || !isSharp(m) || view.bodyguard!.save) return null
  const seer = freshSeer(m.facts, view.day)
  // The pack cannot afford to wait for someone who names wolves or is known to be real, and nobody gambles with a friend.
  if (seer === null || seer === m.facts.provenSeer || seer === m.friend || m.facts.standing.some((c) => c.speaker === seer && c.isWolf)) return null
  return chance(m, m.p.wit < CUNNING ? CALLS_BLUFF.sharp : CALLS_BLUFF.cunning) ? seer : null
}

/** The bodyguard's guard or the seer's inspection. The wolves decide together, in `hunt.ts`. */
export function decideNightTarget(view: PlayerView, p: Personality, rng: Rng): Decision<PlayerId> {
  const m = think(view, p, rng)
  const done = (value: PlayerId, thought: string) => ({ value, thought, suspicion: m.score, stress: m.stress })

  if (view.role === 'seer') {
    const seen = new Set(view.seerResults?.map((r) => r.target))
    const fresh = m.others.filter((id) => !seen.has(id))
    const target = best(m, fresh.length > 0 ? fresh : m.others, (id) => m.score[id]! + rng() * (2 - p.wit * 2))
    return done(target, `ตรวจ ${nameOf(m, target)} เพราะยังคาใจ`)
  }
  if (view.role === 'bodyguard') {
    const all = m.facts.alive.filter((id) => id !== view.bodyguard!.lastGuard)
    const left = toLeaveOpen(m)
    const allowed = all.filter((id) => id !== left)
    const trust = (id: PlayerId) => -Math.max(-2, Math.min(2, m.score[id]!)) * 0.5
    // The next one they save costs them their life. Guarding themself risks nothing, and so does guarding someone no wolf wants.
    if (view.bodyguard!.save && isSharp(m)) {
      const target = best(m, allowed, (id) => (id === m.me ? 1.5 : seerWorth(m.facts, id) > 0 ? 3 + trust(id) : -trust(id)) + rng() * 0.3)
      return done(target, seerWorth(m.facts, target) > 0 ? `ครั้งหน้ากันสำเร็จเราตายแทน แต่ถ้าเป็น ${nameOf(m, target)} ที่ตรวจหมาป่าได้ก็คุ้ม` : 'กันสำเร็จอีกครั้งเราตายแทน คืนนี้ยังไม่มีใครคุ้มพอ เก็บตัวไว้ก่อน')
    }
    const target = best(m, allowed, (id) =>
      id === m.me
        ? (accusersOf(m.facts, m.me, view.day - 1).length > 0 ? 1.5 : 0.8) + (0.5 - p.wit) * 0.8 + rng()
        : seerWorth(m.facts, id) * 3 + trust(id) * (0.5 + p.wit) + rng() * 1.5 * (1.5 - p.wit),
    )
    if (left !== null) return done(target, `หมาป่าคงคิดว่าเราเฝ้า ${nameOf(m, left)} แล้วเลี่ยงไปตัวอื่น คืนนี้กัน ${target === m.me ? 'ตัวเอง' : nameOf(m, target)} พรุ่งนี้ค่อยไปดัก`)
    return done(target, target === m.me ? 'คืนนี้กันตัวเองไว้ก่อน' : `กัน ${nameOf(m, target)} คนนี้สำคัญหรือดูน่าไว้ใจ`)
  }
  throw new Error(`${view.role} has no night action`)
}

/*
 * What everyone has just heard cannot be unheard. Somebody owns up to being the cub, a friend turns on
 * a friend, a threat comes to nothing: whoever speaks next does so in the light of it.
 */

/** The only thing to be said for someone who calls themself the cub: that they are making it up. */
const callItABluff = (m: Mind, cub: PlayerId): Line | null =>
  hasDisputed(m, cub, 'cub') ? null : [{ type: 'dispute', target: cub, role: 'cub' }, `${nameOf(m, cub)} พูดออกไปได้ไง ต้องช่วยกลบว่าขู่เล่นเฉยๆ`]

/** What is left to do for someone who has called themself the cub. */
const FITS_A_CUB: readonly SpeechIntent['type'][] = ['deny', 'threaten', 'claim_role', 'snap', 'remark']
/** What may be held against them instead: whatever came out afterwards. */
const SINCE_THEN: readonly Reason['kind'][] = ['claimed_cub', 'snapped', 'blurted_wolf', 'slipped']

/** Nobody goes on as if the threat had not been made: neither whoever made it, nor the others. */
function heed(m: Mind, line: Line): Line {
  const [intent] = line
  if (hasConfessed(m.facts, m.me)) {
    if (FITS_A_CUB.includes(intent.type) && intent.type !== 'remark') return line
    const accuser = tormentors(m).findLast((id) => [id, m.me].some((one) => peopleAtHand(m.facts, m.view.day).includes(one)))
    const why = 'บอกไปแล้วว่าเป็นลูกหมาป่า จะมาทำเหมือนไม่ได้พูดก็ไม่ได้แล้ว'
    return accuser === undefined || unanswered(m.facts, m.me, m.view.day).length > 0 ? keepTo(m, why) : [{ type: 'deny', accuser }, why]
  }
  const cub = m.others.find((id) => hasConfessed(m.facts, id) && (speaksFor(intent, id) || ('target' in intent && intent.target === id)))
  if (cub === undefined) return line
  if (speaksFor(intent, cub)) return callItABluff(m, cub) ?? keepTo(m, `${nameOf(m, cub)} บอกเองว่าเป็นลูกหมาป่า จะช่วยพูดให้ก็พูดไม่ออก`)
  const isSince = 'reason' in intent && SINCE_THEN.includes(intent.reason.kind) && (!('day' in intent.reason) || intent.reason.day === m.view.day)
  if (!('reason' in intent) || isSince || sawWolf(m, cub)) return line
  if (m.view.pack?.includes(cub)) return callItABluff(m, cub) ?? keepTo(m, `${nameOf(m, cub)} พวกเราเอง พูดมากไปจะโดนมองด้วย`)
  return [{ type: 'accuse', target: cub, reason: { kind: 'claimed_cub' } }, `${nameOf(m, cub)} บอกเองว่าเป็นลูกหมาป่า เรื่องอื่นไม่ต้องพูดแล้ว`]
}

/** How often a threat that came to nothing is brought up: by whoever was meant to die, and by anyone else. */
const DEBUNKS = { mine: 0.95, theirs: 0.7 }
/** The morning after, someone who should be dead is still here. */
function debunk(m: Mind): Line | null {
  const threat = emptyThreat(m.facts)
  if (threat === null || m.facts.said.some((s) => s.day === m.view.day && s.intent.type === 'debunk')) return null
  const isMine = threat.whom === m.me
  if (!chance(m, isMine ? DEBUNKS.mine : DEBUNKS.theirs)) return null
  const [by, whom] = [nameOf(m, threat.by), nameOf(m, threat.whom)]
  return [{ type: 'debunk', ...threat }, isMine ? `${by} ขู่ว่าจะลากเราไปด้วย เรายังอยู่ แปลว่าโกหก` : `${by} ขู่ว่าจะลาก ${whom} ไปด้วย ${whom} ยังนั่งอยู่ตรงนี้ แปลว่าโกหก`]
}

/** How often someone whose friend has just turned on them has it out with that friend first. */
const HAS_IT_OUT = 0.88
/** A friend has turned on me out of nowhere. That comes before whatever the others have to say. */
function faceFriend(m: Mind): Line | null {
  const friend = hasConfessed(m.facts, m.me) ? null : jiltedBy(m.facts, m.me)
  // Being called a wolf comes first.
  const isNamed = unanswered(m.facts, m.me, m.view.day).some((s) => s.intent.type === 'claim_result' && s.intent.target === m.me && s.speaker !== friend)
  if (friend === null || isNamed || !chance(m, HAS_IT_OUT)) return null
  const name = nameOf(m, friend)
  const isTurnedDown = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === friend && (attackedBy(s.intent) === m.me || s.intent.type === 'refuse'))?.intent.type === 'refuse'
  if (isTurnedDown) return [{ type: 'deny', accuser: friend }, `ขอให้ ${name} ช่วยแล้วยังไม่ช่วย เพื่อนกันแท้ๆ`]
  return [{ type: 'accuse', target: friend, reason: { kind: 'betrayed_me', day: m.view.day } }, `${name} เพื่อนเราแท้ๆ ยังมาลงที่เรา ปล่อยผ่านไม่ได้`]
}
/** Whether a reason takes the part of a friend who has turned on me today. */
const isForSomeoneWhoDroppedMe = (m: Mind, reason: Reason): boolean =>
  m.facts.forsaken.get(m.me) === m.view.day && 'against' in reason && reason.against === m.facts.friendOf.get(m.me)

/*
 * Two people make a point. A third may put in a short word for it or let the accused speak, and
 * whoever comes after that has something new to say or turns to something else.
 */

/** Stories that come down to the same thing, however they are told. */
const SAME_STORY: Partial<Record<Reason['kind'], string>> = { same_role: 'role', late_claim: 'role', fake_seer: 'role', changed_story: 'story', retracted: 'story' }
/** What a line comes down to: whom it is about, and over what. Everything about who holds a role is one point. */
function pointOf(facts: Facts, intent: SpeechIntent): string | null {
  const role = intent.type === 'vote' ? null : rolePoint(facts.held, intent)
  if (role !== null) return `role:${role}`
  switch (intent.type) {
    case 'side':
      return `${intent.against}:role`
    case 'dispute':
      return `${intent.target}:role`
    case 'credit':
      return `credit ${intent.target}`
    case 'defend':
      return intent.reason.kind === 'gut' ? `for ${intent.target}` : null
    case 'accuse':
    case 'question':
      return intent.reason.kind === 'gut' ? null : `${intent.target}:${SAME_STORY[intent.reason.kind] ?? intent.reason.kind}`
    default:
      return null
  }
}

/** Whether a point about a contested role is this player's own fight. Theirs they may argue as long as they like. */
const claimsIt = (m: Mind, id: PlayerId, point: string): boolean => point === `role:${m.facts.held.get(id)?.role}`
/** Everyone else who has made this point today, leaving out those it is about. */
const voicesFor = (m: Mind, point: string): PlayerId[] => [...new Set(m.facts.said.flatMap((s) => (s.day === m.view.day && s.speaker !== m.me && pointOf(m.facts, s.intent) === point && !claimsIt(m, s.speaker, point) ? [s.speaker] : [])))]
/** After this many voices a point needs no more of them. */
const ENOUGH = 2
/** Never too often said to be the reason for a vote: an inspection, a confession of whatever sort, and one role too many. */
const DECISIVE: readonly Reason['kind'][] = ['seer_said', 'claimed_cub', 'blurted_wolf', 'same_role', 'late_claim']
/** Leaves out what several people have held against `target` today, unless that is all there is. */
function unworn(m: Mind, target: PlayerId, reasons: readonly Reason[]): readonly Reason[] {
  const left = reasons.filter((reason) => !isThin(m, target, reason) && (DECISIVE.includes(reason.kind) || voicesFor(m, pointOf(m.facts, { type: 'accuse', target, reason }) ?? '').length < ENOUGH))
  return left.length > 0 ? left : reasons
}

function varied(m: Mind, line: Line): Line {
  const [intent] = line
  // A story is new, however often its parts were heard.
  if (intent.type === 'accuse' && intent.links) return line
  const point = pointOf(m.facts, intent)
  const voices = point === null || claimsIt(m, m.me, point) ? [] : voicesFor(m, point)
  // Whoever saw it with their own eyes may say so as often as they like.
  if (voices.length < ENOUGH || ('target' in intent && sawWolf(m, intent.target))) return line
  // Nor is anything worn that has just come up again with news.
  const last = m.facts.said.at(-1)
  if (last?.day === m.view.day && isNews(last.intent) && linkOf(last, { speaker: m.me, intent }) !== 'jump') return line
  if (point?.startsWith('role:')) return pastRoles(m, line)
  const isAnswer = unanswered(m.facts, m.me, m.view.day).some((s) => settles(intent, s.speaker))
  // Going back to it from something else is the last thing the table needs.
  const isFar = last?.day === m.view.day && linkOf(last, { speaker: m.me, intent }) === 'jump'
  const asked = isFar && !isAnswer ? askInTurn(m, 1) : null
  if (asked) return asked
  if ((intent.type === 'accuse' || intent.type === 'question') && (!isFar || isAnswer || chance(m, CHANGES_SUBJECT))) {
    const { target } = intent
    const reason = somethingNew(m, target)
    if (reason !== null) return [{ ...intent, type: 'accuse', reason }, `เรื่องนั้นพูดกันไปหลายคนแล้ว แต่ ${nameOf(m, target)} ยังมีอีกเรื่อง`]
  }
  if (isAnswer) return line
  const isMine = m.facts.said.some((s) => s.day === m.view.day && s.speaker === m.me && pointOf(m.facts, s.intent) === point)
  if (voices.length === ENOUGH && !isMine && intent.type !== 'defend') return letThemSpeak(m, voices, line)
  return elsewhere(m, 'target' in intent ? intent.target : null)
}

/** Leaves the question of who holds a role to the two who claim it: something else about the same person, or another matter. */
function pastRoles(m: Mind, line: Line): Line {
  const [intent] = line
  if (intent.type === 'accuse' || intent.type === 'question') {
    const { target } = intent
    const reason = somethingNew(m, target)
    if (reason !== null) return [{ ...intent, type: 'accuse', reason }, `เรื่องบทซ้ำพูดกันแล้ว แต่ ${nameOf(m, target)} ยังมีอีกเรื่อง`]
    // Whoever owes them an answer still gives one.
    if (unanswered(m.facts, m.me, m.view.day).some((s) => settles(intent, s.speaker))) return [{ ...intent, type: 'accuse', reason: { kind: 'gut' } }, `เรื่องบทซ้ำพูดกันแล้ว ${nameOf(m, target)} ยังน่าสงสัยอยู่ดี`]
  }
  // Either of the two may have something else to answer for, which stays closer to the talk than a third name.
  const target = 'target' in intent ? intent.target : intent.type === 'side' ? intent.against : null
  const role = rolePoint(m.facts.held, intent)
  for (const id of ranked(m.score, m.prey.filter((other) => other !== target && other !== m.friend && m.facts.held.get(other)?.role === role && !hasBacked(m, other) && !believesIn(m.facts, m.me, other, m.view.day)))) {
    const reason = somethingNew(m, id)
    if (reason !== null) return [{ type: 'accuse', target: id, reason }, `เรื่องบทซ้ำพูดกันแล้ว แต่ ${nameOf(m, id)} ยังมีอีกเรื่องที่ไม่มีใครพูด`]
  }
  return elsewhere(m, target)
}

/** Hardly worth a change of subject: a role kept to oneself, or one that somebody else has copied. */
const isThin = (m: Mind, target: PlayerId, reason: Reason): boolean => reason.kind === 'hid_role' || (reason.kind === 'same_role' && saidFirst(m.facts, target, reason.with))
/** Something true about them that nobody has made much of today. Old stories can wait when they have just fallen apart. */
function somethingNew(m: Mind, target: PlayerId): Reason | null {
  const isBeside = snappedOn(m.facts, target, m.view.day)
  const isCub = hasConfessed(m.facts, target)
  const reasons = reasonsAgainst(m.facts, m.me, target).filter((r) => !isThin(m, target, r) && (!isBeside || OF_AN_OUTBURST.includes(r.kind)) && (!isCub || SINCE_THEN.includes(r.kind)) && !(r.kind === 'accused_me' && r.day === m.view.day) && voicesFor(m, pointOf(m.facts, { type: 'accuse', target, reason: r }) ?? '').length < ENOUGH)
  const told = m.facts.said.flatMap((s) => (s.speaker === m.me && 'reason' in s.intent && s.intent.target === target ? [JSON.stringify(s.intent.reason)] : []))
  const left = reasons.filter((r) => !told.includes(JSON.stringify(r)))
  return left.length > 0 ? reasonFrom(m, left, target) : null
}

/** With a point made twice and no answer yet, it is their turn. */
function letThemSpeak(m: Mind, voices: readonly PlayerId[], line: Line): Line {
  const [intent] = line
  if (intent.type !== 'accuse' || intent.betrays || isThin(m, intent.target, intent.reason)) return line
  const { target } = intent
  const raised = m.facts.said.findIndex((s) => s.day === m.view.day && voices.includes(s.speaker) && pointOf(m.facts, s.intent) === pointOf(m.facts, intent))
  const hasAnswered = m.facts.said.slice(raised).some((s) => s.speaker === target && s.intent.type === 'deny')
  return hasAnswered ? line : [{ type: 'question', target, reason: intent.reason }, `พูดเรื่องเดียวกันหลายคนแล้ว ให้ ${nameOf(m, target)} ตอบก่อนดีกว่า`]
}

/** Leaves someone alone and turns to whoever else there is something to say about, or to nobody. */
function elsewhere(m: Mind, target: PlayerId | null): Line {
  const asked = askInTurn(m, 1)
  if (asked) return asked
  const other = suspectAmong(m, m.prey.filter((id) => id !== target && id !== m.friend && !hasBacked(m, id) && !believesIn(m.facts, m.me, id, m.view.day)))
  const isFar = other !== undefined && !peopleAtHand(m.facts, m.view.day).includes(other)
  const reason = other === undefined || m.score[other]! < ELSEWHERE - m.p.boldness || (isFar && !chance(m, CHANGES_SUBJECT)) ? null : somethingNew(m, other)
  if (reason === null) return [{ type: 'remark' }, 'เรื่องนี้พูดกันไปหลายคนแล้ว ไม่ต้องย้ำอีก']
  return [{ type: 'accuse', target: other!, reason }, `เรื่องนั้นพูดกันไปหลายคนแล้ว ยังมี ${nameOf(m, other!)} ที่ไม่มีใครพูดถึง`]
}
/** How suspicious someone must look before a bold or a timid player changes the subject to them. */
const ELSEWHERE = 1.6
/** How often anyone does so when the last line had nothing to do with it. */
const CHANGES_SUBJECT = 0.3

/*
 * Answers that answer, and sides that are not swapped without a word. What someone said earlier today
 * binds them until something new comes out.
 */

/** A role is no answer to "what do you think", though what an inspection found may well be. */
const isBesideThePoint = (reply: SpeechIntent, question: SpeechIntent): boolean => isMild(question) && (reply.type === 'claim_role' || reply.type === 'claim_guard')

/** Whoever told the others not to fall for a jester does not do so themself the same day. */
const OWN_WARNING = 1.5
/** Whether nobody has turned to me today, not even with a friendly question. There is nothing unprompted about an answer. */
const isUnasked = (m: Mind): boolean => !m.facts.said.some((s) => s.day === m.view.day && s.intent.type !== 'vote' && attackedBy(s.intent) === m.me)
const hasWarnedToday = (m: Mind, id: PlayerId): boolean => doneToday(m, (i) => i.type === 'warn' && i.target === id) > 0

/** What keeps someone from voting for a person whose answer they accepted a while ago. It is less than having stood up for them. */
const FORGIVEN = 1.2
function hasForgiven(m: Mind, id: PlayerId): boolean {
  const at = m.facts.said.findLastIndex((s) => s.day === m.view.day && s.speaker === m.me && 'target' in s.intent && s.intent.target === id)
  return at >= 0 && m.facts.said[at]!.intent.type === 'accept' && !m.facts.said.slice(at + 1).some((s) => (s.speaker === id && isNews(s.intent)) || (s.intent.type === 'claim_result' && s.intent.target === id))
}

/** One of these to clear with an inspection. Nobody finds that someone is no wolf whom they have been after all day. */
function notPursued(m: Mind, ids: readonly PlayerId[]): PlayerId | null {
  const left = ids.filter((id) => !stoodAgainst(m, id))
  return left.length > 0 ? pick(m.rng, left) : null
}
