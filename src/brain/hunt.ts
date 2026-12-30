import type { Rng } from '../engine/rng.ts'
import type { PlayerId, PlayerView } from '../engine/types.ts'
import type { Ploy } from './decide.ts'
import { accusersOf, clearedByProven, freshSeer, guardIsGone, namedSave, pointsAt, readFacts, seerWorth, targetsOf, type Facts } from './facts.ts'
import { CUNNING, SHARP, type Personality } from './personality.ts'
import { rivalOf } from './rival.ts'
import { frameOf, wordOn } from './plans.ts'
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
  readonly ploy?: Ploy
}

/** Someone who can see wolves is worth more than everything else together. */
const SIGHT = 6
/** Saved last night. They were the best choice then, and nobody can be guarded twice in a row. */
const UNFINISHED = 3.5
const SHIELD = { claimed: 2.2, proven: 1 }
/** Has been right before, by vote or by a proven seer's word. */
const RIGHT_BEFORE = 0.6
const CLEARED = 0.8
/** Goes after the pack. Whoever does is a danger, but their death points back at whom they named, and a sharp wolf thinks of that. */
const ON_OUR_TRAIL = 1.3
const TOO_OBVIOUS = 1.9
/** A wolf thinks better of a friend, which must not make them a better target, and would rather not on top of that. */
const FRIEND = 1.9
/** Everyone just heard this wolf go after them. */
const POINTED_AT = 0.7
/** Went after someone else yesterday. A sharp wolf lets the table draw its own conclusions. */
const FRAMES = 3.4
/**
 * Told everyone whom to look at if they died tonight. When that is one of the pack, the sharp stay away and the
 * slow want to shut them up. When it is not, the sharp could not ask for more.
 */
const WORD = { deters: 6, silences: 3.5, blames: 1.6 }
/** Whom the victim voted for last is the first thing a clear head looks at. The sharp leave those who voted for the pack, and like those who voted for somebody else. */
const LAST_VOTE = { ours: 1.4, theirs: 0.6 }
/** Counted out loud what the votes and deaths add up to. A sharp wolf wants nobody at the table who can count. */
const THINKER = 1.6
/** How often a sharp wolf leaves a seer who has just spoken up for the next night. The cunning know that a clever bodyguard expects it. */
const BIDES = { sharp: 0.85, cunning: 0.65 }
/** Nobody they have agreed to leave alone tonight is worth it. */
const LEFT_ALONE = 12
/** Said that they knew who it was. It may be a seer's word, and the cunning have used that trick themselves. */
const KNOWING = 3.6
/** Spoke up for the very one the pack had gone for, on the morning after nobody died. Who else would know? With the free save spent, nothing can stop a blow at the bodyguard. */
const GAVE_AWAY = 9
/** Decides only between people who matter about as much as each other. */
const WHIM = 0.8

