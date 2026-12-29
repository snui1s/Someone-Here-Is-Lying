import { describe, expect, it } from 'vitest'
import { strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PlayerId, PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import * as say from './phrases.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
type Turn = readonly [number, SpeechIntent]
const spoken = (phrase: string): string => phrase.replace(/[?.]$/, '').replace(/[()[\]\\^$*+|]/g, '\\$&').replace(/\{\w+\}/g, '.*?').replace(/ /g, ' ?')
const holds = (text: string, phrases: readonly string[]): boolean => phrases.some((phrase) => new RegExp(spoken(phrase)).test(text))
/** The last line of a short exchange, in many moods. */
const last = (turns: readonly Turn[], { day = 1, gone = [] as readonly PlayerId[], n = 150, before = [] as readonly Heard[] } = {}) =>
  Array.from({ length: n }, (_, i) => {
    const renderer = new TemplateRenderer(createRng(`k${i}`, 'speech'))
    const people = createPersonalities(`k${i}`, 'normal').map((p) => ({ ...p, wit: 0.5 }))
    const heard: Heard[] = [...before]
    return turns.map(([speaker, intent]) => {
      const text = renderer.render(intent, { speaker, day, heard: [...heard], stress: 0, living: 9, wolves: 2, died: null, gone, caught: [], names: NAMES, personality: people[speaker]! })
      heard.push({ speaker, intent, day })
      return text
    })
  })
const accuse = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'accuse', target, reason })
const deny = (accuser: PlayerId): SpeechIntent => ({ type: 'deny', accuser })
const MISMATCH: Reason = { kind: 'mismatch', day: 1, said: 7, voted: 3 }
const ends = (all: readonly (readonly string[])[]) => all.map((lines) => lines.at(-1)!)

describe('whoever made a point', () => {
  it('gets the credit for it, not whoever spoke last', () => {
    // Game 7: น้ำหวาน said that แบงค์ had voted for somebody else, and ต้นกล้า told ฟ้าใส how right she was.
    const talk: Turn[] = [[7, accuse(2, MISMATCH)], [5, accuse(2, { kind: 'changed_story', was: 'bodyguard', now: 'villager' })], [0, accuse(2, MISMATCH)]]
    const lines = ends(last(talk, { day: 2 }))
    expect(lines.filter((line) => line.includes('น้ำหวาน')).length).toBeGreaterThan(20)
    for (const line of lines) expect(line).not.toContain('ฟ้าใส')
  })

  it('is spared a third full version of it', () => {
    const talk: Turn[] = [[7, accuse(2, MISMATCH)], [5, accuse(2, MISMATCH)], [0, accuse(2, MISMATCH)]]
    for (const line of ends(last(talk, { day: 2 }))) {
      expect(holds(line, say.SAME_HERE), line).toBe(true)
      expect(line).toContain('แบงค์')
    }
    const asked = ends(last([...talk.slice(0, 2), [0, { type: 'question', target: 2, reason: MISMATCH }]], { day: 2 }))
    for (const line of asked) expect(holds(line, say.LET_THEM_ANSWER), line).toBe(true)
  })
})

describe('an answer', () => {
  it('does not ask for the reason that was just given', () => {
    // Game 3: กวิน asked ตะวัน for a reason five lines after ตะวัน had given it.
    const given = ends(last([[8, accuse(4, MISMATCH)], [4, accuse(8, { kind: 'accused_me', day: 1 })]], { day: 2, n: 300 }))
    const none = ends(last([[8, accuse(4)], [4, accuse(8, { kind: 'accused_me', day: 1 })]], { day: 2, n: 300 }))
    expect(none.some((line) => /เหตุผล/.test(line))).toBe(true)
    for (const line of given) expect(line).not.toMatch(/เหตุผลหน่อย/)
  })

  it('that said nothing is told apart from none at all', () => {
    // Game 6: "ยังไม่ได้ยินคำตอบเลย", one line after ต้นกล้า had spoken.
    const lines = ends(last([[2, accuse(0, MISMATCH)], [0, deny(2)], [9, accuse(0, MISMATCH)]], { day: 2, n: 300 }))
    for (const line of lines) expect(line).not.toMatch(/ยังไม่ได้ยินคำตอบ|ยังไม่ตอบเลย/)
    expect(ends(last([[2, accuse(0, MISMATCH)], [6, { type: 'remark' }], [9, accuse(0, MISMATCH)]], { day: 2, n: 300 })).some((line) => /ยังไม่ได้ยินคำตอบ|ยังไม่ตอบเลย/.test(line))).toBe(true)
  })

  it('to why they waited says why they waited', () => {
    // Game 7: "ทำไมปล่อยให้แบงค์พูดก่อน", "แบงค์ปลอมเนอะ".
    const talk: Turn[] = [[2, { type: 'claim_role', role: 'bodyguard' }], [8, { type: 'contest', target: 2, role: 'bodyguard' }], [6, { type: 'question', target: 8, reason: { kind: 'same_role', role: 'bodyguard', with: 2 } }], [8, deny(6)]]
    // Not everybody would put it like this.
    const asked = [0, 1, 3, 4, 5, 6, 7, 9].flatMap((asker) => last([talk[0]!, talk[1]!, [asker, talk[2]![1]], [8, deny(asker)]], { n: 100 })).filter((lines) => lines[2]!.includes('ทำไมปล่อยให้'))
    expect(asked.length).toBeGreaterThan(15)
    for (const lines of asked) expect(holds(lines[3]!, [...say.WAITED.any, ...say.WAITED.hunted]), lines.join(' / ')).toBe(true)
    // Nor is there anything to ask when they have just said so.
    for (const lines of last(talk, { n: 400 })) if (/รอดู/.test(lines[1]!)) expect(lines[2]).not.toContain('ทำไมปล่อยให้')
  })

  it('to those who doubt a role is about the role', () => {
    const doubt: SpeechIntent = { type: 'dispute', target: 0, role: 'bodyguard' }
    const lines = ends(last([[0, { type: 'claim_role', role: 'bodyguard' }], [4, doubt], [9, doubt], [0, { type: 'deny', accuser: 9, also: [4] }]]))
    for (const line of lines) expect(line).not.toMatch(/ไม่ใช่ผม/)
  })

  it('is not surprised any more after a whole day of it', () => {
    const before: Heard[] = [2, 3, 4, 6].map((speaker) => ({ day: 2, speaker, intent: accuse(5, MISMATCH) }))
    for (const line of ends(last([[7, accuse(5, MISMATCH)], [5, { type: 'deny', accuser: 7, also: [2, 3, 4, 6] }]], { day: 2, before, n: 300 }))) expect(line).not.toContain('อยู่ดีๆ')
  })
})

