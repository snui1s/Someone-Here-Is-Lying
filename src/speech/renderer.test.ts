import { describe, expect, it } from 'vitest'
import { createPersonalities } from '../brain/personality.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { EVENINGS } from './moods.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'

const says = (speaker: number, intent: SpeechIntent, day = 2): Heard => ({ speaker, intent, day })

/** The same meaning said in many separate games. */
function many(intent: SpeechIntent, speaker = 0, heard: readonly Heard[] = [], stress = 0): string[] {
  return Array.from({ length: 100 }, (_, i) =>
    new TemplateRenderer(createRng(`s${i}`, 'speech')).render(intent, {
      speaker, day: 2, heard, stress, living: 7, wolves: 1, died: null, gone: [], caught: [], names: NAMES, personality: { ...createPersonalities(`p${i}`, 'normal')[speaker]!, wit: 0.5 },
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
    const isRetort = (line: string) => EVENINGS.earnest.quarrel.reply.some((phrase) => line.replace(/[ก-๙]+ /, '').startsWith(phrase.replace(/[?.]$/, '').split('{')[0]!) || line.startsWith(phrase.replace(/[?.]$/, '').split('{')[0]!))
    for (const line of answers({ kind: 'quiet' }).filter((l) => !isRetort(l))) expect(line).toMatch(/ชี้/)
    for (const line of answers({ kind: 'mismatch', day: 1, said: 3, voted: 4 }).filter((l) => !isRetort(l))) expect(line).toMatch(/เปลี่ยนใจ/)
    for (const line of answers({ kind: 'seer_said', by: 3 }).filter((l) => !isRetort(l))) expect(line).toMatch(/ใบเตย/)
    for (const line of answers({ kind: 'voted_for', day: 1, against: 3 }).filter((l) => !isRetort(l))) expect(line).toMatch(/โหวต|ตอนนั้น|ใบเตย/)
  })

  it('answers a question as well as an accusation', () => {
    const asked = many({ type: 'deny', accuser: 1 }, 0, [says(1, { type: 'question', target: 0, reason: { kind: 'quiet' } })])
    for (const line of asked) expect(line).toMatch(/ชี้/)
  })

  it('calls a false inspection false', () => {
    const lines = many({ type: 'deny', accuser: 1 }, 0, [says(1, { type: 'claim_result', night: 2, target: 0, isWolf: true })])
    for (const line of lines) expect(line).toMatch(/ตรวจ|ส่อง/)
  })
})

describe('building on what others said', () => {
  const accuse: SpeechIntent = { type: 'accuse', target: 1, reason: { kind: 'voted_for', day: 1, against: 3 } }
  const agrees = /(?<!ไม่)เห็นด้วยกับ|พูดก็ถูก|จริงของ|คิดเหมือน(?!ผม)|อย่างที่.+บอก|พูดถูก/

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
    renderer.render({ type: 'accuse', target: 1, reason: { kind: 'quiet' } }, { speaker, day: 2, heard: [], stress: 0, living: 7, wolves: 1, died: null, gone: [], caught: [], names: NAMES, personality: createPersonalities('p', 'normal')[speaker]! }),
  )
  for (const point of ['หลายรอบ', 'กลางๆ', 'ตั้งนาน', 'แทงกั๊ก']) expect(lines.filter((l) => l.includes(point)).length).toBeLessThanOrEqual(1)
})

