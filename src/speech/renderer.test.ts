import { describe, expect, it } from 'vitest'
import { createPersonalities } from '../brain/personality.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'

const says = (speaker: number, intent: SpeechIntent, day = 2): Heard => ({ speaker, intent, day })

/** The same meaning said in many separate games. */
function many(intent: SpeechIntent, speaker = 0, heard: readonly Heard[] = []): string[] {
  return Array.from({ length: 100 }, (_, i) =>
    new TemplateRenderer(createRng(`s${i}`, 'speech')).render(intent, {
      speaker, day: 2, heard, names: NAMES, personality: createPersonalities(`p${i}`, 'normal')[speaker]!,
    }),
  )
}

const REASONS: readonly Reason[] = [
  { kind: 'gut' }, { kind: 'quiet' }, { kind: 'voted_for', day: 1, against: 3 }, { kind: 'voted_me', day: 1 },
  { kind: 'accused_me', day: 1 }, { kind: 'victim_suspected', day: 2, victim: 3 }, { kind: 'mismatch', day: 1, said: 3, voted: 4 },
  { kind: 'no_reason', day: 1, against: 3 }, { kind: 'followed', day: 1, against: 3 }, { kind: 'nervous', day: 1 }, { kind: 'seer_said', by: 3 },
]

describe('answering an accusation', () => {
  const answers = (reason: Reason) => many({ type: 'deny', accuser: 1 }, 0, [says(1, { type: 'accuse', target: 0, reason })])

  it('speaks to the reason that was given', () => {
    for (const line of answers({ kind: 'quiet' })) expect(line).toMatch(/ชี้/)
    for (const line of answers({ kind: 'mismatch', day: 1, said: 3, voted: 4 })) expect(line).toMatch(/เปลี่ยนใจ/)
    for (const line of answers({ kind: 'seer_said', by: 3 })) expect(line).toMatch(/ใบเตย/)
    for (const line of answers({ kind: 'voted_for', day: 1, against: 3 })) expect(line).toMatch(/โหวต/)
  })

  it('answers a question as well as an accusation', () => {
    const asked = many({ type: 'deny', accuser: 1 }, 0, [says(1, { type: 'question', target: 0, reason: { kind: 'quiet' } })])
    for (const line of asked) expect(line).toMatch(/ชี้/)
  })

  it('calls a false inspection false', () => {
    const lines = many({ type: 'deny', accuser: 1 }, 0, [says(1, { type: 'claim_result', night: 2, target: 0, isWolf: true })])
    for (const line of lines) expect(line).toMatch(/ตรวจ/)
  })
})

describe('building on what others said', () => {
  const accuse: SpeechIntent = { type: 'accuse', target: 1, reason: { kind: 'voted_for', day: 1, against: 3 } }
  const agrees = /เห็นด้วยกับ|เหมือนที่|คิดเหมือน/

  it('often agrees by name with someone who accused the same player today', () => {
    const lines = many(accuse, 0, [says(5, { ...accuse })])
    expect(lines.filter((l) => agrees.test(l) && l.includes('ฟ้าใส')).length).toBeGreaterThan(20)
  })

  it('never agrees with nobody, with itself or with yesterday', () => {
    for (const heard of [[], [says(0, accuse)], [says(5, accuse, 1)]]) {
      for (const line of many(accuse, 0, heard)) expect(line).not.toMatch(agrees)
    }
  })
})

it('does not make the same point twice while another is left', () => {
  const renderer = new TemplateRenderer(createRng('twice', 'speech'))
  const lines = [2, 4, 5].map((speaker) =>
    renderer.render({ type: 'accuse', target: 1, reason: { kind: 'quiet' } }, { speaker, day: 2, heard: [], names: NAMES, personality: createPersonalities('p', 'normal')[speaker]! }),
  )
  for (const point of ['ยังไม่ชี้ใครเลย', 'เอาแต่พูดกลางๆ', 'มาตั้งนาน']) expect(lines.filter((l) => l.includes(point)).length).toBe(1)
})

describe('voices', () => {
  it('makes the eight characters sound different', () => {
    const vocabularies = NAMES.map((_, id) => new Set(many({ type: 'accuse', target: (id + 1) % 8, reason: { kind: 'quiet' } }, id).map((l) => l.replaceAll(NAMES[(id + 1) % 8]!, '_'))))
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) {
      const shared = [...vocabularies[a]!].filter((l) => vocabularies[b]!.has(l)).length
      expect(shared / vocabularies[a]!.size).toBeLessThan(0.35)
    }
  })

  it('states an inspection without hedging, and says how it came out', () => {
    for (let speaker = 0; speaker < 7; speaker++) {
      for (const isWolf of [true, false]) {
        for (const line of many({ type: 'claim_result', night: 2, target: 7, isWolf }, speaker)) {
          expect(line).not.toMatch(/ไม่แน่ใจ|มั้ง|รู้สึก/)
          expect(line).toContain('ผู้หยั่งรู้')
          expect(line).toContain(isWolf ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า')
        }
      }
    }
  })
})