describe('someone who calls themself the cub', () => {
  it('stands by it', () => {
    // Game 6: "อยู่ดีๆ ทำไมเป็นเราล่ะ", after "เราเป็นลูกหมาป่า".
    const talk: Turn[] = [[6, { type: 'claim_result', night: 1, target: 5, isWolf: true }], [5, { type: 'threaten', target: 6 }]]
    const pressed: Turn[] = [[4, accuse(5, { kind: 'claimed_cub' })], [5, deny(4)]]
    const crowd: Turn[] = [[4, accuse(5, { kind: 'claimed_cub' })], [2, { type: 'dispute', target: 5, role: 'cub' }], [5, { type: 'deny', accuser: 2, also: [4] }]]
    for (const more of [pressed, crowd]) for (const line of ends(last([...talk, ...more]))) expect(holds(line, [...say.CUB_STANDS, ...say.ANSWER.claimed_cub]), line).toBe(true)
  })
})

describe('taking someone at their word', () => {
  it('is about what they have just claimed', () => {
    // Game 1: "ต้นกล้าก็ปกติดีครับ", to somebody who had just come out as the seer.
    const claim: Turn = [0, { type: 'claim_result', night: 1, target: 5, isWolf: false }]
    const vouch: Turn = [4, { type: 'defend', target: 0, reason: { kind: 'gut' } }]
    for (const line of ends(last([claim, vouch]))) expect(holds(line, say.BELIEVES), line).toBe(true)
    for (const line of ends(last([[3, accuse(0)], vouch]))) expect(holds(line, say.BELIEVES), line).toBe(false)
  })

  it('and calling them a fake after all comes with a word of why', () => {
    // Game 4: กวิน stood by น้ำหวาน all day, then said that he was the seer.
    const lines = ends(last([[7, { type: 'claim_result', night: 1, target: 4, isWolf: false }], [4, { type: 'defend', target: 7, reason: { kind: 'gut' } }], [4, { type: 'claim_result', night: 1, target: 5, isWolf: false, rival: 7 }]]))
    for (const line of lines) expect(holds(line, say.CLAIM_TURNED), line).toBe(true)
  })
})

describe('in whole games', () => {
  const games = (['normal', 'hard'] as const).flatMap((level) => Array.from({ length: 160 }, (_, i) => playGame(`heeding${i}`, level)))
  const all = games.flatMap(({ state, lines }) => {
    let at = 0
    const said = state.events.flatMap((e) => (e.type === 'speech' ? [{ e: e as Speech, text: lines[at++]!.text }] : []))
    return said.map((line, i) => ({ ...line, past: said.slice(0, i).map((x) => x.e) }))
  })

  it('"not only me" comes from someone who has said so before', () => {
    let seen = 0
    for (const { e, text, past } of all) {
      if (!('reason' in e.intent) || e.intent.reason.kind !== 'crowd' || !text.includes('ไม่ใช่แค่')) continue
      seen++
      const { target } = e.intent
      expect(past.some((x) => x.speaker === e.speaker && strikes(x.intent, target)), text).toBe(true)
    }
    expect(seen).toBeGreaterThan(5)
  })

  it('a friend who has just spoken is not asked why they are so quiet', () => {
    for (const { e, text, past } of all) {
      if (e.intent.type !== 'plead' || !text.includes('เงียบ')) continue
      const { target } = e.intent
      expect(past.filter((x) => x.day === e.day && x.intent.type !== 'react').slice(-5).some((x) => x.speaker === target), text).toBe(false)
    }
  })

  it('a self-declared jester is reminded of having said so', () => {
    const warned = all.filter(({ e, past }) => e.intent.type === 'warn' && past.some((x) => 'target' in e.intent && x.speaker === e.intent.target && (x.intent.type === 'introduce' || x.intent.type === 'claim_role') && x.intent.role === 'jester'))
    expect(warned.length).toBeGreaterThan(20)
    expect(warned.filter(({ text }) => holds(text, say.WARN_CLAIMED)).length / warned.length).toBeGreaterThan(0.4)
  })
})
