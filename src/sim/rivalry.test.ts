import { describe, expect, it } from 'vitest'
import { decideSpeech, type Decision } from '../brain/decide.ts'
import { readFacts, reasonsAgainst } from '../brain/facts.ts'
import { hunt, wordsFail } from '../brain/hunt.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { clashesBetween, memoryOf, rivalOf } from '../brain/rival.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, FriendPair, GameState, Mode, PlayerId, Reason, Role, SpeechIntent } from '../engine/types.ts'
import * as words from '../speech/phrases.ts'
import { spend, type Evening } from '../speech/recorded.ts'

const [WOLF, PARTNER, SEER, GUARD, , A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const [SMART, CUNNING, DULL] = [0.75, 0.95, 0.3]
const rolesFor = (mode: Mode): Role[] =>
  mode === 'easy' ? ['wolf', 'villager', 'seer', 'villager', 'jester', 'villager', 'villager', 'villager'] : ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']

type Talk = readonly (readonly [PlayerId, SpeechIntent])[]
const talk = (s: GameState, lines: Talk) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const accuse = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'accuse', target, reason })
const deny = (accuser: PlayerId): SpeechIntent => ({ type: 'deny', accuser })
const press = (target: PlayerId): SpeechIntent => ({ type: 'press', target, reason: { kind: 'gut' } })
const quarrel = (one: PlayerId, two: PlayerId): Talk => [[one, accuse(two)], [two, accuse(one)], [one, press(two)], [two, deny(one)]]
const trap = (by: PlayerId, on: PlayerId): Talk => [[by, { type: 'withhold' }], [on, { type: 'deny', accuser: null }], [by, { type: 'spring', target: on, about: null }]]

const living = (s: GameState) => s.players.filter((p) => p.alive).map((p) => p.id)
/** Everyone votes for their neighbour, so nobody leaves, unless `out` is named. */
const vote = (s: GameState, out?: PlayerId) => {
  const open = endDiscussion(s)
  const ids = living(open)
  return resolveVote(open, ids.map((voter, i) => ({ voter, target: out === undefined || voter === out ? ids[(i + 1) % ids.length]! : out })))
}
interface Day {
  readonly mode?: Mode
  readonly kill?: PlayerId
  readonly guard?: PlayerId
  readonly inspect?: PlayerId
  readonly out?: PlayerId
  readonly friends?: readonly FriendPair[]
}
/** The first day with these lines, up to its vote. */
const firstDay = (lines: Talk, { mode = 'normal', kill, guard = GUARD, inspect = C, out, friends = [] }: Day = {}) => {
  const start = { ...endIntro(createGameWithRoles(mode, rolesFor(mode))), friends }
  return vote(talk(resolveNight(start, { kill: kill ?? (mode === 'easy' ? GUARD : E), ...(mode !== 'easy' && { guard }), inspect: mode === 'easy' ? A : inspect }), lines), out)
}
/** The morning after. */
const secondDay = (lines: Talk, day: Day & { readonly next?: PlayerId } = {}) => {
  const s = firstDay(lines, day)
  return resolveNight(s, { kill: day.next ?? D, ...(day.mode !== 'easy' && { guard: SEER }), inspect: s.players[PARTNER]!.alive ? PARTNER : C })
}

const temper = (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`v${i}`, 'normal')[id]!, wit })
const rival = (s: GameState, id: PlayerId, wit: number = SMART) => {
  const view = playerView(s, id)
  return rivalOf(view, readFacts(view), temper(0, id, wit))
}
const often = (s: GameState, id: PlayerId, wit: number, n = 300): Decision<SpeechIntent>[] => Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), temper(i, id, wit), createRng(`v${i}`, 'mood')))
const share = <T,>(list: readonly T[], test: (one: T) => boolean) => list.filter(test).length / list.length
const goesAt = (id: PlayerId) => ({ value }: Decision<SpeechIntent>) => (value.type === 'accuse' || value.type === 'question') && value.target === id

