import { isWolf } from '../engine/game.ts'
import { pick, type Rng } from '../engine/rng.ts'
import type { ClaimedRole, PlayerId, PlayerView, Reason, Role, SpeechIntent } from '../engine/types.ts'
import {
  accusersOf,
  answersTo,
  attackedBy,
  claimants,
  quarrelWithout,
  readFacts,
  reasonsAgainst,
  targetsOf,
  unanswered,
  type Facts,
  type Said,
} from './facts.ts'
import type { Personality } from './personality.ts'
import { topicsOf, URGENT, voicesAgainst, weighedIn, type Topic } from './topic.ts'
import { stressOf } from './stress.ts'
import { ranked, suspicionOf, type Suspicion } from './suspicion.ts'

export interface Decision<T> {
  readonly value: T
  /** What the character was really thinking at this moment. Secret until the reveal. */
  readonly thought: string
  readonly suspicion: Suspicion
  /** From 0 to 1. */
  readonly stress: number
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
}

function think(view: PlayerView, p: Personality, rng: Rng): Mind {
  const facts = readFacts(view)
  const me = view.self
  const others = facts.alive.filter((id) => id !== me)
  const prey = others.filter((id) => !view.pack?.includes(id))
  return { view, facts, me, p, rng, score: suspicionOf(view, facts, p), stress: stressOf(view, me, p), others, prey }
}

const nameOf = (m: Mind, id: PlayerId) => m.view.players[id]!.name
const chance = (m: Mind, probability: number) => m.rng() < probability

type Line = readonly [SpeechIntent, string]

function reasonFor(m: Mind, target: PlayerId): Reason {
  return reasonFrom(m, reasonsAgainst(m.facts, m.me, target), target)
}

function reasonFrom(m: Mind, all: readonly Reason[], target: PlayerId): Reason {
  // Bring up something new before repeating oneself.
  const used = new Set(m.facts.said.flatMap((s) => (s.speaker === m.me && 'reason' in s.intent && s.intent.target === target ? [JSON.stringify(s.intent.reason)] : [])))
  const unused = all.filter((r) => !used.has(JSON.stringify(r)))
  const found = unused.length > 0 ? unused : all
  const seer = found.find((r) => r.kind === 'seer_said')
  if (seer && chance(m, 0.7)) return seer
  return found.length > 0 ? pick(m.rng, found) : { kind: 'gut' }
}

const accuse = (m: Mind, target: PlayerId, why: string): Line => [
  { type: 'accuse', target, reason: reasonFor(m, target) },
  why,
]

const myClaims = (m: Mind) => m.facts.claims.filter((c) => c.speaker === m.me)
const isAlive = (m: Mind, id: PlayerId) => m.facts.alive.includes(id)

const accusedToday = (m: Mind) => accusersOf(m.facts, m.me, m.view.day).filter((id) => isAlive(m, id))
const hasClaimed = (m: Mind) =>
  m.facts.story.has(m.me) || ['seer', 'bodyguard', 'jester'].includes(m.facts.introduced.get(m.me) ?? '')
/** Called themself the seer when everyone met. */
const metAsSeer = (m: Mind) => m.facts.introduced.get(m.me) === 'seer'

/** Cornered people sometimes claim a role to make others think twice about voting for them. */
function bluffRole(m: Mind): Line | null {
  const { role } = m.view
  if (role === 'bodyguard' || role === 'seer' || hasClaimed(m)) return null
  const jester = { wolf: 0.02 + m.p.deceit * 0.08, cub: 0.06 + m.p.deceit * 0.16, jester: 0.1, villager: m.p.deceit > 0.5 ? 0.06 : 0 }[role]
  if (chance(m, jester * (0.7 + m.stress))) {
    if (role === 'jester') return [{ type: 'claim_role', role: 'jester' }, 'บอกความจริงไปเลยว่าเป็นตัวตลก คนจะได้คิดว่าเราโกหกแล้วโหวตเรา']
    return [{ type: 'claim_role', role: 'jester' }, 'โดนรุมแล้ว แกล้งเป็นตัวตลก คนจะได้ไม่กล้าโหวตเรา']
  }
  if (m.view.mode !== 'easy' && m.p.deceit > 0.6 && chance(m, 0.15)) {
    return [{ type: 'claim_role', role: 'bodyguard' }, 'โดนรุมแล้ว อ้างเป็นบอดี้การ์ดขู่ไว้ก่อน ทั้งที่ไม่ได้เป็น']
  }
  return null
}

/** A villager may pose as the seer, to draw the wolf's attack or to get out of trouble. */
function villagerPose(m: Mind): Line | null {
  if (m.p.deceit < 0.55 || hasClaimed(m) || m.facts.seerClaimers.size > 0 || !chance(m, 0.02)) return null
  const byTrust = ranked(m.score, m.others)
  return chance(m, 0.75)
    ? fakeResult(m, byTrust.at(-1)!, false, 'แกล้งเป็นผู้หยั่งรู้ ล่อให้หมาป่ามาฆ่าเราแทนตัวจริง')
    : fakeResult(m, byTrust[0]!, true, `แกล้งเป็นผู้หยั่งรู้ กดดัน ${nameOf(m, byTrust[0]!)} ที่เราสงสัยอยู่แล้ว`)
}

