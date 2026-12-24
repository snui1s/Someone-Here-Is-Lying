import type { Rng } from '../engine/rng.ts'
import type { PlayerId, PlayerView } from '../engine/types.ts'
import { accusersOf, clearedByProven, namedSave, readFacts, seerWorth, targetsOf, type Facts } from './facts.ts'
import type { Personality } from './personality.ts'
import { stressOf } from './stress.ts'
import { ranked, suspicionOf, type Suspicion } from './suspicion.ts'

/** A wolf that is still alive, with what it knows. */
export interface Hunter {
  readonly view: PlayerView
  readonly personality: Personality
  readonly rng: Rng
}

export interface Hunt {
  readonly target: PlayerId
  /** Whom each hunter wanted, in the order they were given, best first. */
  readonly wishes: readonly { readonly by: PlayerId; readonly choices: readonly PlayerId[] }[]
  /** Why, as the first hunter sees it. Secret until the reveal. */
  readonly thought: string
  readonly suspicion: Suspicion
  readonly stress: number
}

/** Someone who can see wolves is worth more than everything else together. */
const SIGHT = 6
/** Saved last night. They were the best choice then, and nobody can be guarded twice in a row. */
const UNFINISHED = 3.5
const SHIELD = { claimed: 2.2, proven: 1 }
/** Has been right before, by vote or by a proven seer's word. */
const SHARP = 0.6
const CLEARED = 0.8
/** Goes after the pack. Whoever does is a danger, but their death points back at whom they named, and a sharp wolf thinks of that. */
const ON_OUR_TRAIL = 1.3
const TOO_OBVIOUS = 1.9
/** A wolf thinks better of a friend, which must not make them a better target, and would rather not on top of that. */
const FRIEND = 1.9
/** Everyone just heard this wolf go after them. */
const POINTED_AT = 0.7
/** Went after someone else yesterday. A sharp wolf lets the table draw its own conclusions. */
const FRAMES = 0.9
/** Counted out loud what the votes and deaths add up to. A sharp wolf wants nobody at the table who can count. */
const THINKER = 1.6
/** Decides only between people who matter about as much as each other. */
const WHIM = 0.8

function worthOf(facts: Facts, { view, personality, rng }: Hunter, score: Suspicion, id: PlayerId): number {
  const pack = [view.self, ...(view.pack ?? [])]
  const yesterday = view.day - 1
  const hunts = pack.filter((wolf) => accusersOf(facts, wolf, yesterday).includes(id) || facts.votes.some((v) => v.day === yesterday && v.voter === id && v.target === wolf)).length
  const guards = facts.held.get(id)?.role === 'bodyguard' && !facts.discredited.has(id)
  const { wit } = personality
  return (
    seerWorth(facts, id) * SIGHT -
    // Whoever the table trusts is worth killing. Whoever it doubts may yet be voted out.
    score[id]! +
    (countsAloud(facts, id) ? THINKER * wit : 0) +
    (id === view.lastAttack ? UNFINISHED * wit * 2 : 0) +
    (guards ? SHIELD.claimed + (namedSave(facts, id) ? SHIELD.proven : 0) : 0) +
    (facts.votes.some((v) => v.voter === id && facts.caught.get(v.target) === v.day) ? SHARP : 0) +
    (clearedByProven(facts, id) !== null ? CLEARED : 0) +
    hunts * (ON_OUR_TRAIL - wit * TOO_OBVIOUS) +
    (hunts === 0 && marks(facts, view, id) !== null ? FRAMES * Math.max(0, wit - 0.5) * 2 : 0) -
    (id === facts.friendOf.get(view.self) ? FRIEND : 0) -
    (targetsOf(facts, view.self, yesterday).includes(id) ? POINTED_AT * wit * 2 : 0) +
    rng() * WHIM * (1.5 - wit)
  )
}

const countsAloud = (facts: Facts, id: PlayerId): boolean => facts.said.some((s) => s.speaker === id && s.intent.type === 'remark' && s.intent.note !== undefined)

/** Whom this one's death would point at instead of the pack. */
function marks(facts: Facts, view: PlayerView, id: PlayerId): PlayerId | null {
  const accused = facts.said.findLast((s) => s.day === view.day - 1 && s.speaker === id && s.intent.type === 'accuse')?.intent
  return accused?.type === 'accuse' && facts.alive.includes(accused.target) && accused.target !== view.self && !view.pack?.includes(accused.target) ? accused.target : null
}

/** The pack settles on whoever matters most to all of them together. */
export function hunt(hunters: readonly Hunter[]): Hunt {
  const [first] = hunters
  if (!first) throw new Error('nobody is left to hunt')
  const facts = readFacts(first.view)
  const prey = facts.alive.filter((id) => id !== first.view.self && !first.view.pack?.includes(id))
  const minds = hunters.map((hunter) => {
    const score = suspicionOf(hunter.view, facts, hunter.personality)
    const worth: Suspicion = Object.fromEntries(prey.map((id) => [id, worthOf(facts, hunter, score, id)]))
    return { by: hunter.view.self, score, worth }
  })
  const together: Suspicion = Object.fromEntries(prey.map((id) => [id, minds.reduce((sum, { worth }) => sum + worth[id]!, 0)]))
  const target = ranked(together, prey)[0]!
  return {
    target,
    wishes: minds.map(({ by, worth }) => ({ by, choices: ranked(worth, prey) })),
    thought: reasonFor(facts, first, target),
    suspicion: minds[0]!.score,
    stress: stressOf(first.view, first.view.self, first.personality),
  }
}

function reasonFor(facts: Facts, { view, personality }: Hunter, target: PlayerId): string {
  const name = view.players[target]!.name
  const framed = marks(facts, view, target)
  if (target === facts.provenSeer) return `${name} คือผู้หยั่งรู้ตัวจริง ปล่อยไว้ไม่ได้`
  if (seerWorth(facts, target) > 0) return `กำจัด ${name} ที่อ้างเป็นผู้หยั่งรู้ สำคัญกว่าใคร`
  if (target === view.lastAttack) return `เมื่อคืน ${name} รอดไปได้ คืนนี้กันซ้ำไม่ได้แล้ว ต้องเก็บให้จบ`
  if (facts.held.get(target)?.role === 'bodyguard') return `${name} อ้างเป็นบอดี้การ์ด เก็บก่อนจะมากันใครได้อีก`
  if (target === facts.friendOf.get(view.self)) return `${name} เป็นเพื่อนเรา แต่คนนี้อันตรายที่สุดแล้ว ต้องตัดใจ`
  if (accusersOf(facts, view.self, view.day - 1).includes(target)) return `${name} จ้องเราอยู่ ปล่อยไว้ไม่ได้`
  if (countsAloud(facts, target) && personality.wit > 0.6) return `${name} นับเกมเป็น ปล่อยไว้เดี๋ยวก็ไล่มาถึงเรา`
  if (framed !== null && personality.wit > 0.6) return `เมื่อวาน ${name} จี้ ${view.players[framed]!.name} อยู่ ถ้า ${name} ตาย คนจะมอง ${view.players[framed]!.name} ไม่ใช่เรา`
  return `คนในวงไว้ใจ ${name} เก็บคนนี้แล้วหมู่บ้านอ่อนลงที่สุด`
}