describe('a rival', () => {
  it('is whoever they went back and forth with on an earlier day, and it holds for both', () => {
    const s = secondDay(quarrel(A, B))
    expect(rival(s, A)).toEqual({ id: B, clash: { day: 1, by: A, on: B, how: 'quarrelled' } })
    expect(rival(s, B)?.id).toBe(A)
  })

  it('is not whoever let one remark fall, nor whoever only answered', () => {
    expect(rival(secondDay([[B, accuse(A)]]), A)).toBeNull()
    expect(rival(secondDay([[B, accuse(A)], [A, deny(B)], [B, press(A)], [A, deny(B)]]), A)).toBeNull()
  })

  it('is sooner whoever caught them than whoever they argued with, and whoever saw through them counts too', () => {
    expect(rival(secondDay([...quarrel(A, B), ...trap(C, A)]), A)).toEqual({ id: C, clash: { day: 1, by: C, on: A, how: 'caught' } })
    expect(rival(secondDay([[A, { type: 'withhold' }], [B, { type: 'question', target: A, reason: { kind: 'withheld', day: 1 } }]]), A)?.clash).toEqual({ day: 1, by: B, on: A, how: 'seen_through' })
    expect(rival(secondDay([[A, { type: 'float', target: C }], [B, { type: 'defend', target: C, reason: { kind: 'gut' } }]]), A)?.clash).toEqual({ day: 1, by: B, on: A, how: 'seen_through' })
  })

  it('stays the same all day, whatever is said today', () => {
    const s = secondDay(quarrel(A, B))
    expect(rival(talk(s, [...quarrel(A, C), ...trap(C, A), ...quarrel(C, A)]), A)).toEqual(rival(s, A))
  })

  it('is a matter for the sharp, and not on easy', () => {
    expect(rival(secondDay(quarrel(A, B)), A, DULL)).toBeNull()
    expect(rival(secondDay(quarrel(A, B), { mode: 'easy', next: C }), A, 0.6)).toBeNull()
  })

  it('is nobody who has left, one of their own, or known to be innocent', () => {
    expect(rival(secondDay(quarrel(A, B), { next: B }), A)).toBeNull()
    expect(rival(secondDay(quarrel(WOLF, PARTNER)), WOLF)).toBeNull()
    expect(rival(secondDay(quarrel(SEER, C), { inspect: C }), SEER)).toBeNull()
    expect(rival(secondDay(quarrel(SEER, B), { inspect: C }), SEER)?.id).toBe(B)
    expect(rival(secondDay(quarrel(GUARD, C), { kill: C, guard: C }), GUARD)).toBeNull()
    // The seer has named a wolf, the vote proved it, and B was cleared by the same word.
    const proven: Talk = [...quarrel(A, B), [SEER, { type: 'claim_result', night: 1, target: PARTNER, isWolf: true }], [SEER, { type: 'claim_result', night: 1, target: B, isWolf: false }]]
    expect(rival(secondDay(proven, { out: PARTNER }), A)).toBeNull()
  })

  it('is no friend, until that one turns on them', () => {
    const friends = [[A, B]] as const
    const chat: Talk = [[A, { type: 'withhold' }], [B, { type: 'question', target: A, reason: { kind: 'withheld', day: 1 } }]]
    expect(rival(secondDay(chat, { friends }), A)).toBeNull()
    expect(rival(secondDay(quarrel(A, B), { friends }), A)?.id).toBe(B)
  })
})

describe('what a rival changes', () => {
  const met = () => secondDay(quarrel(A, B))
  const SETTLES = /วันนี้ขอเคลียร์|วันนี้ขอเริ่มถาม/

  it('is whom they go to first in the morning, and say so to themselves', () => {
    const [grudge, none] = [often(met(), A, SMART), often(secondDay([]), A, SMART)]
    expect(share(grudge, goesAt(B))).toBeGreaterThan(share(none, goesAt(B)) + 0.35)
    const settling = grudge.filter((d) => SETTLES.test(d.thought))
    expect(settling.length).toBeGreaterThan(150)
    for (const d of settling) expect(d.thought).toMatch(/^เมื่อวานเถียงกับ .+ ยังไม่จบ/)
    expect(often(met(), A, DULL).some((d) => SETTLES.test(d.thought))).toBe(false)
  })

  it('waits when the table has something bigger to settle', () => {
    const s = talk(met(), [[SEER, { type: 'claim_result', night: 1, target: C, isWolf: true }]])
    expect(share(often(s, A, SMART), (d) => SETTLES.test(d.thought))).toBe(0)
  })

  it('is whom they watch when they lay a trap', () => {
    const set = often(met(), A, SMART, 600).filter((d) => d.ploy?.move === 'set')
    expect(set.length).toBeGreaterThan(15)
    for (const d of set) expect(d.ploy!.with).toBe(B)
  })

  it('is the one to expose when several people jumped', () => {
    const s = talk(met(), [[A, { type: 'withhold' }], [C, { type: 'deny', accuser: null }], [B, { type: 'deny', accuser: null }], [GUARD, { type: 'deny', accuser: null }]])
    const sprung = often(s, A, SMART).filter((d) => d.value.type === 'spring')
    expect(sprung.length).toBeGreaterThan(150)
    for (const d of sprung) expect(d.value).toMatchObject({ target: B })
  })

  it('has only the coolest heads take whatever that one throws out for bait', () => {
    const dares = (d: Decision<SpeechIntent>) => d.ploy?.move === 'smell' && d.ploy.with === B
    const held = talk(met(), [[B, { type: 'withhold' }]])
    const stranger = talk(secondDay([]), [[B, { type: 'withhold' }]])
    expect(share(often(held, A, CUNNING), dares)).toBeGreaterThan(share(often(stranger, A, CUNNING), dares) + 0.12)
    expect(share(often(held, A, SMART), dares)).toBeLessThan(share(often(stranger, A, SMART), dares) + 0.05)
    const thrown = (s: GameState) => talk(s, [[B, { type: 'float', target: C }]])
    expect(share(often(thrown(met()), A, CUNNING), dares)).toBeGreaterThan(share(often(thrown(secondDay([])), A, CUNNING), dares) + 0.1)
  })

  it('is remembered for what really happened', () => {
    const s = secondDay(trap(B, A))
    const view = playerView(s, A)
    expect(memoryOf(rival(s, A)!, view)).toBe(`เมื่อวาน ${view.players[B]!.name} เล่นเราตกหลุมต่อหน้าทุกคน`)
    expect(memoryOf(rival(s, B)!, playerView(s, B))).toBe(`เมื่อวานเราจับ ${view.players[A]!.name} ตกหลุมได้`)
  })
})