/** Whoever posed as the seer needs a new result each day, or the story falls apart. */
function keepPosing(m: Mind): Line | null {
  const mine = myClaims(m)
  if (m.view.role === 'seer' || (mine.length === 0 && !metAsSeer(m)) || mine.some((c) => c.night === m.view.day) || !chance(m, 0.35)) return null
  const fresh = m.others.filter((id) => !mine.some((c) => c.target === id))
  if (fresh.length === 0) return null
  const accuses = !mine.some((c) => c.isWolf) && chance(m, 0.4)
  const target = isWolf(m.view.role) && accuses ? scapegoat(m, fresh.filter((id) => m.prey.includes(id))) : pick(m.rng, fresh)
  if (target === undefined) return null
  return fakeResult(m, target, accuses, `อ้างเป็นผู้หยั่งรู้ไปแล้ว ต้องปั้นผลตรวจเรื่อง ${nameOf(m, target)} ต่อให้เนียน`)
}

/** Answers everyone who is waiting at once, starting from the most serious thing said. */
function denyAll(m: Mind, waiting: readonly Said[]): Line {
  const gravity = ({ intent }: Said) =>
    intent.type === 'claim_result' ? 3 : 'reason' in intent && intent.reason.kind !== 'gut' ? 2 : intent.type === 'question' ? 0 : 1
  const [main, ...rest] = [...waiting].reverse().sort((a, b) => gravity(b) - gravity(a))
  const accuser = main!.speaker
  const also = rest.map((s) => s.speaker)
  if (also.length === 0) return [{ type: 'deny', accuser }, `${nameOf(m, accuser)} เล่นงานเรา ต้องแก้ตัว`]
  return [{ type: 'deny', accuser, also }, `โดน ${waiting.length} คนเล่นงานพร้อมกัน ต้องตอบทีเดียว`]
}

/** What an ordinary villager would say. Other roles fall back to this to blend in. */
function villagerTalk(m: Mind): Line {
  const accusers = accusedToday(m)
  const waiting = unanswered(m.facts, m.me, m.view.day)
  if (waiting.length > 0) {
    const bluff = new Set(accusers).size > 1 ? bluffRole(m) : null
    return bluff ?? denyAll(m, waiting)
  }

  // Jumpy people do this too, so an unprompted denial never proves a jester.
  if (accusers.length === 0 && chance(m, 0.01 + m.p.paranoia * 0.02 + m.stress * 0.02)) {
    return [{ type: 'deny', accuser: null }, 'กลัวโดนเพ่งเล็ง เลยรีบออกตัวไว้ก่อน']
  }

  const [first, ...rest] = ranked(m.score, m.others)
  if (first === undefined) return [{ type: 'remark' }, 'ไม่มีอะไรจะพูด']
  // Among near-equal suspects, speak about one there is something concrete to say about.
  const close = [first, ...rest.filter((id) => m.score[first]! - m.score[id]! < 0.4)]
  // Once a few people have gone after someone, there is more to learn from looking elsewhere.
  const open = [first, ...rest].filter((id) => m.score[first]! - m.score[id]! < 1.5 && voicesAgainst(m.facts, id, m.view.day) < 3)
  const pool = voicesAgainst(m.facts, first, m.view.day) >= 3 && open.length > 0 && chance(m, 0.75) ? open : close
  const top = pool.find((id) => reasonsAgainst(m.facts, m.me, id).length > 0) ?? pool[0]!
  const strength = m.score[top]!
  const name = nameOf(m, top)
  if (strength > 2.6 - m.p.boldness) return accuse(m, top, `สงสัย ${name} มากพอจะกล่าวหาตรงๆ`)
  if (!chance(m, m.p.talkative + 0.35)) return [{ type: 'remark' }, `ยังไม่แน่ใจ ขอดูไปก่อน เอียงไปทาง ${name} นิดๆ`]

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

const plainVillagerTalk = (m: Mind): Line => keepPosing(m) ?? villagerPose(m) ?? villagerTalk(m)

function seerTalk(m: Mind): Line {
  const results = m.view.seerResults ?? []
  const wolf = results.find((r) => r.isWolf && isAlive(m, r.target))
  const claimed = myClaims(m).length > 0 || metAsSeer(m)
  // Some seers answer a pretender at once. Others let the lie run and wait for a better moment.
  const pretenders = m.facts.claims.filter((c) => c.speaker !== m.me)
  const mustObject = pretenders.some((c) => (c.target === m.me && c.isWolf) || results.some((r) => r.target === c.target && r.isWolf !== c.isWolf))
  const rival = mustObject || (m.p.boldness > 0.45 && [...m.facts.seerClaimers].some((id) => id !== m.me))
  const reveal =
    claimed ||
    (wolf !== undefined && (m.p.boldness > 0.55 || m.view.day >= 2)) ||
    (results.length > 0 && (rival || accusedToday(m).length > 1 || m.view.day >= 3 || m.stress > 0.7))

  const opening = !m.facts.said.some((s) => s.day === m.view.day && s.speaker === m.me)
  if (reveal && (opening || claimed || rival || accusedToday(m).length > 1)) {
    const told = new Set(myClaims(m).map((c) => c.target))
    const next = wolf && !told.has(wolf.target) ? wolf : results.find((r) => !told.has(r.target))
    if (next) {
      return [
        { type: 'claim_result', night: next.day, target: next.target, isWolf: next.isWolf },
        next.isWolf ? `เจอหมาป่าแล้ว คือ ${nameOf(m, next.target)} ต้องเปิดตัว` : `เปิดตัวบอกผลที่ตรวจได้ ให้คนเชื่อ`,
      ]
    }
    if (wolf) {
      return [{ type: 'accuse', target: wolf.target, reason: { kind: 'seer_said', by: m.me } }, 'ย้ำผลตรวจ ต้องโหวตหมาป่าให้ออก']
    }
  }
  if (wolf) return accuse(m, wolf.target, `รู้ว่า ${nameOf(m, wolf.target)} เป็นหมาป่า แต่ยังไม่อยากเปิดตัว บอกใบ้ไปก่อน`)
  const innocent = results.find((r) => !r.isWolf && isAlive(m, r.target) && !stoodAgainst(m, r.target) && accusersOf(m.facts, r.target, m.view.day).length > 0)
  if (innocent) {
    return [
      { type: 'defend', target: innocent.target, reason: { kind: 'gut' } },
      `ตรวจแล้ว ${nameOf(m, innocent.target)} ไม่ใช่หมาป่า ช่วยกันไว้โดยไม่เปิดตัว`,
    ]
  }
  return villagerTalk(m)
}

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
  if (hasClaimed(m)) return null
  const namedFriend = m.facts.claims.find((c) => c.isWolf && isAlive(m, c.speaker) && isAlive(m, c.target) && m.view.pack?.includes(c.target))
  if (namedFriend && m.p.deceit > 0.5 && chance(m, 0.25)) {
    return fakeResult(m, namedFriend.speaker, true, `${nameOf(m, namedFriend.speaker)} จับเพื่อนเราได้ อ้างเป็นผู้หยั่งรู้สวนเพื่อช่วยเพื่อน`)
  }
  if (seerSpent(m) && m.p.deceit > 0.4 && chance(m, 0.2)) {
    const target = scapegoat(m, m.prey)
    if (target !== undefined) return fakeResult(m, target, true, `คนที่อ้างเป็นผู้หยั่งรู้ตายแล้ว ไม่มีใครค้าน สวมรอยแล้วชี้ ${nameOf(m, target)} ที่คนสงสัยอยู่`)
  }
  return null
}