function worthOf(facts: Facts, { view, personality, rng }: Hunter, score: Suspicion, id: PlayerId): number {
  const pack = [view.self, ...(view.pack ?? [])]
  const yesterday = view.day - 1
  const rival = rivalOf(view, facts, personality)?.id === id
  const hunts = chasedBy(facts, pack, id, yesterday).length
  const guards = facts.held.get(id)?.role === 'bodyguard' && !facts.discredited.has(id)
  const { wit } = personality
  return (
    seerWorth(facts, id) * SIGHT -
    // Whoever the table trusts is worth killing. Whoever it doubts may yet be voted out.
    score[id]! +
    (countsAloud(facts, id) ? THINKER * wit : 0) +
    (view.mode !== 'easy' && seerWorth(facts, id) === 0 && !(rival && wit >= CUNNING) && facts.said.some((s) => s.day === yesterday && s.speaker === id && s.intent.type === 'withhold') ? KNOWING * Math.max(0, 1.05 - wit) : 0) +
    (gaveAway(facts, view, id) ? GAVE_AWAY * wit : 0) +
    (id === view.lastAttack ? UNFINISHED * wit * 2 : 0) +
    (guards ? SHIELD.claimed + (namedSave(facts, id) ? SHIELD.proven : 0) : 0) +
    (facts.votes.some((v) => v.voter === id && facts.caught.get(v.target) === v.day) ? RIGHT_BEFORE : 0) +
    (clearedByProven(facts, id) !== null ? CLEARED : 0) +
    Math.max(hunts, rival ? 1 : 0) * (ON_OUR_TRAIL - (view.mode === 'easy' || wit < SHARP ? wit : wordsFail(facts, pack, id, yesterday) ? 0 : 1) * TOO_OBVIOUS) +
    (frameOf(facts, view, id) !== null ? FRAMES * Math.max(0, wit - 0.5) * 2 : 0) +
    (view.mode === 'easy' ? 0 : voteWorth(facts, pack, id, yesterday) * Math.max(0, wit - 0.4) * 1.6) +
    wordWorth(facts, view, wit, id) -
    (id === facts.friendOf.get(view.self) ? FRIEND : 0) -
    (targetsOf(facts, view.self, yesterday).includes(id) ? POINTED_AT * wit * 2 : 0) +
    rng() * WHIM * (1.5 - wit)
  )
}

/** What killing this one tonight would make people think of whoever got their vote. */
function voteWorth(facts: Facts, pack: readonly PlayerId[], id: PlayerId, day: number): number {
  const target = facts.votes.find((v) => v.day === day && v.voter === id)?.target
  if (target === undefined || !facts.alive.includes(target)) return 0
  // Once the table believes them anyway, there is nothing left to hide.
  return pack.includes(target) ? (wordsFail(facts, pack, id, day) ? 0 : -LAST_VOTE.ours) : facts.jesterClaimers.has(target) ? 0 : LAST_VOTE.theirs
}

/** The wolves this one went after on that day, in words or with a vote. */
export const chasedBy = (facts: Facts, pack: readonly PlayerId[], id: PlayerId, day: number): PlayerId[] =>
  pack.filter((wolf) => accusersOf(facts, wolf, day).includes(id) || facts.votes.some((v) => v.day === day && v.voter === id && v.target === wolf))

/** With this many others behind it, a charge is no longer one person's word. */
const BELIEVED = 2
/**
 * Whether it is too late to talk the table out of listening to whoever is after the pack: they were right
 * about a wolf before, or on that day others took up their charge, or voted along with them more than the
 * day before. Until then a sharp wolf takes their word apart by day, for their death would point straight back at it.
 */
export function wordsFail(facts: Facts, pack: readonly PlayerId[], id: PlayerId, day: number): { readonly wolf: PlayerId; readonly why: 'right' | 'believed' } | null {
  const right = [...facts.caught].find(([wolf, out]) => facts.said.some((s) => s.speaker === id && s.day <= out && s.intent.type !== 'vote' && (pointsAt(s.intent, wolf) || ((s.intent.type === 'spring' || s.intent.type === 'unmask') && s.intent.target === wolf))))
  if (right) return { wolf: right[0], why: 'right' }
  const others = (ids: readonly PlayerId[]) => new Set(ids.filter((other) => other !== id && !pack.includes(other))).size
  const against = (wolf: PlayerId, when: number) => others(facts.votes.flatMap((v) => (v.day === when && v.target === wolf ? [v.voter] : [])))
  const wolf = chasedBy(facts, pack, id, day).find((one) => {
    const raised = facts.said.findIndex((s) => s.day === day && s.speaker === id && pointsAt(s.intent, one))
    const joined = raised < 0 ? [] : facts.said.slice(raised).flatMap((s) => (s.day === day && s.intent.type !== 'vote' && pointsAt(s.intent, one) ? [s.speaker] : []))
    return others(joined) >= BELIEVED || (against(one, day) >= BELIEVED && against(one, day) > against(one, day - 1))
  })
  return wolf === undefined ? null : { wolf, why: 'believed' }
}

