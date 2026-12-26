import { describe, expect, it } from 'vitest'
import { createPersonalities } from '../brain/personality.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PlayerId, SpeechIntent } from '../engine/types.ts'
import { EVENINGS } from './moods.ts'
import { byName } from './particles.ts'
import * as say from './phrases.ts'
import { reactionsOf } from './reactions.ts'
import { spend, type Line } from './recorded.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'
import { voiceOf } from './voices.ts'

/* What a Thai friend would trip over when reading a whole game out loud. */

const GAMES = Array.from({ length: 90 }, (_, i) => spend(`ear-${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!).lines)
const LINES = GAMES.flat()
const everyone = NAMES.map((_, id) => id)
const linesOf = (id: PlayerId) => LINES.filter(({ context }) => context.speaker === id)
const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [])
const EVERYTHING = [...new Set([...leaves(say), ...leaves(EVENINGS), ...everyone.flatMap((id) => [...leaves(voiceOf(id)), ...leaves(reactionsOf(id))])])]
const share = <T>(all: readonly T[], test: (one: T) => boolean) => all.filter(test).length / all.length
const uses = ({ phrases }: Line, bank: unknown) => leaves(bank).some((phrase) => phrases.includes(phrase))

describe('a joke', () => {
  it('is heard once an evening, and only from those it belongs to', () => {
    let told = 0
    for (const lines of GAMES) {
      const heard = new Set<string>()
      for (const { phrases, context, text } of lines) for (const phrase of phrases.filter(say.isJoke)) {
        told++
        expect(heard.has(phrase), text).toBe(false)
        expect(say.suits(phrase, context.speaker), text).toBe(true)
        heard.add(phrase)
      }
    }
    expect(told).toBeGreaterThan(100)
  })

  it('belongs to two people at the most', () => {
    for (const phrase of EVERYTHING.filter(say.isJoke)) expect(everyone.filter((id) => say.suits(phrase, id)).length, phrase).toBeLessThanOrEqual(2)
  })

  it('is what everyone has of their own for a slip, whatever slips out', () => {
    for (const { said } of Object.values(say.SLIPS)) {
      expect(said.every(say.isJoke)).toBe(true)
      for (const id of everyone) expect(said.filter((phrase) => say.suits(phrase, id)).length, NAMES[id]).toBeGreaterThan(0)
    }
  })
})

it('has everyone slip in their own words, also after calling themselves the cub', () => {
  for (const id of everyone) for (const slip of ['we', 'plan', 'lost_track'] as const) for (let i = 0; i < 20; i++) {
    const other = (id + 1) % NAMES.length
    const heard: Heard[] = [{ day: 1, speaker: id, intent: { type: 'threaten', target: other } }, { day: 1, speaker: other, intent: { type: 'accuse', target: id, reason: { kind: 'gut' } } }]
    const renderer = new TemplateRenderer(createRng(`slip${i}`, 'speech'))
    const text = renderer.render({ type: 'deny', accuser: other, slip }, { speaker: id, personality: createPersonalities('slip', 'normal')[id]!, names: NAMES, day: 1, heard, stress: 0, living: 9, wolves: 2, died: null, gone: [], caught: [] })
    for (const phrase of say.SLIPS[slip].said.filter((one) => renderer.uses.has(one))) expect(say.suits(phrase, id), `${NAMES[id]}: ${text}`).toBe(true)
  }
})

describe('a vote', () => {
  const votes = LINES.filter(({ intent }) => intent.type === 'vote')
  const isToFace = (line: Line) => uses(line, [say.VOTE_FACE, say.VOTE_FRIEND_FACE])

  it('is short, or to the face, or gives its reason, each about a third of the time', () => {
    const face = share(votes, isToFace)
    const short = share(votes, (line) => !isToFace(line) && line.phrases.length === 1)
    for (const part of [face, short, 1 - face - short]) {
      expect(part).toBeGreaterThan(0.25)
      expect(part).toBeLessThan(0.45)
    }
  })

  it('names whoever it is for', () => {
    for (const { intent, text } of votes) if (intent.type === 'vote') expect(text).toContain(NAMES[intent.target]!)
  })

  it('speaks to them or about them, and not both', () => {
    for (const { text } of votes.filter(isToFace)) expect(text.replace(/ขุนเขา|(คนอื่น|ที่ไหน)เขา/g, ''), text).not.toContain('เขา')
  })

  it('has nobody chased for an answer to a reason that was kept back', () => {
    const reason = { kind: 'followed', day: 1, against: 3 } as const
    const people = createPersonalities('kept', 'normal')
    let kept = 0
    for (let i = 0; i < 150; i++) {
      const renderer = new TemplateRenderer(createRng(`kept${i}`, 'speech'))
      const heard: Heard[] = []
      const speak = (speaker: PlayerId, intent: SpeechIntent) => {
        const text = renderer.render(intent, { speaker, personality: people[speaker]!, names: NAMES, day: 2, heard: [...heard], stress: 0, living: 9, wolves: 2, died: null, gone: [], caught: [] })
        heard.push({ day: 2, speaker, intent })
        return text
      }
      const vote = speak(8, { type: 'vote', target: 0, reason, from: null })
      speak(0, { type: 'deny', accuser: 8 })
      const press = speak(8, { type: 'press', target: 0, reason })
      if (vote.includes(NAMES[3]!)) continue
      kept++
      expect(press, `${vote} → ${press}`).toContain(NAMES[3]!)
      expect(press, `${vote} → ${press}`).not.toMatch(/ยังไม่(ได้)?ตอบ|เลี่ยง|ไม่ตรงคำถาม|อีกที|ถามใหม่|เฉไฉ/)
    }
    expect(kept).toBeGreaterThan(30)
  })
})

describe('words that read two ways', () => {
  it('"ว่า" and a name is never a charge, for it also means "that"', () => {
    const says = /^(ไม่|เป็น|แปลก|นี่แหละ|น่า|มี|ใช่|จะ|พูด|ได้|โกหก|คิด|ตรวจ|กัน|น่ะ )/
    const charges = EVERYTHING.filter((phrase) => [...phrase.matchAll(/(?<!ก|เรียกฉัน)ว่า\{(?:x|y|t|T|S|w|a|who|other|friend|ally)\}(.*)$/g)].some(([, rest]) => !says.test(rest!)))
    expect(charges).toEqual([])
  })

  it('nothing is "suddenly" done to someone after hours of it, and nobody is "left out" like a seat', () => {
    expect(EVERYTHING.filter((phrase) => /อยู่ดีๆ (ทำไม|พอ)|(^|ขอ|\} )เว้น\{[Tt]\}/.test(phrase))).toEqual([])
  })

  it('nobody falls into a pit that sounds like love, lets votes be poured, or is told to be quick with a stage direction', () => {
    expect(EVERYTHING.filter((phrase) => /ตกหลุม|^เทโหวต|หันมาทาง|แท่นแท้น|คำใบ้มาแล้ว|ใจลอย|ผสมโรง/.test(phrase))).toEqual([])
  })
})

describe('openers', () => {
  it('never pile up', () => {
    for (const { text } of LINES) expect(text).not.toMatch(/^(โอ๊ย|โว้ย|เอ้า|อ้าว|โถ่|แหม|เอ่อ|กรี๊ด|เฮ้ย)[ก-๙]* (โอ๊ย|เอ้า|อ้าว|โถ่|แหม|แหน่ะ|เอ่อ|โห |โอเค|หา )/)
  })

  it('never say "well" twice', () => {
    for (const { text } of LINES) expect(text).not.toMatch(/^ก็[ก-๙]+ ก็(?!ได้)/)
  })
})

describe('particles', () => {
  const GRIM = /ตาย(?!ตัว)|โดนฆ่า|ไม่รอด|โดนเก็บ|(ตรวจ|บอก|ยืนยัน)[ก-๙ ]*(?<!ไม่ใช่)เป็นหมาป่า/

  it('ask for agreement only where there is something to agree on', () => {
    for (const { text } of linesOf(8)) if (/เนอะ$/.test(text)) expect(text).toMatch(/(แปลก|น่าคิด|น่าสงสัย|พิรุธ|ทะแม่งๆ|ชัด|เพลิน|สนุก|ยาก|เงียบ|จริงๆ|เหมือนกัน|อยู่ดี|ลอยๆ|เลี่ยงๆ|กลางๆ|เฉยเลย|เกินเหตุ|ไม่ตรงกันเลย|กันตลอด|กันเอง|ไวมาก)[ๆ ]*เนอะ$/)
    expect(share(linesOf(8), ({ text }) => text.endsWith('เนอะ'))).toBeLessThan(0.03)
  })

  it('do not make a tic of the loudest one’s นะ', () => {
    const own = GAMES.map((lines) => lines.filter(({ context, intent }) => context.speaker === 5 && intent.type !== 'react').map(({ text }) => text))
    expect(share(own.flat(), (text) => text.endsWith('นะ'))).toBeLessThan(0.25)
    for (const { text } of LINES) expect(text).not.toMatch(/นะทุกคน$/)
  })

  it('are never sweet about a death or a wolf', () => {
    for (const { text, context } of LINES) if (context.day > 0 && GRIM.test(text)) expect(text).not.toMatch(/(จ้า|จ้ะ|น้า|เนอะ)$/)
  })

  it('do not hang on a bare gasp', () => {
    for (const { text } of LINES) expect(text).not.toMatch(/^(ว้าย|อืม|หา|หืม)(นะ|จ้ะ|ย่ะ|ว่ะ|อะ|เว้ย|น้า|ค่ะ|ครับ)/)
    expect(EVERYTHING.filter((phrase) => /^(ว้าย|อืม)$/.test(phrase) && !everyone.some((id) => Object.values(voiceOf(id).openers).flat().includes(phrase)))).toEqual([])
  })

  it('are said once in a line', () => {
    for (const { text, phrases } of LINES) {
      if (phrases.some((phrase) => /นะ .*นะ|ครับ.*ครับ/.test(phrase))) continue
      expect(text).not.toMatch(/ครับ.*ครับ/)
      expect(text).not.toMatch(/(?<!เนี่ย|เดี๋ยว)นะ (?!.*(แต่|นะลูก)).*(?<!เนี่ย)นะ(ครับ|คะ)?$/)
    }
  })
})

describe('the two who say ผม', () => {
  const YOU = /(?<!ขอบ)คุณ(?!พระ)/
  const [WARM, DRY] = [linesOf(0), linesOf(4)].map((lines) => lines.map(({ text }) => text)) as [string[], string[]]

  it('differ in what they call their friends and in how they close a line', () => {
    expect(share(WARM, (text) => YOU.test(text))).toBeLessThan(0.01)
    expect(share(DRY, (text) => YOU.test(text))).toBeGreaterThan(0.1)
    expect(share(WARM, (text) => text.endsWith('ครับ'))).toBeGreaterThan(0.5)
    expect(share(DRY, (text) => text.endsWith('ครับ'))).toBeLessThan(0.05)
  })

  it('share no ready-made phrases', () => {
    expect(EVERYTHING.filter((phrase) => say.suits(phrase, 0) && say.suits(phrase, 4) && !say.suits(phrase, 1) && !say.suits(phrase, 2))).toEqual([])
  })

  it.each([
    ['ก็ตอนนั้นสงสัยคุณจริงๆ', 'ก็ตอนนั้นสงสัยใบเตยจริงๆ'],
    ['ใบเตย คุณพูดอย่างโหวตอย่าง', 'ใบเตยพูดอย่างโหวตอย่าง'],
    ['ใบเตย เมื่อวานคุณโหวตขุนเขา', 'ใบเตย เมื่อวานโหวตขุนเขา'],
    ['เดี๋ยวก่อนใบเตย คุณลงขุนเขาไป', 'เดี๋ยวก่อนใบเตย ใบเตยลงขุนเขาไป'],
    ['ใบเตย คุณกับขุนเขาแย่งบทกัน', 'ใบเตย ใบเตยกับขุนเขาแย่งบทกัน'],
    ['ขอบคุณใบเตย คุณพระช่วย', 'ขอบคุณใบเตย คุณพระช่วย'],
    ['ใบเตย ผมสงสัยคุณ', null],
  ])('puts a name for "you" where one fits: %s', (line, expected) => {
    expect(byName(line, 'ใบเตย', true)).toBe(expected)
  })

  it('does not say a name again after a bridge that has said it', () => {
    expect(byName('ใบเตย เรื่องเมื่อกี้ยังไม่จบนะ คุณปากว่าคนนึง', 'ใบเตย', false)).toBe('ใบเตย เรื่องเมื่อกี้ยังไม่จบนะ ปากว่าคนนึง')
    expect(byName('ที่ใบเตยว่าเมื่อกี้ คุณต่างหากที่ปลอม', 'ใบเตย', false)).toBeNull()
  })
})

describe('what the page shows', () => {
  it('has no word that belongs to the reveal, whatever is said', () => {
    expect(EVERYTHING.filter((phrase) => /ในใจ|บทจริง|ชนะ/.test(phrase))).toEqual([])
  })
})

describe('what only those who know the game well would follow', () => {
  it('is spelled out wherever the jester comes up: being voted out is what they are after', () => {
    const why = /โดนโหวต|โหวตออก|จบเกม|เกมจบ|เข้าทาง|จบกัน|เสี่ยง/
    expect([...say.WARN, ...say.VOTE_MOVE_JESTER].filter((phrase) => phrase.includes('{T}') && !why.test(phrase) && !/อาจเป็นตัวตลกจริง/.test(phrase))).toEqual([])
    expect(say.CHAT.some((phrase) => phrase.includes('ตัวตลก') && why.test(phrase))).toBe(true)
  })

  it('is said with its reason when someone has counted', () => {
    for (const phrase of say.WORKED_OUT.cub_left) expect(phrase).toMatch(/ลาก.*แปลว่า/)
  })
})