function wolfTalk(m: Mind): Line {
  const exposer = m.facts.claims.findLast((c) => c.target === m.me && c.isWolf && isAlive(m, c.speaker))
  if (exposer) {
    if (!hasClaimed(m) && chance(m, 0.25 + m.p.deceit * 0.35)) {
      return fakeResult(m, exposer.speaker, true, `โดน ${nameOf(m, exposer.speaker)} จับได้ สวนกลับว่าเราต่างหากคือผู้หยั่งรู้`)
    }
    const bluff = bluffRole(m)
    if (bluff) return bluff
    return accuse(m, exposer.speaker, `ต้องทำให้ ${nameOf(m, exposer.speaker)} ดูเป็นคนโกหก`)
  }

  const pose = keepPosing(m) ?? wolfPose(m)
  if (pose) return pose

  const accusers = accusedToday(m)
  const bluff = new Set(accusers).size > 1 ? bluffRole(m) : null
  if (bluff) return bluff

  const crowd = m.prey
    .map((id) => ({ id, n: accusersOf(m.facts, id, m.view.day).length }))
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n)[0]
  if (crowd && chance(m, 0.15 * (1 - m.p.deceit))) return accuse(m, crowd.id, `มีคนสงสัย ${nameOf(m, crowd.id)} อยู่แล้ว เกาะกระแสไป`)
  const friends = m.others.filter((id) => !stoodAgainst(m, id))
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
  const claimed = m.facts.story.get(m.me) === 'bodyguard'
  if (!claimed && (accusers.length > 1 || (accusers.length === 1 && chance(m, m.p.boldness * 0.4)))) {
    return save
      ? [{ type: 'claim_guard', night: save.day, target: save.target }, 'โดนสงสัยหนัก เปิดตัวพร้อมหลักฐานว่ากันสำเร็จ']
      : [{ type: 'claim_role', role: 'bodyguard' }, 'โดนสงสัยหนัก ต้องเปิดตัวกันโดนโหวต']
  }
  const spoke = m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'defend' && s.intent.reason.kind === 'no_death')
  if (save && !spoke && !stoodAgainst(m, save.target) && isAlive(m, save.target) && save.target !== m.me && chance(m, 0.75 - m.p.deceit * 0.5)) {
    return [
      { type: 'defend', target: save.target, reason: { kind: 'no_death', day: save.day } },
      `เรากัน ${nameOf(m, save.target)} สำเร็จ คนนี้ไม่ใช่หมาป่าแน่ เผลอพูดเป็นนัยออกไป`,
    ]
  }
  return villagerTalk(m)
}