const countsAloud = (facts: Facts, id: PlayerId): boolean => facts.said.some((s) => s.speaker === id && s.intent.type === 'remark' && s.intent.note !== undefined)

/** Whether this one vouched for whoever the pack failed to kill, because of that night. */
const gaveAway = (facts: Facts, view: PlayerView, id: PlayerId): boolean =>
  view.lastAttack !== undefined && view.lastAttack !== null && id !== view.lastAttack && !facts.victims.some((v) => v.day === view.day - 1) &&
  facts.said.some((s) => s.day === view.day - 1 && s.speaker === id && s.intent.type === 'defend' && s.intent.target === view.lastAttack && s.intent.reason.kind === 'no_death')

/** What the word left behind yesterday does to the worth of whoever left it. */
function wordWorth(facts: Facts, view: PlayerView, wit: number, id: PlayerId): number {
  const word = wordOn(facts, view.day - 1)
  if (word?.by !== id || !facts.alive.includes(word.about)) return 0
  if (word.about !== view.self && !view.pack?.includes(word.about)) return WORD.blames * Math.max(0, wit - 0.5) * 2
  return wit < SHARP ? WORD.silences : -WORD.deters * wit
}

/** What the death is for, or what kept the pack from someone else, when there is more to it than getting rid of them. */
function schemeOf(facts: Facts, view: PlayerView, hunters: readonly Hunter[], target: PlayerId, tempting: PlayerId): { readonly thought: string; readonly ploy: Ploy } | null {
  const nameOf = (id: PlayerId) => view.players[id]!.name
  const name = nameOf(target)
  const word = wordOn(facts, view.day - 1)
  const mastermind = hunters.find((h) => h.personality.wit >= SHARP)
  const blamed = frameOf(facts, view, target)
  if (mastermind !== undefined && blamed !== null) {
    const why = word?.by === target ? `${name} บอกทุกคนไว้เองว่าถ้าตายให้ดู ${nameOf(blamed)}` : `เมื่อวาน ${name} จี้ ${nameOf(blamed)} อยู่`
    const idea = mastermind.view.self === view.self ? '' : `${nameOf(mastermind.view.self)} คิดไว้แล้ว `
    return { thought: `${idea}${why} ถ้า ${name} ตาย คนจะมอง ${nameOf(blamed)} ไม่ใช่เรา`, ploy: { move: 'set', with: blamed } }
  }
  if (word === null || view.mode === 'easy' || (word.about !== view.self && !view.pack?.includes(word.about)) || !facts.alive.includes(word.about)) return null
  const [speaker, ours] = [nameOf(word.by), word.about === view.self ? 'เรา' : nameOf(word.about)]
  if (target === word.by) return { thought: `${speaker} บอกให้ทุกคนดู ${ours} ปล่อยไว้ก็พูดอีก เก็บให้เงียบไปเลย`, ploy: { move: 'bite', with: word.by } }
  if (tempting !== word.by) return null
  return { thought: `อยากเก็บ ${speaker} แต่เขาบอกไว้ว่าถ้าตายให้ดู ${ours} แตะคืนนี้ก็เท่ากับชี้ตัวเอง เอา ${name} แทน`, ploy: { move: 'smell', with: word.by } }
}

/**
 * Whom the pack leaves alone tonight, as its sharpest head sees it. The bodyguard is sure to stand
 * by a seer who has just spoken up, and nobody can be guarded twice in a row, so tomorrow is safer.
 */