describe('voices', () => {
  it('makes every character sound different', () => {
    const vocabularies = NAMES.map((_, id) => new Set(many({ type: 'accuse', target: (id + 1) % NAMES.length, reason: { kind: 'quiet' } }, id).map((l) => l.replaceAll(NAMES[(id + 1) % NAMES.length]!, '_'))))
    for (let a = 0; a < NAMES.length; a++) for (let b = a + 1; b < NAMES.length; b++) {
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
      expect(text).not.toMatch(/ {2}|undefined|(นะ|น้า|อะ|จ้ะ|จ๊ะ|ครับ|ค่ะ|คะ) ?(นะ|น้า|อะ|จ้ะ|ค่ะ)( |$)|แล้วแล้ว/)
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
      const by = new RegExp(`(?:(?<!ไม่)เห็นด้วยกับ|คิดเหมือน|อย่างที่|เหตุผลเดียวกับ)(?:พี่)?(${NAMES.join('|')})`).exec(text)?.[1]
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
      return renderer.render(intent, { speaker, day: 2, heard: [], stress: 0, living: 7, wolves: 1, died: null, gone: [], caught: [], names: NAMES, personality: createPersonalities('p', 'normal')[speaker]! })
    })
    expect(new Set(lines).size).toBe(8)
  }
})