function jesterTalk(m: Mind): Line {
  const more = keepPosing(m)
  if (more) return more
  const roll = m.rng()
  const someone = pick(m.rng, m.others)
  if (roll < 0.12 && accusedToday(m).length === 0) return [{ type: 'deny', accuser: null }, 'ร้อนตัวทั้งที่ยังไม่มีใครว่า ให้คนเอะใจ']
  if (roll < 0.16 && !hasClaimed(m)) {
    return fakeResult(m, someone, chance(m, 0.5), 'อ้างเป็นผู้หยั่งรู้แบบมีพิรุธ ล่อให้คนโหวตเรา')
  }
  if (roll < 0.26) {
    return [{ type: 'accuse', target: someone, reason: { kind: 'gut' } }, `กล่าวหา ${nameOf(m, someone)} ลอยๆ ให้ดูไม่น่าเชื่อ`]
  }
  const [top] = ranked(m.score, m.others)
  if (roll < 0.32 && !stoodAgainst(m, top!)) {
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
  const thought =
    role === null ? 'ยังไม่อยากให้ใครรู้บท เลี่ยงไว้ก่อน'
    : role === view.role ? `บอกไปตามจริงว่าเป็น${ROLE_THOUGHT[role]}`
    : `บอกว่าเป็น${ROLE_THOUGHT[role]}ไปก่อน ของจริงเก็บไว้`
  return { value: { type: 'introduce', role }, thought, suspicion: m.score, stress: m.stress }
}

/** Small talk before the first night. Nothing has happened yet, so nobody is accused. */
export function decideChat(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const [value, thought] = chat(m)
  return { value, thought, suspicion: m.score, stress: m.stress }
}

function chat(m: Mind): Line {
  const asked = unanswered(m.facts, m.me, m.view.day)
  if (asked.length > 0) return denyAll(m, asked)
  const reply = answersTo(m.facts, m.me, m.view.day).at(-1)
  const point = reply && myPointAgainst(m, reply.speaker)
  if (reply && point && point.kind !== 'gut' && chance(m, 0.4)) {
    return [{ type: 'press', target: reply.speaker, reason: point }, `${nameOf(m, reply.speaker)} ตอบเลี่ยงไปหน่อย ถามต่อ`]
  }

  const quiet = m.others.find((id) => m.facts.introduced.get(id) === null && doneToday(m, (i) => 'target' in i && i.target === id) === 0)
  if (quiet !== undefined && chance(m, 0.55)) return [{ type: 'question', target: quiet, reason: { kind: 'hid_role' } }, `${nameOf(m, quiet)} ไม่ยอมบอกบท น่าถามต่อ`]
  const doubt = disputeClaim(m)
  if (doubt) return doubt
  const other = pick(m.rng, m.others)
  if (m.facts.introduced.get(other) === 'villager' && chance(m, 0.25)) {
    return [{ type: 'dispute', target: other, role: 'villager' }, `ใครๆ ก็บอกว่าเป็นชาวบ้าน ลองแหย่ ${nameOf(m, other)} ดู`]
  }
  if (chance(m, 0.5)) return [{ type: 'question', target: other, reason: { kind: 'gut' } }, `อยากรู้ว่า ${nameOf(m, other)} คิดยังไง`]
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
      return 0.03
    case 'villager':
      return m.p.deceit > 0.6 ? 0.012 : 0
    default:
      return 0
  }
}

/** "Vote me out and I take you with me." It may be the truth or a desperate lie. */
function threaten(m: Mind): Line | null {
  if (m.view.mode !== 'hard' || m.facts.threats.has(m.me)) return null
  const exposer = m.facts.claims.findLast((c) => c.target === m.me && c.isWolf && isAlive(m, c.speaker))
  const against = new Set(accusedToday(m))
  if (!exposer && against.size < 3) return null
  if (!chance(m, nerveToThreaten(m, exposer !== undefined))) return null
  const target = exposer?.speaker ?? best(m, [...against], (id) => (m.facts.seerClaimers.has(id) ? 2 : 0) + m.rng())
  if (m.view.pack?.includes(target)) return null
  const name = nameOf(m, target)
  return [
    { type: 'threaten', target },
    m.view.role === 'cub' ? `ปิดต่อไปก็ไม่รอด เปิดบทลูกหมาป่าขู่ ${name} ให้คนไม่กล้าโหวต` : `แกล้งเป็นลูกหมาป่า ขู่ว่าจะลาก ${name} ไปด้วย คนจะได้ไม่กล้าโหวตเรา`,
  ]
}

const TALK = { wolf: wolfTalk, cub: wolfTalk, seer: seerTalk, bodyguard: bodyguardTalk, jester: jesterTalk, villager: plainVillagerTalk }

export function decideSpeech(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const usual = TALK[view.role](m)
  const [value, thought] = pressing(m, usual) ?? joinIn(m) ?? usual
  return { value, thought, suspicion: m.score, stress: m.stress }
}

/** What cannot wait: a claim worth making, or an attack that needs an answer. */
function pressing(m: Mind, usual: Line, closing = false): Line | null {
  const threat = threaten(m)
  if (threat) return threat
  if (usual[0].type.startsWith('claim')) return usual
  const waiting = unanswered(m.facts, m.me, m.view.day)
  return waiting.length > 0 ? answerAttack(m, waiting, closing) : null
}

/**
 * How likely someone is to take up what the table is talking about. Bold people change the
 * subject more, and a small matter wears thin once a few people have had their say.
 */
function drawnBy(m: Mind, { kind, heat, subject }: Topic): number {
  if (kind === 'wolf_claim' || kind === 'threat') return 1 - 0.05 * m.p.boldness
  const pull = heat >= URGENT ? 0.85 : heat >= 4 ? 0.7 : heat >= 2 ? 0.45 : 0.1
  const worn = Math.max(0, voicesAgainst(m.facts, subject, m.view.day) - 1) * 0.3
  return pull - 0.2 * m.p.boldness - worn
}