describe('wording', () => {
  it('names the player it is about, whatever the reason', () => {
    for (const reason of REASONS) for (const type of ['accuse', 'question'] as const) {
      for (const line of many({ type, target: 1, reason })) expect(line).toContain('มะลิ')
    }
  })

  it('never defends someone with a reason that sounds like an accusation', () => {
    for (const line of many({ type: 'defend', target: 1, reason: { kind: 'gut' } })) expect(line).not.toMatch(/แปลก|ตะหงิด|น่าสงสัย/)
  })

  it('has clean spacing and no stacked particles', () => {
    for (let i = 0; i < 60; i++) for (const { text } of playGame(`w${i}`, 'normal').lines) {
      expect(text).toBe(text.trim())
      expect(text).not.toMatch(/ {2}|undefined|(นะ|น้า|อะ|จ้ะ|จ๊ะ|ครับ|ค่ะ|คะ) ?(นะ|น้า|อะ|จ้ะ|ค่ะ)( |$)/)
    }
  })
})

it('never runs out of lines or repeats one', () => {
  for (const difficulty of ['easy', 'normal', 'hard'] as const) for (let i = 0; i < 300; i++) {
    const lines = playGame(`r${i}`, difficulty).lines.map((l) => l.text)
    expect(new Set(lines).size).toBe(lines.length)
  }
})

it('credits agreement only to someone who really accused that player that day', () => {
  let seen = 0
  for (let i = 0; i < 200; i++) {
    const { state, lines } = playGame(`c${i}`, 'normal')
    const speeches = state.events.filter((e): e is Extract<PublicEvent, { type: 'speech' }> => e.type === 'speech')
    lines.forEach(({ text }, index) => {
      const by = /(?:เห็นด้วยกับ|เหมือนที่|คิดเหมือน) (\S+)/.exec(text)?.[1]
      if (by === undefined) return
      seen++
      const { intent, day } = speeches[index]!
      const target = 'target' in intent ? intent.target : -1
      const backed = speeches.slice(0, index).some((s) => s.day === day && NAMES[s.speaker] === by && 'target' in s.intent && s.intent.target === target)
      expect(backed, text).toBe(true)
    })
  }
  expect(seen).toBeGreaterThan(50)
})

it('has enough to say for a long game, even for characters without particles', () => {
  const intents: SpeechIntent[] = [
    { type: 'remark' }, { type: 'deny', accuser: null }, { type: 'deny', accuser: 1 },
    ...REASONS.flatMap((reason): SpeechIntent[] => [{ type: 'accuse', target: 1, reason }, { type: 'question', target: 1, reason }]),
    { type: 'defend', target: 1, reason: { kind: 'gut' } },
  ]
  for (const intent of intents) {
    const renderer = new TemplateRenderer(createRng('long', 'speech'))
    const lines = Array.from({ length: 8 }, (_, i) => {
      const speaker = i % 2 === 0 ? 2 : 4
      return renderer.render(intent, { speaker, day: 2, heard: [], names: NAMES, personality: createPersonalities('p', 'normal')[speaker]! })
    })
    expect(new Set(lines).size).toBe(8)
  }
})

describe('a question is not an accusation', () => {
  const asked: SpeechIntent = { type: 'question', target: 2, reason: { kind: 'gut' } }
  const defend: SpeechIntent = { type: 'defend', target: 2, reason: { kind: 'gut' } }
  const objects = /ไม่เห็นด้วย|ใจเย็น|ว่ามา/

  it('defending someone who was only asked, or was cleared, objects to nobody', () => {
    const cleared: SpeechIntent = { type: 'claim_result', night: 2, target: 2, isWolf: false }
    for (const intent of [asked, cleared]) {
      for (const line of many(defend, 4, [says(0, intent)])) expect(line).not.toMatch(objects)
    }
  })

  it('defending someone who was accused still answers the accuser', () => {
    const accused: SpeechIntent = { type: 'accuse', target: 2, reason: { kind: 'gut' } }
    for (const line of many(defend, 4, [says(0, accused)])) expect(line).toMatch(objects)
  })

  it('answering a plain question does not protest innocence', () => {
    for (const line of many({ type: 'deny', accuser: 0 }, 2, [says(0, asked)])) expect(line).not.toMatch(/ไม่ใช่หมาป่า|เข้าใจผิด/)
  })
})

it('ends a question the way a question ends', () => {
  for (let i = 0; i < 300; i++) for (const { text } of playGame(`q${i}`, 'normal').lines) {
    expect(text).not.toMatch(/(ไหม|ล่ะ|เหรอ|ทำไม|ตรงไหน) ?(นะ|น้า|จ้ะ|ค่ะ|นะครับ|นะคะ|นะจ๊ะ|นะทุกคน)$/)
  }
})

it('never breaks a name apart when it swaps in a pronoun', () => {
  const heard = [says(1, { type: 'accuse', target: 0, reason: { kind: 'gut' } })]
  for (const line of many({ type: 'accuse', target: 1, reason: { kind: 'voted_for', day: 1, against: 4 } }, 0, heard)) {
    expect(line).toContain('ขุนเขา')
  }
})