function toSpare(facts: Facts, hunters: readonly Hunter[]): PlayerId | null {
  const { view, personality, rng } = hunters.reduce((a, b) => (b.personality.wit > a.personality.wit ? b : a))
  if (view.mode === 'easy' || personality.wit < SHARP) return null
  const pack = [view.self, ...(view.pack ?? [])]
  const seer = freshSeer(facts, view.day, pack)
  if (seer === null || seer === view.lastAttack) return null
  // Someone who has one of the pack has to go at once.
  if (facts.standing.some((c) => c.speaker === seer && c.isWolf && pack.includes(c.target) && facts.alive.includes(c.target))) return null
  // After a night without a death the next save costs the bodyguard their life, so a blow that is blocked is not wasted.
  if (view.events.some((e) => e.type === 'dawn' && e.died === null)) return null
  if (guardIsGone(facts)) return null
  return rng() < (personality.wit < CUNNING ? BIDES.sharp : BIDES.cunning) ? seer : null
}

/** The pack settles on whoever matters most to all of them together. */
export function hunt(hunters: readonly Hunter[]): Hunt {
  const [first] = hunters
  if (!first) throw new Error('nobody is left to hunt')
  const facts = readFacts(first.view)
  const spared = toSpare(facts, hunters)
  const prey = facts.alive.filter((id) => id !== first.view.self && !first.view.pack?.includes(id))
  const minds = hunters.map((hunter) => {
    const score = suspicionOf(hunter.view, facts, hunter.personality)
    const worth: Suspicion = Object.fromEntries(prey.map((id) => [id, worthOf(facts, hunter, score, id) - (id === spared ? LEFT_ALONE : 0)]))
    return { by: hunter.view.self, score, worth }
  })
  const together: Suspicion = Object.fromEntries(prey.map((id) => [id, minds.reduce((sum, { worth }) => sum + worth[id]!, 0)]))
  const target = ranked(together, prey)[0]!
  // Whom they would have gone for if nobody had left a word.
  const careless: Suspicion = Object.fromEntries(prey.map((id) => [id, together[id]! - hunters.reduce((sum, h) => sum + wordWorth(facts, h.view, h.personality.wit, id), 0)]))
  const scheme = schemeOf(facts, first.view, hunters, target, ranked(careless, prey)[0]!)
  const waiting = spared !== null && spared !== target ? waitingFor(facts, first.view, spared, target) : null
  return {
    target,
    wishes: minds.map(({ by, worth }) => ({ by, choices: ranked(worth, prey) })),
    thought: waiting === null && scheme === null ? reasonFor(facts, first, target, minds[0]!.worth) : [waiting, scheme?.thought].filter(Boolean).join(' '),
    ...(scheme && { ploy: scheme.ploy }),
    suspicion: minds[0]!.score,
    stress: stressOf(first.view, first.view.self, first.personality),
  }
}

function waitingFor(facts: Facts, { players, self, pack }: PlayerView, seer: PlayerId, target: PlayerId): string {
  const [spared, name] = [players[seer]!.name, players[target]!.name]
  const wolves = facts.alive.filter((id) => id === self || pack?.includes(id)).length
  if (facts.alive.length - 1 <= wolves * 2) return `เว้น ${spared} ที่น่าจะมีคนกันอยู่ คืนนี้เก็บใครได้ก็ชนะ เอา ${name}`
  if (facts.held.get(target)?.role === 'bodyguard') return `เว้น ${spared} ไว้คืนนึง คืนนี้ ${name} คงไปเฝ้าเขา ไม่ได้เฝ้าตัวเอง เก็บ ${name} ก่อน`
  return `เว้น ${spared} ไว้คืนนึง คืนนี้ต้องมีคนไปกันแน่ พรุ่งนี้กันซ้ำไม่ได้แล้ว ระหว่างนี้เก็บ ${name} ก่อน`
}

/** Whether this one is after the pack, in the eyes of a wolf that plays with a plan. Small talk before the first night puts nobody on its trail. */
const isFoe = (facts: Facts, { view, personality }: Hunter, id: PlayerId): boolean =>
  view.mode !== 'easy' && view.day > 1 && personality.wit >= SHARP && (chasedBy(facts, [view.self, ...(view.pack ?? [])], id, view.day - 1).length > 0 || rivalOf(view, facts, personality)?.id === id)