/** Has a say on the hottest topic before starting anything new. */
function joinIn(m: Mind): Line | null {
  const topic = topicsOf(m.facts, m.view.day).find((t) => t.subject !== m.me && t.by !== m.me && !weighedIn(m.facts, m.me, t))
  if (!topic || !chance(m, drawnBy(m, topic))) return null
  switch (topic.kind) {
    case 'wolf_claim':
      return onWolfClaim(m, topic)
    case 'threat':
      return onThreat(m, topic)
    case 'false_claim':
      return [
        { type: 'accuse', target: topic.subject, reason: { kind: 'false_claim', about: topic.by } },
        `${nameOf(m, topic.subject)} อ้างผลตรวจผิด ต้องเอาเรื่องนี้ให้ชัด`,
      ]
    case 'role_claim':
      return onRoleClaim(m, topic)
    case 'attack':
      return onAttack(m, topic)
  }
}

const hasDisputed = (m: Mind, target: PlayerId, role: ClaimedRole) =>
  m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'dispute' && s.intent.target === target && s.intent.role === role)
/** Whether I went after this player today. An open question does not count. */
const stoodAgainst = (m: Mind, id: PlayerId) =>
  m.facts.said.some(
    (s) => s.day === m.view.day && s.speaker === m.me && attackedBy(s.intent) === id && !(s.intent.type === 'question' && s.intent.reason.kind === 'gut'),
  )
/** Nobody stands up for someone they went after the same day. */
const vouch = (m: Mind, target: PlayerId, why: string): Line | null =>
  stoodAgainst(m, target) ? null : [{ type: 'defend', target, reason: { kind: 'gut' } }, why]
/** Whether these two have already answered each other today. */
const areQuarrelling = (m: Mind, attacker: PlayerId, target: PlayerId) =>
  isAlive(m, attacker) && isAlive(m, target) &&
  m.facts.said.some((s) => s.day === m.view.day && s.speaker === target && ((s.intent.type === 'deny' && (s.intent.accuser === attacker || s.intent.also?.includes(attacker))) || attackedBy(s.intent) === attacker))

/** Someone named a wolf: believe it, doubt it, or put it to the one who was named. */
function onWolfClaim(m: Mind, { subject, by }: Topic): Line | null {
  const [named, claimant] = [nameOf(m, subject), nameOf(m, by)]
  const reason: Reason = { kind: 'seer_said', by }
  const believes = !isAlive(m, by) || m.score[subject]! + 0.4 > m.score[by]!
  if (believes && m.score[subject]! > -50) {
    if (areQuarrelling(m, by, subject) && chance(m, 0.4)) return [{ type: 'side', with: by, against: subject }, `เชื่อผลตรวจของ ${claimant} มากกว่าคำแก้ตัวของ ${named}`]
    if (chance(m, 0.3)) return [{ type: 'question', target: subject, reason }, `${claimant} บอกว่า ${named} เป็นหมาป่า ต้องให้ ${named} ตอบ`]
    return [{ type: 'accuse', target: subject, reason }, `${claimant} ตรวจเจอ ${named} เรื่องนี้ใหญ่กว่าเรื่องอื่น`]
  }
  if (!isAlive(m, by)) return vouch(m, subject, `ไม่เชื่อผลตรวจของ ${claimant} คิดว่า ${named} ไม่ใช่`)
  if (!hasDisputed(m, by, 'seer') && chance(m, 0.7)) return [{ type: 'dispute', target: by, role: 'seer' }, `ไม่เชื่อว่า ${claimant} เป็นผู้หยั่งรู้จริง`]
  if (areQuarrelling(m, by, subject)) return [{ type: 'side', with: subject, against: by }, `เชื่อ ${named} มากกว่าผลตรวจของ ${claimant}`]
  return vouch(m, subject, `ไม่เชื่อผลตรวจของ ${claimant} คิดว่า ${named} ไม่ใช่`)
}

/** Someone calls themself the cub: call the bluff, or take them at their word. */
function onThreat(m: Mind, { subject, by }: Topic): Line {
  const name = nameOf(m, subject)
  if (!hasDisputed(m, subject, 'cub') && chance(m, 0.35 + m.p.boldness * 0.25)) {
    return [{ type: 'dispute', target: subject, role: 'cub' }, `${name} ขู่ให้กลัวมากกว่า ไม่น่าใช่ลูกหมาป่าจริง`]
  }
  return [{ type: 'accuse', target: subject, reason: { kind: 'claimed_cub' } }, `${name} บอกเองว่าเป็นหมาป่า จะขู่ลาก ${nameOf(m, by)} ก็ช่าง`]
}

function onRoleClaim(m: Mind, { subject }: Topic): Line | null {
  const role = m.facts.story.get(subject)
  if (!role) return null
  const doubt = 0.1 + m.p.paranoia * 0.3 + (role === 'seer' && m.facts.seerClaimers.size > 1 ? 0.35 : 0) + (m.score[subject]! > 2 ? 0.2 : 0)
  if (m.score[subject]! > -50 && !hasDisputed(m, subject, role) && chance(m, doubt)) {
    return [{ type: 'dispute', target: subject, role }, `${nameOf(m, subject)} เพิ่งอ้างบท ยังไม่อยากเชื่อง่ายๆ`]
  }
  return chance(m, 0.6) ? vouch(m, subject, `${nameOf(m, subject)} กล้าเปิดตัว น่าจะเชื่อได้`) : null
}