describe('a wolf and whoever is after it', () => {
  const nights = (s: GameState, wit: number, n = 200) =>
    Array.from({ length: n }, (_, i) => hunt([WOLF, PARTNER].filter((id) => s.players[id]!.alive).map((id) => ({ view: playerView(s, id), personality: temper(i, id, wit), rng: createRng(`v${i}`, `kill${id}`) }))))
  const alone = () => firstDay([[A, accuse(WOLF, { kind: 'quiet' })]])
  const believed = () => firstDay([[A, accuse(WOLF, { kind: 'quiet' })], [B, accuse(WOLF, { kind: 'quiet' })], [C, accuse(WOLF, { kind: 'quiet' })]])
  const right = () => firstDay([[A, accuse(PARTNER, { kind: 'quiet' })], [A, accuse(WOLF, { kind: 'quiet' })]], { out: PARTNER })
  const kills = (s: GameState, wit: number) => share(nights(s, wit), (h) => h.target === A)
  const fails = (s: GameState) => wordsFail(readFacts(publicGame(s)), [WOLF, PARTNER], A, 1)

  it('knows when talking has stopped helping', () => {
    expect(fails(alone())).toBeNull()
    expect(fails(believed())).toEqual({ wolf: WOLF, why: 'believed' })
    expect(fails(right())).toEqual({ wolf: PARTNER, why: 'right' })
  })

  it('leaves them alive while their word can still be taken apart, and kills them once it cannot', () => {
    expect(kills(alone(), SMART)).toBeLessThan(kills(firstDay([]), SMART))
    expect(kills(believed(), SMART)).toBeGreaterThan(kills(alone(), SMART) + 0.1)
    expect(kills(right(), SMART)).toBeGreaterThan(kills(alone(), SMART) + 0.2)
    // The slow go for whoever stares at them.
    expect(kills(alone(), DULL)).toBeGreaterThan(kills(alone(), SMART) + 0.1)
  })

  it('says why, either way', () => {
    const thoughts = (s: GameState, target: boolean) => nights(s, SMART).filter((h) => (h.target === A) === target).map((h) => h.thought)
    expect(thoughts(right(), true).some((t) => /ใส่ร้ายยังไงก็ไม่ขึ้น/.test(t))).toBe(true)
    expect(thoughts(believed(), true).some((t) => /คนเริ่มเอาด้วย/.test(t))).toBe(true)
    expect(thoughts(alone(), false).some((t) => /พรุ่งนี้ทำให้คนเลิกเชื่อก่อน/.test(t))).toBe(true)
    // Nobody has been after anyone before the first night.
    const met = say(createGameWithRoles('normal', rolesFor('normal')), A, 'chat', { type: 'dispute', target: WOLF, role: 'villager' })
    for (const h of nights(endIntro(met), SMART)) expect(h.thought).not.toMatch(/ไล่พวกเราอยู่/)
    for (const t of thoughts(alone(), true)) expect(t).not.toMatch(/ใส่ร้ายยังไงก็ไม่ขึ้น|คนเริ่มเอาด้วย/)
  })

  it('takes their word apart by day, over something they really got wrong', () => {
    // A sprang a trap on B, who was found dead the next morning, and was after the wolf as well.
    const s = secondDay([...trap(A, B), [A, accuse(WOLF, { kind: 'quiet' })]], { next: B })
    const alarm = { kind: 'false_alarm', day: 1, about: B } as const
    expect(reasonsAgainst(readFacts(playerView(s, WOLF)), WOLF, A)).toContainEqual(alarm)
    const discredits = (d: Decision<SpeechIntent>) => d.value.type === 'accuse' && d.value.target === A && d.thought.includes('ถ้าฆ่าเลยคนจะมองมาทางเรา')
    const said = often(s, WOLF, SMART).filter(discredits)
    expect(said.length).toBeGreaterThan(100)
    expect(said.some((d) => d.value.type === 'accuse' && JSON.stringify(d.value.reason) === JSON.stringify(alarm))).toBe(true)
    expect(share(often(s, WOLF, DULL), discredits)).toBe(0)
    expect(share(often(s, C, SMART), discredits)).toBe(0)
  })
})