it('lets the character of fewest words say the same thing a dozen times without running out', () => {
  const accused: Heard[] = [says(1, { type: 'accuse', target: 3, reason: { kind: 'gut' } })]
  const intents: SpeechIntent[] = [
    { type: 'defend', target: 3, reason: { kind: 'gut' } }, { type: 'side', with: 1, against: 3 }, { type: 'dispute', target: 1, role: 'seer' },
    { type: 'accept', target: 1 }, { type: 'deny', accuser: 1, also: [3, 4] }, { type: 'press', target: 1, reason: { kind: 'gut' } },
  ]
  for (const intent of intents) {
    const renderer = new TemplateRenderer(createRng('stubborn', 'speech'))
    const lines = Array.from({ length: 12 }, () =>
      renderer.render(intent, { speaker: 2, day: 2, heard: accused, stress: 0, living: 7, wolves: 1, died: null, gone: [], caught: [], names: NAMES, personality: createPersonalities('p', 'normal')[2]! }),
    )
    expect(new Set(lines).size).toBe(12)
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
    for (const line of many(defend, 4, [says(0, accused)])) expect(line).toContain('ต้นกล้า')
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

it('talks about just starting only at the start of the first day', () => {
  const late = [says(1, { type: 'remark' }), says(2, { type: 'remark' })]
  for (const line of many({ type: 'remark' }, 0, late)) expect(line).not.toMatch(/เพิ่งเริ่ม/)
  for (let i = 0; i < 100; i++) for (const { text, day } of playGame(`early${i}`, 'normal').lines) if (day > 1) expect(text).not.toMatch(/เพิ่งเริ่ม|ถามเร็วไป/)
})

describe('sounding like people talking', () => {
  const games = Array.from({ length: 200 }, (_, i) => playGame(`talk${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!))
  const texts = games.flatMap((g) => g.lines.map((l) => l.text))

  it('uses no written or report language', () => {
    for (const text of texts) expect(text).not.toMatch(/กล่าวหา|โยนความผิด|เสียงของ|ผลคือ|ในฐานะ|ขอรายงาน|ชี้แจง|บริสุทธิ์/)
  })

  it('runs names into the sentence instead of setting them apart', () => {
    for (const text of texts) expect(text).not.toMatch(new RegExp(`(โหวต|(?<!ก)ว่า|เชื่อ|สงสัย|ตรวจ|กับ) (${NAMES.join('|')})`))
  })

  it('mixes short retorts with longer points', () => {
    // Introductions give a name and a role, so they are always longer.
    const lengths = games.flatMap((g) => g.lines.flatMap((l) => (l.day > 0 ? [l.text.length] : [])))
    expect(lengths.filter((n) => n <= 30).length / lengths.length).toBeGreaterThan(0.15)
    expect(lengths.filter((n) => n > 70).length / lengths.length).toBeLessThan(0.05)
  })

  it('rarely says the same thing over and over in one game', () => {
    const worst = games.map((g) => {
      const count = new Map<string, number>()
      for (const { text } of g.lines) {
        const plain = NAMES.reduce((t, name) => t.replaceAll(name, '_'), text)
        // How an inspection came out is a fact of the game, not a turn of phrase.
        for (const part of plain.split(/[ _]+/)) if (part.length > 10 && !part.startsWith('ไม่ใช่หมาป่า')) count.set(part, (count.get(part) ?? 0) + 1)
      }
      return Math.max(...count.values())
    })
    expect(worst.reduce((a, b) => a + b, 0) / worst.length).toBeLessThan(3)
  })

  it('refers back to a point everyone has heard instead of telling it again', () => {
    const accuse: SpeechIntent = { type: 'accuse', target: 1, reason: { kind: 'mismatch', day: 1, said: 3, voted: 4 } }
    for (const line of many(accuse, 0)) expect(line).toContain('ขุนเขา')
    const later = many(accuse, 0, [says(5, accuse)])
    expect(later.filter((l) => !l.includes('ขุนเขา')).length).toBe(later.length)
  })

  it('names whoever is being answered unless they spoke just before', () => {
    const attack = says(1, { type: 'accuse', target: 0, reason: { kind: 'gut' } })
    const between = says(5, { type: 'remark' })
    for (const line of many({ type: 'deny', accuser: 1 }, 0, [attack, between])) expect(line).toContain('มะลิ')
    expect(many({ type: 'deny', accuser: 1 }, 0, [attack]).filter((l) => !l.includes('มะลิ')).length).toBeGreaterThan(40)
  })
})

it('gives every character an outburst of their own', () => {
  const outbursts = NAMES.map((_, id) => many({ type: 'snap', target: (id + 1) % NAMES.length, blurt: null }, id, [], 1))
  const starts = outbursts.map((lines) => new Set(lines.map((l) => l.slice(0, 8))))
  for (let a = 0; a < NAMES.length; a++) for (let b = a + 1; b < NAMES.length; b++) expect([...starts[a]!].some((s) => starts[b]!.has(s))).toBe(false)
  for (const line of many({ type: 'snap', target: 1, blurt: 'wolf' }, 0, [], 1)) expect(line).toContain('หมาป่า')
  for (const line of many({ type: 'snap', target: 1, blurt: 'seer' }, 0, [], 1)) expect(line).toContain('ผู้หยั่งรู้')
})

it('does not claim to agree with someone who only asked a question', () => {
  const asked = says(5, { type: 'question', target: 1, reason: { kind: 'gut' } })
  for (const line of many({ type: 'accuse', target: 1, reason: { kind: 'gut' } }, 0, [asked])) expect(line).not.toContain('ฟ้าใส')
})

it('owns up to a mistake only if there was one', () => {
  const credit: SpeechIntent = { type: 'credit', target: 7, wolf: 3 }
  const before = says(0, { type: 'accuse', target: 7, reason: { kind: 'followed', day: 1, against: 3 } }, 1)
  for (const line of many(credit, 0, [before])) expect(line).not.toMatch(/ผิดเอง|ผิดไป|ไม่น่าไปค้าน/)
  for (const line of many(credit, 0, [says(0, { type: 'dispute', target: 7, role: 'seer' }, 1)])) expect(line).toMatch(/ผิดเอง|ผิดไป|ไม่น่าไปค้าน/)
})

it('always has something to say to two people, even when the topic is one of them', () => {
  const heard: Heard[] = [says(3, { type: 'side', with: 1, against: 0 }), says(1, { type: 'accuse', target: 0, reason: { kind: 'same_role', role: 'seer', with: 3 } })]
  for (const kind of ['same_role', 'seer_said', 'cosy', 'false_claim'] as const) {
    const reason = ({ same_role: { kind, role: 'seer', with: 3 }, seer_said: { kind, by: 3 }, cosy: { kind, with: 3 }, false_claim: { kind, about: 3 } } as const)[kind] as Reason
    for (const line of many({ type: 'deny', accuser: 1, also: [3] }, 0, [heard[0]!, says(1, { type: 'accuse', target: 0, reason })])) {
      expect(line.replace(/มะลิ|ใบเตย|กับ| /g, '').length, line).toBeGreaterThan(5)
      expect(line.split('ใบเตย').length, line).toBe(2)
    }
  }
})

describe('stress in the voice', () => {
  const attack = [says(1, { type: 'accuse', target: 0, reason: { kind: 'gut' } }), says(0, { type: 'deny', accuser: 1 }), says(1, { type: 'press', target: 0, reason: { kind: 'gut' } })]
  const outburst = /ไม่รู้จะพูดอะไรแล้ว|ต้องเป็นผมด้วย|ผมก็พูดไปหมดแล้วนะ|เสียใจทีหลัง|พอเถอะครับ|โอ๊ย|ไม่ใช่นะครับ/

  it('never boils over while calm, and does ever more often as stress grows', () => {
    const share = (stress: number) => many({ type: 'deny', accuser: 1 }, 0, attack, stress).filter((l) => outburst.test(l)).length
    expect(share(0)).toBe(0)
    expect(share(0.6)).toBeGreaterThan(share(0.4))
    expect(share(0.95)).toBeGreaterThan(share(0.6))
    expect(share(0.95)).toBeGreaterThan(40)
  })

  it('never says the same thing twice in one line', () => {
    for (let speaker = 0; speaker < NAMES.length; speaker++) for (const line of many({ type: 'deny', accuser: (speaker + 1) % NAMES.length }, speaker, attack.map((h) => ({ ...h, speaker: h.speaker === 0 ? speaker : (speaker + 1) % NAMES.length, intent: 'target' in h.intent ? { ...h.intent, target: speaker } : { type: 'deny' as const, accuser: (speaker + 1) % NAMES.length } })), 0.95)) {
      const words = line.split(' ').filter((w) => w.length > 8)
      expect(new Set(words).size, line).toBe(words.length)
    }
  })

  it('does not blurt something out before reporting an inspection', () => {
    for (const line of many({ type: 'claim_result', night: 2, target: 3, isWolf: true }, 0, [], 1)) expect(line).not.toMatch(/^(พอเถอะ|โอ๊ย|ให้ตาย)/)
  })

  it('makes a polite character drop some of the politeness', () => {
    const polite = (stress: number) => many({ type: 'accuse', target: 1, reason: { kind: 'quiet' } }, 0, [], stress).filter((l) => l.endsWith('ครับ')).length
    expect(polite(0.95)).toBeLessThan(polite(0))
  })

  it('mentions a dead claimant or the last chance only when it is true', () => {
    let seen = 0
    for (let i = 0; i < 300; i++) {
      const { state, lines } = playGame(`clock${i}`, 'normal')
      let line = 0
      let living = 10
      let wolves = 2
      const clocks = new Set<string>()
      state.events.forEach((event) => {
        if ((event.type === 'dawn' && event.died !== null) || (event.type === 'vote' && event.eliminated !== null)) living--
        if (event.type === 'vote' && event.wolf) wolves--
        if (event.type !== 'speech') return
        const { text } = lines[line++]!
        const clock = /พลาดอีกทีคือจบ|เหลือน้อยลงทุกที|เหลือกันแค่/.exec(text)?.[0]
        if (clock !== undefined) {
          expect(clocks.has(clock), text).toBe(false)
          clocks.add(clock)
        }
        if (/พลาดอีกทีคือจบ/.test(text)) expect(living - 2).toBeLessThanOrEqual(wolves * 2)
        const count = /เหลือกันแค่ (\d) คน/.exec(text)?.[1]
        if (count !== undefined) expect(Number(count)).toBe(living)
        if (/ไม่มีใครช่วยตรวจแล้ว|เปิดตัวแล้วก็โดนฆ่า|เป็นผู้หยั่งรู้ก็ตายแล้ว/.test(text)) {
          seen++
          const died = state.events.findLast((e) => e.type === 'dawn' && e.day === event.day)
          expect(died?.type === 'dawn' && died.died !== null && text.includes(NAMES[died.died]!)).toBe(true)
        }
      })
    }
    expect(seen).toBeGreaterThan(2)
  })
})