function onAttack(m: Mind, { subject, by }: Topic): Line | null {
  const [named, attacker] = [nameOf(m, subject), nameOf(m, by)]
  const rank = ranked(m.score, m.others).indexOf(subject)
  if (areQuarrelling(m, by, subject) && by !== subject && chance(m, 0.5)) {
    const [against, friend] = m.score[by]! > m.score[subject]! ? [by, subject] : [subject, by]
    return [{ type: 'side', with: friend, against }, `${attacker} กับ ${named} เถียงกัน เราไม่ไว้ใจ ${nameOf(m, against)} มากกว่า`]
  }
  if (rank < m.others.length / 2) {
    const reason = reasonFor(m, subject)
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

/** Hits back with something the attacker did, or answers the point. */
function answerAttack(m: Mind, waiting: readonly Said[], closing: boolean): Line {
  const attacker = waiting.at(-1)!.speaker
  const name = nameOf(m, attacker)
  // "You accused me" is only worth saying about another day. Today everyone just heard it.
  const ammunition = reasonsAgainst(m.facts, m.me, attacker).filter((r) => r.kind !== 'accused_me' || r.day < m.view.day)
  const answered = doneToday(m, (i) => i.type === 'deny' && (i.accuser === attacker || (i.also?.includes(attacker) ?? false)))
  const temper = 0.2 + m.p.boldness * 0.25 + answered * 0.2 + m.stress * 0.35
  // One counterattack cannot answer several people, and a closing word should not start a new fight.
  if (waiting.length === 1 && !closing && ammunition.length > 0 && chance(m, temper)) return [{ type: 'accuse', target: attacker, reason: reasonFrom(m, ammunition, attacker) }, `${name} มาว่าเราก่อน ต้องสวนกลับ`]
  if (waiting.length > 1) return denyAll(m, waiting)
  return [{ type: 'deny', accuser: attacker }, answered > 0 ? `${name} ยังไม่เลิก ต้องเถียงให้จบ` : `${name} เล่นงานเรา ปล่อยไว้ไม่ได้`]
}

/** What I last held against `target` today, to repeat when their answer does not convince me. */
function myPointAgainst(m: Mind, target: PlayerId): Reason | null {
  const last = m.facts.said.findLast((s) => s.day === m.view.day && s.speaker === m.me && attackedBy(s.intent) === target)?.intent
  if (last === undefined) return null
  if (last.type === 'claim_result') return { kind: 'seer_said', by: m.me }
  return 'reason' in last ? last.reason : null
}

function judgeAnswer(m: Mind, reply: Said): Line | null {
  const other = reply.speaker
  const name = nameOf(m, other)
  const point = myPointAgainst(m, other)
  const convinced = !isWolf(m.view.role) && m.score[other]! < 1.4 && chance(m, 0.55 - m.p.paranoia * 0.25 - m.stress * 0.3)
  if (convinced && doneToday(m, (i) => i.type === 'accept' && i.target === other) === 0) {
    return [{ type: 'accept', target: other }, `${name} อธิบายแล้วฟังขึ้น ลดความสงสัยลงหน่อย`]
  }
  if (point && chance(m, 0.45 + m.p.boldness * 0.35 + m.stress * 0.3)) return [{ type: 'press', target: other, reason: point }, `คำตอบของ ${name} ยังไม่น่าพอใจ ต้องจี้ต่อ`]
  return null
}

function takeSide(m: Mind): Line | null {
  const quarrel = quarrelWithout(m.facts, m.me, m.view.day)
  if (!quarrel) return null
  const { attacker, target } = quarrel
  const [against, friend] = m.score[attacker]! > m.score[target]! ? [attacker, target] : [target, attacker]
  if (doneToday(m, (i) => i.type === 'side' && (i.against === against || i.with === against)) > 0 || !chance(m, 0.75)) return null
  return [{ type: 'side', with: friend, against }, `${nameOf(m, friend)} กับ ${nameOf(m, against)} เถียงกัน เราไม่ไว้ใจ ${nameOf(m, against)} มากกว่า`]
}

function disputeClaim(m: Mind): Line | null {
  const doubted = claimants(m.facts, m.me).find(({ player, role }) => {
    if (hasDisputed(m, player, role)) return false
    const rivals = role === 'seer' ? m.facts.seerClaimers.size : m.facts.jesterClaimers.size
    return chance(m, 0.1 + m.p.paranoia * 0.25 + (rivals > 1 ? 0.2 : 0) + (m.score[player]! > 2 ? 0.25 : 0))
  })
  if (!doubted) return null
  return [{ type: 'dispute', target: doubted.player, role: doubted.role }, `ไม่เชื่อที่ ${nameOf(m, doubted.player)} อ้างบท ต้องพูดให้คนอื่นระวัง`]
}

/** One turn in an open argument: answer an attack, press an answer, take a side, or start something new. */
export function decideArgument(view: PlayerView, p: Personality, rng: Rng, closing = false): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const [value, thought] = argue(m, closing)
  return { value, thought, suspicion: m.score, stress: m.stress }
}

function argue(m: Mind, closing: boolean): Line {
  const usual = TALK[m.view.role](m)
  const urgent = pressing(m, usual, closing)
  if (urgent) return urgent
  const reply = answersTo(m.facts, m.me, m.view.day).at(-1)
  const next = (reply && judgeAnswer(m, reply)) ?? joinIn(m) ?? disputeClaim(m) ?? takeSide(m)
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

/** What holds a voter back. Nobody but the jester gains from voting a jester out, and a cub takes someone along. */
function shield(m: Mind, id: PlayerId): number {
  if (isWolf(m.view.role)) return 0
  // Someone who begs to be voted out may well want it.
  const antics = m.facts.said.filter(
    (s) => s.speaker === id && ((s.intent.type === 'deny' && s.intent.accuser === null) || (s.day > 1 && s.intent.type === 'accuse' && s.intent.reason.kind === 'gut')),
  ).length
  const jester = (m.facts.jesterClaimers.has(id) ? 1.2 - m.p.paranoia * 0.8 : 0) + Math.min(antics, 3) * anticsWeight(m)
  // A threat weighs on everyone, and far more on whoever was named.
  const threatened = m.facts.threats.get(id)
  const fear = threatened === undefined ? 0 : threatened === m.me ? 1.2 * (1 - m.p.boldness) + m.stress * 1.2 : 0.4 * (1 - m.p.boldness) + m.stress * 0.4
  return jester + fear
}
/** Stressed people lean on the crowd. */
const herdOf = (m: Mind) => 0.8 - m.p.boldness * 0.6 + m.stress * 0.5

function reasonToVote(m: Mind, target: PlayerId): Reason {
  const reason = reasonFor(m, target)
  const crowd = new Set(accusersOf(m.facts, target, m.view.day).filter((id) => id !== m.me)).size
  return reason.kind === 'gut' && crowd >= 2 ? { kind: 'crowd' } : reason
}

/** The vote everyone declares once, with a reason. */
export function decideBallot(view: PlayerView, p: Personality, rng: Rng): Decision<VoteIntent> {
  const m = think(view, p, rng)
  const [target, thought] = chooseVote(m)
  return { value: { type: 'vote', target, reason: reasonToVote(m, target), from: null }, thought, suspicion: m.score, stress: m.stress }
}

function chooseVote(m: Mind): readonly [PlayerId, string] {
  const { view, p, rng } = m
  const mine = targetsOf(m.facts, m.me, view.day).filter((id) => m.others.includes(id))
  const known = view.seerResults?.find((r) => r.isWolf && m.others.includes(r.target))
  if (known) return [known.target, `${nameOf(m, known.target)} คือหมาป่า โหวตแน่นอน`]

  if (isWolf(view.role)) {
    // A friend who is going down anyway is worth more as an alibi.
    const doomed = view.pack?.find((id) => m.others.includes(id) && (heatOn(m, id) >= 4 || (tallyOf(m).get(id) ?? 0) >= 3))
    if (doomed !== undefined && chance(m, 0.25 + p.deceit * 0.45)) return [doomed, `${nameOf(m, doomed)} ไม่รอดแล้ว โหวตเพื่อนเอาตัวรอดไปก่อน`]
    const own = mine.findLast((id) => m.prey.includes(id))
    if (own !== undefined && chance(m, 0.7 + p.deceit * 0.4 - m.stress * 0.35)) return [own, `โหวตตามที่พูดไว้ จะได้ดูคงเส้นคงวา`]
    const target = best(m, m.prey, (id) => heatOn(m, id) + rng() * 0.5)
    return [target, `เกาะกระแสโหวต ${nameOf(m, target)} ให้คนอื่นออกแทน`]
  }
  if (view.role === 'jester' && chance(m, 0.15)) {
    const target = pick(rng, m.others)
    return [target, `โหวต ${nameOf(m, target)} แบบไม่เข้ากับที่พูด ให้ดูมีพิรุธ`]
  }
  const target = best(m, m.others, (id) => m.score[id]! - shield(m, id) + (mine.includes(id) ? 1 : 0) + heatOn(m, id) * herdOf(m) * 0.25 + rng() * (0.6 + m.stress * 0.8))
  return [target, `รวมทุกอย่างแล้ว ${nameOf(m, target)} น่าสงสัยที่สุด`]
}

/** After the argument about the votes. Null means the vote stands. */
export function decideRecount(view: PlayerView, p: Personality, rng: Rng): Decision<VoteIntent> | null {
  const m = think(view, p, rng)
  const from = m.facts.said.findLast((s) => s.day === view.day && s.speaker === m.me && s.intent.type === 'vote')?.intent
  if (from?.type !== 'vote') throw new Error('nobody can change a vote they never declared')
  const move = betterVote(m, from.target)
  if (!move) return null
  const [target, thought] = move
  return { value: { type: 'vote', target, reason: reasonToVote(m, target), from: from.target }, thought, suspicion: m.score, stress: m.stress }
}

function betterVote(m: Mind, current: PlayerId): readonly [PlayerId, string] | null {
  if (m.view.seerResults?.some((r) => r.isWolf && r.target === current) || m.view.role === 'jester') return null
  const tally = tallyOf(m)
  const votes = (id: PlayerId) => tally.get(id) ?? 0
  const rivals = m.others.filter((id) => id !== current && votes(id) >= 2)
  if (rivals.length === 0) return null
  if (isWolf(m.view.role)) {
    const marks = rivals.filter((id) => m.prey.includes(id))
    if (marks.length === 0 || !m.prey.includes(current)) return null
    const target = best(m, marks, (id) => votes(id) + m.rng() * 0.1)
    const friend = m.view.pack?.find((id) => votes(id) >= 2)
    if ((votes(m.me) < 2 && friend === undefined) || votes(target) < votes(current) || !chance(m, 0.75)) return null
    return [target, votes(m.me) >= 2 ? `คะแนนเราเริ่มเยอะ ย้ายไปดัน ${nameOf(m, target)} ให้ออกแทน` : `${nameOf(m, friend!)} กำลังจะโดน ย้ายไปดัน ${nameOf(m, target)} ช่วยเพื่อน`]
  }
  const value = (id: PlayerId) => m.score[id]! - shield(m, id) + votes(id) * herdOf(m) * 0.45
  const target = best(m, rivals, value)
  // A vote nobody shares decides nothing, so it is easier to give up.
  const wasted = votes(current) < 2 ? 1.5 : 0
  if (value(target) - value(current) + wasted < 0 || !chance(m, 0.6 + herdOf(m) * 0.5)) return null
  return [target, `ฟังที่เถียงกันแล้ว ${nameOf(m, target)} น่าสงสัยกว่า ${nameOf(m, current)}`]
}

/** Whom the cub takes along once it has been voted out. */
export function decideDrag(view: PlayerView, p: Personality, rng: Rng): Decision<PlayerId> {
  const m = think(view, p, rng)
  const promised = m.facts.threats.get(m.me)
  const named = new Set(m.facts.claims.filter((c) => c.isWolf && (c.target === m.me || view.pack?.includes(c.target))).map((c) => c.speaker))
  const target = best(
    m,
    m.prey,
    (id) =>
      (named.has(id) ? 4 : 0) + (m.facts.seerClaimers.has(id) ? 2 : 0) + (promised === id ? 2.5 : 0) +
      (m.facts.votes.some((v) => v.day === view.day && v.voter === id && v.target === m.me) ? 0.5 : 0) - m.score[id]! * 0.3 + rng() * 1.5,
  )
  const name = nameOf(m, target)
  const thought = named.has(target) ? `${name} จับเราได้ ลากไปด้วยกันให้หมู่บ้านไม่มีตา` : promised === target ? `ขู่ ${name} ไว้แล้ว ต้องทำตามที่พูด` : `ลาก ${name} ไปด้วย คนนี้อันตรายกับเพื่อนเราที่สุด`
  return { value: target, thought, suspicion: m.score, stress: m.stress }
}

/** The wolf's kill, the bodyguard's guard or the seer's inspection. */
export function decideNightTarget(view: PlayerView, p: Personality, rng: Rng): Decision<PlayerId> {
  const m = think(view, p, rng)
  const done = (value: PlayerId, thought: string) => ({ value, thought, suspicion: m.score, stress: m.stress })

  if (isWolf(view.role)) {
    const target = best(
      m,
      m.prey,
      (id) =>
        (m.facts.seerClaimers.has(id) ? 4 : 0) - m.score[id]! * 0.6 +
        (m.facts.guardClaimers.has(id) ? 1.5 : 0) +
        (m.facts.said.some((s) => s.speaker === id && s.intent.type === 'defend') ? 1.2 * p.deceit + 0.6 : 0) +
        (targetsOf(m.facts, id, view.day - 1).includes(m.me) ? 1.5 - p.deceit * 3 : 0) -
        (targetsOf(m.facts, m.me, view.day - 1).includes(id) ? 0.7 : 0) +
        rng() * 2.5,
    )
    return done(target, m.facts.seerClaimers.has(target) ? `กำจัด ${nameOf(m, target)} ที่อ้างเป็นผู้หยั่งรู้` : `คืนนี้เลือก ${nameOf(m, target)} คนนี้อันตรายต่อเรา`)
  }
  if (view.role === 'seer') {
    const seen = new Set(view.seerResults?.map((r) => r.target))
    const fresh = m.others.filter((id) => !seen.has(id))
    const target = best(m, fresh.length > 0 ? fresh : m.others, (id) => m.score[id]! + rng())
    return done(target, `ตรวจ ${nameOf(m, target)} เพราะยังคาใจ`)
  }
  if (view.role === 'bodyguard') {
    const allowed = m.facts.alive.filter((id) => id !== view.bodyguard!.lastGuard)
    const target = best(m, allowed, (id) =>
      id === m.me
        ? (accusersOf(m.facts, m.me, view.day - 1).length > 0 ? 1.5 : 0.8) + rng()
        : (m.facts.seerClaimers.has(id) ? 3 : 0) - Math.max(-2, Math.min(2, m.score[id]!)) * 0.5 + rng() * 1.5,
    )
    return done(target, target === m.me ? 'คืนนี้กันตัวเองไว้ก่อน' : `กัน ${nameOf(m, target)} คนนี้สำคัญหรือดูน่าไว้ใจ`)
  }
  throw new Error(`${view.role} has no night action`)
}