/** Why the one after the pack has to die after all, now that talking has done what it can. */
function tooLateFor(facts: Facts, hunter: Hunter, id: PlayerId): string | null {
  const { view } = hunter
  const failed = isFoe(facts, hunter, id) ? wordsFail(facts, [view.self, ...(view.pack ?? [])], id, view.day - 1) : null
  if (failed === null) return null
  const [name, wolf] = [view.players[id]!.name, failed.wolf === view.self ? 'เรา ' : ` ${view.players[failed.wolf]!.name} `]
  return failed.why === 'right' ? `${name} เคยชี้${wolf}ถูกมาแล้ว ใครๆ ก็เชื่อ ใส่ร้ายยังไงก็ไม่ขึ้น ต้องเก็บ` : `เมื่อวาน ${name} จี้${wolf}แล้วคนเริ่มเอาด้วย พูดแก้ไม่ทันแล้ว ต้องเก็บคืนนี้`
}

function reasonFor(facts: Facts, hunter: Hunter, target: PlayerId, worth: Suspicion): string {
  const { view, personality } = hunter
  const name = view.players[target]!.name
  if (target === facts.provenSeer) return `${name} คือผู้หยั่งรู้ตัวจริง ปล่อยไว้ไม่ได้`
  if (seerWorth(facts, target) > 0) return `กำจัด ${name} ที่อ้างเป็นผู้หยั่งรู้ สำคัญกว่าใคร`
  if (target === view.lastAttack) return `เมื่อคืน ${name} รอดไปได้ คืนนี้กันซ้ำไม่ได้แล้ว ต้องเก็บให้จบ`
  if (facts.held.get(target)?.role === 'bodyguard') return `${name} อ้างเป็นบอดี้การ์ด เก็บก่อนจะมากันใครได้อีก`
  if (gaveAway(facts, view, target)) return `เมื่อคืนเราตี ${view.players[view.lastAttack!]!.name} แล้วไม่ตาย ${name} ก็ออกมาพูดให้ทันที คนนี้แหละบอดี้การ์ด`
  if (personality.wit < CUNNING && facts.said.some((s) => s.day === view.day - 1 && s.speaker === target && s.intent.type === 'withhold')) return `${name} บอกว่ารู้แล้วว่าใคร อาจเป็นผู้หยั่งรู้ ปล่อยไว้ไม่ได้`
  if (target === facts.friendOf.get(view.self)) return `${name} เป็นเพื่อนเรา แต่คนนี้อันตรายที่สุดแล้ว ต้องตัดใจ`
  const late = tooLateFor(facts, hunter, target)
  if (late !== null) return late
  if (accusersOf(facts, view.self, view.day - 1).includes(target)) return `${name} จ้องเราอยู่ ปล่อยไว้ไม่ได้`
  if (countsAloud(facts, target) && personality.wit > 0.6) return `${name} นับเกมเป็น ปล่อยไว้เดี๋ยวก็ไล่มาถึงเรา`
  // Someone they would have gone for tonight, had it not been so plain who was behind it.
  const foe = ranked(worth, facts.alive.filter((id) => id !== target && id in worth && isFoe(facts, hunter, id))).find((id) => worth[id]! + TOO_OBVIOUS > worth[target]!)
  if (foe !== undefined && !wordsFail(facts, [view.self, ...(view.pack ?? [])], foe, view.day - 1)) return `${view.players[foe]!.name} ไล่พวกเราอยู่ แต่ถ้าตายคืนนี้คนจะหันมามองเราทันที พรุ่งนี้ทำให้คนเลิกเชื่อก่อน คืนนี้เก็บ ${name}`
  return `คนในวงไว้ใจ ${name} เก็บคนนี้แล้วหมู่บ้านอ่อนลงที่สุด`
}