describe('old scores out loud', () => {
  const cache = new Map<Difficulty, Evening[]>()
  const evenings = (level: Difficulty) => {
    const known = cache.get(level) ?? Array.from({ length: 150 }, (_, i) => spend(`feud${i}`, level))
    cache.set(level, known)
    return known
  }
  const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [])
  const { again, yesterday, back, ...told } = words.OLD_SCORES
  const uses = (line: Evening['lines'][number], bank: unknown) => leaves(bank).some((phrase) => line.phrases.includes(phrase))
  const partner = ({ intent }: Evening['lines'][number]) => (intent.type === 'deny' ? intent.accuser : 'target' in intent ? intent.target : null)

  it('come up only between two who clashed before, by whoever has the wits to keep count, once a day', () => {
    let seen = 0
    for (const level of ['normal', 'hard'] as const) for (const { lines } of evenings(level)) {
      const done = new Set<string>()
      for (const line of lines) {
        if (!uses(line, words.OLD_SCORES)) continue
        seen++
        const { speaker, day, heard, personality } = line.context
        const other = partner(line)!
        const clashes = clashesBetween(heard, speaker, other, day)
        expect(personality.wit).toBeGreaterThanOrEqual(SHARP)
        expect(clashes.length, line.text).toBeGreaterThan(0)
        if (uses(line, [yesterday, back.yesterday])) expect(clashes.some((clash) => clash.day === day - 1), line.text).toBe(true)
        if (uses(line, back)) expect(heard.some((h) => h.day === day && h.speaker === other), line.text).toBe(true)
        for (const [how, phrases] of Object.entries(told)) {
          if (!uses(line, phrases)) continue
          const [kind, by] = how === 'caughtMe' ? ['caught', other] : how === 'caughtThem' ? ['caught', speaker] : [how, null]
          expect(clashes.some((clash) => clash.how === kind && (by === null || clash.by === by)), line.text).toBe(true)
        }
        const pair = `${day}:${[speaker, other].sort().join()}`
        expect(done.has(pair), line.text).toBe(false)
        done.add(pair)
      }
    }
    expect(seen).toBeGreaterThan(40)
  })

  it('never come up on easy', () => {
    for (const { lines } of evenings('easy')) for (const line of lines) expect(uses(line, words.OLD_SCORES), line.text).toBe(false)
  })

  it('mention a trap that missed only if one was sprung on somebody innocent', () => {
    let seen = 0
    for (const level of ['normal', 'hard'] as const) for (const { events } of evenings(level)) {
      events.forEach((e, at) => {
        if (e.type !== 'speech' || !('reason' in e.intent) || e.intent.reason.kind !== 'false_alarm' || e.intent.type === 'press') return
        seen++
        const { target, reason: { day, about } } = e.intent
        const past = events.slice(0, at)
        expect(past.some((p) => p.type === 'speech' && p.day === day && p.speaker === target && (p.intent.type === 'spring' || p.intent.type === 'unmask') && p.intent.target === about)).toBe(true)
        expect(past.some((p) => (p.type === 'dawn' && p.died === about) || (p.type === 'vote' && p.eliminated === about && !p.wolf) || (p.type === 'drag' && p.victim === about))).toBe(true)
      })
    }
    expect(seen).toBeGreaterThan(5)
  })
})
