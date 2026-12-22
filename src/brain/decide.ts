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
}

function think(view: PlayerView, p: Personality, rng: Rng): Mind {
  const facts = readFacts(view)
  const me = view.self
  return { view, facts, me, p, rng, score: suspicionOf(view, facts, p), stress: stressOf(view, me, p), others: facts.alive.filter((id) => id !== me) }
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
const deniedToday = (m: Mind) =>
  m.facts.said.some((s) => s.day === m.view.day && s.speaker === m.me && s.intent.type === 'deny')

/** Cornered people sometimes claim a role to make others think twice about voting for them. */
function bluffRole(m: Mind): Line | null {
  const { role } = m.view
  if (role === 'bodyguard' || role === 'seer' || hasClaimed(m)) return null
  const jester = { wolf: 0.08 + m.p.deceit * 0.2, jester: 0.1, villager: m.p.deceit > 0.5 ? 0.06 : 0 }[role]
  if (chance(m, jester * (0.7 + m.stress))) {
    if (role === 'jester') return [{ type: 'claim_role', role: 'jester' }, 'บอกความจริงไปเลยว่าเป็นตัวตลก คนจะได้คิดว่าเราโกหกแล้วโหวตเรา']
    return [{ type: 'claim_role', role: 'jester' }, 'โดนรุมแล้ว แกล้งเป็นตัวตลก คนจะได้ไม่กล้าโหวตเรา']
  }
  if (m.view.mode === 'full' && m.p.deceit > 0.6 && chance(m, 0.15)) {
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
  const target = pick(m.rng, fresh)
  const isWolf = !mine.some((c) => c.isWolf) && chance(m, 0.4)
  return fakeResult(m, target, isWolf, `อ้างเป็นผู้หยั่งรู้ไปแล้ว ต้องปั้นผลตรวจเรื่อง ${nameOf(m, target)} ต่อให้เนียน`)
}

/** What an ordinary villager would say. Other roles fall back to this to blend in. */
function villagerTalk(m: Mind): Line {
  const accusers = accusedToday(m)
  if (accusers.length > 0 && !deniedToday(m)) {
    const bluff = new Set(accusers).size > 1 ? bluffRole(m) : null
    if (bluff) return bluff
    const accuser = accusers.at(-1)!
    return [{ type: 'deny', accuser }, `${nameOf(m, accuser)} เล่นงานเรา ต้องแก้ตัว`]
  }

  // Jumpy people do this too, so an unprompted denial never proves a jester.
  if (accusers.length === 0 && chance(m, 0.01 + m.p.paranoia * 0.02 + m.stress * 0.02)) {
    return [{ type: 'deny', accuser: null }, 'กลัวโดนเพ่งเล็ง เลยรีบออกตัวไว้ก่อน']
  }

  const [first, ...rest] = ranked(m.score, m.others)
  if (first === undefined) return [{ type: 'remark' }, 'ไม่มีอะไรจะพูด']
  // Among near-equal suspects, speak about one there is something concrete to say about.
  const close = [first, ...rest.filter((id) => m.score[first]! - m.score[id]! < 0.4)]
  const top = close.find((id) => reasonsAgainst(m.facts, m.me, id).length > 0) ?? first
  const strength = m.score[top]!
  const name = nameOf(m, top)
  if (strength > 2.6 - m.p.boldness) return accuse(m, top, `สงสัย ${name} มากพอจะกล่าวหาตรงๆ`)
  if (!chance(m, m.p.talkative + 0.35)) return [{ type: 'remark' }, `ยังไม่แน่ใจ ขอดูไปก่อน เอียงไปทาง ${name} นิดๆ`]

  const trusted = ranked(m.score, m.others).at(-1)!
  if (accusersOf(m.facts, trusted, m.view.day).length > 0 && chance(m, 0.5)) {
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
  const rival = [...m.facts.seerClaimers].some((id) => id !== m.me)
  const reveal =
    claimed ||
    (wolf !== undefined && (m.p.boldness > 0.8 || m.view.day >= 3)) ||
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
  const innocent = results.find((r) => !r.isWolf && isAlive(m, r.target) && accusersOf(m.facts, r.target, m.view.day).length > 0)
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

function wolfTalk(m: Mind): Line {
  const claimed = myClaims(m)
  const exposer = m.facts.claims.find((c) => c.target === m.me && c.isWolf && isAlive(m, c.speaker))
  if (exposer) {
    if (claimed.length === 0 && chance(m, 0.8 + m.p.deceit * 0.2)) {
      return fakeResult(m, exposer.speaker, true, `โดน ${nameOf(m, exposer.speaker)} จับได้ สวนกลับว่าเราต่างหากคือผู้หยั่งรู้`)
    }
    if (!deniedToday(m)) return [{ type: 'deny', accuser: exposer.speaker }, 'โดนเปิดโปง ต้องปฏิเสธให้เนียน']
    return accuse(m, exposer.speaker, `ต้องทำให้ ${nameOf(m, exposer.speaker)} ดูเป็นคนโกหก`)
  }

  const more = keepPosing(m)
  if (more) return more
  const claimant = [...m.facts.seerClaimers].find((id) => id !== m.me && isAlive(m, id))
  if (!hasClaimed(m) && claimant !== undefined && m.p.deceit > 0.5 && chance(m, 0.2)) {
    return fakeResult(m, claimant, true, 'มีคนอ้างเป็นผู้หยั่งรู้ แย่งความน่าเชื่อถือด้วยการอ้างซ้อน')
  }
  if (!hasClaimed(m) && m.p.deceit > 0.5 && chance(m, m.view.day === 1 ? 0.02 : 0.05)) {
    const frame = pick(m.rng, m.others)
    return fakeResult(m, frame, chance(m, 0.5), `แกล้งเป็นผู้หยั่งรู้ ปั้นผลตรวจเรื่อง ${nameOf(m, frame)}`)
  }

  const accusers = accusedToday(m)
  const bluff = new Set(accusers).size > 1 ? bluffRole(m) : null
  if (bluff) return bluff
  if (accusers.length > 0 && !deniedToday(m) && chance(m, 0.75)) {
    return [{ type: 'deny', accuser: accusers.at(-1)! }, 'โดนสงสัย ต้องปัดออกจากตัว']
  }

  const crowd = m.others
    .map((id) => ({ id, n: accusersOf(m.facts, id, m.view.day).length }))
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n)[0]
  if (crowd && chance(m, 0.15 * (1 - m.p.deceit))) return accuse(m, crowd.id, `มีคนสงสัย ${nameOf(m, crowd.id)} อยู่แล้ว เกาะกระแสไป`)
  if (chance(m, 0.1)) {
    const friend = pick(m.rng, m.others)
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
  if (save && !spoke && isAlive(m, save.target) && save.target !== m.me && chance(m, 0.75 - m.p.deceit * 0.5)) {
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
  if (roll < 0.34) {
    return [{ type: 'accuse', target: someone, reason: { kind: 'gut' } }, `กล่าวหา ${nameOf(m, someone)} ลอยๆ ให้ดูไม่น่าเชื่อ`]
  }
  const [top] = ranked(m.score, m.others)
  if (roll < 0.44) {
    return [{ type: 'defend', target: top!, reason: { kind: 'gut' } }, `ปกป้อง ${nameOf(m, top!)} ที่น่าสงสัย ให้ตัวเองดูแปลกตาม`]
  }
  return villagerTalk(m)
}

/** How likely each role is to give each answer when asked who they are. The rest call themselves villagers. */
const INTRODUCTIONS: Readonly<Record<Role, Readonly<Partial<Record<ClaimedRole | 'hidden', number>>>>> = {
  villager: { hidden: 0.14, seer: 0.02, jester: 0.02, bodyguard: 0.02 },
  wolf: { hidden: 0.12, seer: 0.04, jester: 0.03, bodyguard: 0.04 },
  seer: { hidden: 0.24, seer: 0.05, jester: 0.01, bodyguard: 0.02 },
  bodyguard: { hidden: 0.24, seer: 0.02, jester: 0.01, bodyguard: 0.05 },
  jester: { hidden: 0.18, seer: 0.07, jester: 0.1, bodyguard: 0.03 },
}
const ROLE_THOUGHT: Readonly<Record<ClaimedRole, string>> = { villager: 'ชาวบ้าน', seer: 'ผู้หยั่งรู้', bodyguard: 'บอดี้การ์ด', jester: 'ตัวตลก' }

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
  const asked = unanswered(m.facts, m.me, m.view.day).at(-1)
  if (asked) return [{ type: 'deny', accuser: asked.speaker }, `${nameOf(m, asked.speaker)} ถามมา ต้องตอบ`]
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

const TALK = { wolf: wolfTalk, seer: seerTalk, bodyguard: bodyguardTalk, jester: jesterTalk, villager: plainVillagerTalk }

export function decideSpeech(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const [value, thought] = TALK[view.role](m)
  return { value, thought, suspicion: m.score, stress: m.stress }
}

/** Counts how often I already did this today. */
const doneToday = (m: Mind, test: (intent: SpeechIntent) => boolean) =>
  m.facts.said.filter((s) => s.day === m.view.day && s.speaker === m.me && test(s.intent)).length

/** Hits back with something the attacker did, or answers the point. */
function answerAttack(m: Mind, attack: Said): Line {
  const attacker = attack.speaker
  const name = nameOf(m, attacker)
  // "You accused me" is only worth saying about another day. Today everyone just heard it.
  const ammunition = reasonsAgainst(m.facts, m.me, attacker).filter((r) => r.kind !== 'accused_me' || r.day < m.view.day)
  const answered = doneToday(m, (i) => i.type === 'deny' && i.accuser === attacker)
  const temper = 0.2 + m.p.boldness * 0.25 + answered * 0.2 + m.stress * 0.35
  if (ammunition.length > 0 && chance(m, temper)) return [{ type: 'accuse', target: attacker, reason: reasonFrom(m, ammunition, attacker) }, `${name} มาว่าเราก่อน ต้องสวนกลับ`]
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
  const convinced = m.view.role !== 'wolf' && m.score[other]! < 1.4 && chance(m, 0.55 - m.p.paranoia * 0.25 - m.stress * 0.3)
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
    if (m.facts.said.some((s) => s.speaker === m.me && s.intent.type === 'dispute' && s.intent.target === player && s.intent.role === role)) return false
    const rivals = role === 'seer' ? m.facts.seerClaimers.size : m.facts.jesterClaimers.size
    return chance(m, 0.1 + m.p.paranoia * 0.25 + (rivals > 1 ? 0.2 : 0) + (m.score[player]! > 2 ? 0.25 : 0))
  })
  if (!doubted) return null
  return [{ type: 'dispute', target: doubted.player, role: doubted.role }, `ไม่เชื่อที่ ${nameOf(m, doubted.player)} อ้างบท ต้องพูดให้คนอื่นระวัง`]
}

/** One turn in an open argument: answer an attack, press an answer, take a side, or start something new. */
export function decideArgument(view: PlayerView, p: Personality, rng: Rng): Decision<SpeechIntent> {
  const m = think(view, p, rng)
  const [value, thought] = argue(m)
  return { value, thought, suspicion: m.score, stress: m.stress }
}

function argue(m: Mind): Line {
  const attack = unanswered(m.facts, m.me, m.view.day).at(-1)
  const usual = TALK[m.view.role](m)
  // Claims are worth more than an ordinary reply.
  if (usual[0].type.startsWith('claim')) return usual
  if (attack) return answerAttack(m, attack)
  const reply = answersTo(m.facts, m.me, m.view.day).at(-1)
  const next = (reply && judgeAnswer(m, reply)) ?? disputeClaim(m) ?? takeSide(m)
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
/** Nobody but the jester gains from voting a jester out, so the claim protects whoever makes it. */
const shield = (m: Mind, id: PlayerId) => (m.view.role !== 'wolf' && m.facts.jesterClaimers.has(id) ? 1.2 - m.p.paranoia * 0.8 : 0)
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

  if (view.role === 'wolf') {
    const own = mine.at(-1)
    if (own !== undefined && chance(m, 0.7 + p.deceit * 0.4 - m.stress * 0.35)) return [own, `โหวตตามที่พูดไว้ จะได้ดูคงเส้นคงวา`]
    const target = best(m, m.others, (id) => heatOn(m, id) + rng() * 0.5)
    return [target, `เกาะกระแสโหวต ${nameOf(m, target)} ให้คนอื่นออกแทน`]
  }
  if (view.role === 'jester' && chance(m, 0.35)) {
    const target = pick(rng, m.others)
    return [target, `โหวต ${nameOf(m, target)} แบบไม่เข้ากับที่พูด ให้ดูมีพิรุธ`]
  }
  const target = best(m, m.others, (id) => m.score[id]! - shield(m, id) + (mine.includes(id) ? 1 : 0) + heatOn(m, id) * herdOf(m) * 0.25 + rng() * (0.9 + m.stress * 0.8))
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
  if (m.view.role === 'wolf') {
    const target = best(m, rivals, (id) => votes(id) + m.rng() * 0.1)
    if (votes(m.me) < 2 || votes(target) < votes(current) || !chance(m, 0.75)) return null
    return [target, `คะแนนเราเริ่มเยอะ ย้ายไปดัน ${nameOf(m, target)} ให้ออกแทน`]
  }
  const value = (id: PlayerId) => m.score[id]! - shield(m, id) + votes(id) * herdOf(m) * 0.45
  const target = best(m, rivals, value)
  // A vote nobody shares decides nothing, so it is easier to give up.
  const wasted = votes(current) < 2 ? 1.5 : 0
  if (value(target) - value(current) + wasted < 0 || !chance(m, 0.6 + herdOf(m) * 0.5)) return null
  return [target, `ฟังที่เถียงกันแล้ว ${nameOf(m, target)} น่าสงสัยกว่า ${nameOf(m, current)}`]
}

/** The wolf's kill, the bodyguard's guard or the seer's inspection. */
export function decideNightTarget(view: PlayerView, p: Personality, rng: Rng): Decision<PlayerId> {
  const m = think(view, p, rng)
  const done = (value: PlayerId, thought: string) => ({ value, thought, suspicion: m.score, stress: m.stress })

  if (view.role === 'wolf') {
    const target = best(
      m,
      m.others,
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
