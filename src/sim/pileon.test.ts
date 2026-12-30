import { describe, expect, it } from 'vitest'
import { decideArgument, decideBallot, decideSpeech } from '../brain/decide.ts'
import { settles, strikes } from '../brain/facts.ts'
import { endDiscussion, resolveNight } from '../engine/game.ts'
import type { GameState, PlayerId, Reason, SpeechIntent } from '../engine/types.ts'
import { LEVELS, gamesOf, talkOf, share, talk, met, tries, accuse } from '../testing.ts'

const games = gamesOf('pileon', 120)

const [WOLF, , SEER, GUARD, , A, B, C, D, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = () => resolveNight(met(), { kill: VICTIM, guard: GUARD, inspect: WOLF })
const often = (s: GameState, id: PlayerId, decide: typeof decideSpeech = decideSpeech, n = 250) => tries('p', s, id, decide, n).map((d) => d.value)

const NERVOUS: Reason = { kind: 'nervous', day: 1 }
const makes = (kind: Reason['kind']) => (i: SpeechIntent) => (i.type === 'accuse' || i.type === 'question') && i.target === D && i.reason.kind === kind

describe('a point two people have made', () => {
  // Game 7: eight versions of "พลอยออกตัวแทนตะวันเพราะเป็นเพื่อน" in one day.
  const jumpy = () => talk(morning(), [[D, { type: 'deny', accuser: null }]])
  const twice = () => talk(jumpy(), [[A, accuse(D, NERVOUS)], [B, accuse(D, NERVOUS)]])
  const thrice = () => talk(twice(), [[GUARD, accuse(D, NERVOUS)], [D, { type: 'deny', accuser: A, also: [B, GUARD] }], [SEER, accuse(A, { kind: 'gut' })]])

  it('is made by a third now and then, and by nobody after that', () => {
    const count = (s: GameState) => share(often(s, C).map(makes('nervous')))
    expect(count(jumpy())).toBeGreaterThan(0.02)
    expect(count(thrice())).toBe(0)
    for (const i of often(thrice(), C, decideArgument)) expect(makes('nervous')(i), JSON.stringify(i)).toBe(false)
  })

  it('makes way for something new about the same person, if there is anything', () => {
    // D has said two things that could be held against them.
    const more = talk(morning(), [[D, accuse(SEER, { kind: 'gut' })], [D, { type: 'deny', accuser: null }], [A, accuse(D, NERVOUS)], [B, accuse(D, NERVOUS)]])
    const next = often(more, C)
    expect(share(next.map(makes('no_reason')))).toBeGreaterThan(share(next.map(makes('nervous'))))
  })

  it('makes way for something new in the vote as well', () => {
    const s = endDiscussion(talk(morning(), [[D, accuse(SEER, { kind: 'gut' })], [D, { type: 'deny', accuser: null }], [A, accuse(D, NERVOUS)], [B, accuse(D, NERVOUS)]]))
    const reasons = often(s, C, decideBallot as typeof decideSpeech).flatMap((i) => (i.type === 'vote' && i.target === D ? [i.reason.kind] : []))
    expect(reasons.length).toBeGreaterThan(20)
    expect(share(reasons.map((kind) => kind === 'nervous'))).toBeLessThan(0.1)
  })

  it('may still be thrown back at someone who has just attacked', () => {
    const hit = talk(thrice(), [[D, accuse(C, { kind: 'dodged', day: 1 })]])
    expect(often(hit, C, decideArgument, 400).some(makes('nervous'))).toBe(true)
  })

  it('holds for standing up for someone too', () => {
    // Game 6: four people in a row told มะลิ to leave น้ำหวาน alone.
    const s = talk(morning(), [[A, accuse(D, NERVOUS)], ...[B, GUARD, SEER].map((id) => [id, { type: 'defend', target: D, reason: { kind: 'gut' } }] as const)])
    for (const i of often(s, C)) expect(i.type === 'defend' && i.target === D && i.reason.kind === 'gut', JSON.stringify(i)).toBe(false)
  })
})

describe('over a whole day', () => {
  it.each(LEVELS)('hardly any point is made by more than three people, except to answer someone, in %s', (level) => {
    let [charges, worn] = [0, 0]
    for (const g of games(level)) {
      const all = talkOf(g)
      all.forEach(({ day, speaker, intent }, i) => {
        if ((intent.type !== 'accuse' && intent.type !== 'question') || intent.reason.kind === 'gut') return
        const today = all.slice(0, i).filter((s) => s.day === day)
        charges++
        if (today.some((s) => strikes(s.intent, speaker) && settles(intent, s.speaker))) return
        const voices = new Set(today.flatMap((s) => (s.speaker !== speaker && (s.intent.type === 'accuse' || s.intent.type === 'question') && s.intent.target === intent.target && s.intent.reason.kind === intent.reason.kind ? [s.speaker] : [])))
        if (voices.size > 2) worn++
      })
    }
    expect(charges).toBeGreaterThan(500)
    expect(worn / charges).toBeLessThan(0.02)
  })
})
