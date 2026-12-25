import { describe, expect, it } from 'vitest'
import { heldRoles, strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { MOODS, tableMoodOf } from '../brain/table.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PlayerId, PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { EVENINGS } from './moods.ts'
import * as say from './phrases.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'
import { voiceOf } from './voices.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
interface Line {
  readonly s: Speech
  readonly text: string
  readonly past: readonly Speech[]
  readonly caught: readonly PlayerId[]
  readonly gone: readonly PlayerId[]
  readonly mood: string
}
const name = (id: PlayerId) => NAMES[id]!
/** Every line of a good many games, as the table heard it. */
const lines: readonly Line[] = Array.from({ length: 240 }, (_, i) => `joint${i}`).flatMap((seed, i) => {
  const { state, lines: said } = playGame(seed, (['easy', 'normal', 'hard'] as const)[i % 3]!)
  const out: Line[] = []
  const past: Speech[] = []
  const caught: PlayerId[] = []
  const gone: PlayerId[] = []
  let at = 0
  for (const e of state.events) {
    if (e.type === 'dawn' && e.died !== null) gone.push(e.died)
    if (e.type === 'vote' && e.eliminated !== null) {
      gone.push(e.eliminated)
      if (e.wolf) caught.push(e.eliminated)
    }
    if (e.type === 'drag') gone.push(e.victim)
    if (e.type !== 'speech') continue
    out.push({ s: e, text: said[at++]!.text, past: [...past], caught: [...caught], gone: [...gone], mood: tableMoodOf(seed) })
    if (e.intent.type !== 'react') past.push(e)
  }
  return out
})
const today = ({ s, past }: Line) => past.filter((e) => e.day === s.day)
/** What `line` answers, if it is an answer. */
const attackOn = (line: Line): Speech | undefined => {
  const { intent, speaker } = line.s
  return intent.type === 'deny' && intent.accuser !== null ? line.past.findLast((e) => e.speaker === intent.accuser && strikes(e.intent, speaker)) : undefined
}
/** The words of a phrase that has nothing to fill in, as they would be heard. */
const plainWords = (phrases: readonly string[]) => phrases.filter((p) => !p.includes('{')).map((p) => p.replace(/[?.]+$/, ''))
/** Calls, names and closing words, which are nobody's opinion. */
const bare = (text: string) => NAMES.reduce((t, n) => t.replaceAll(`พี่${n}`, '').replaceAll(`ป้า${n}`, '').replaceAll(n, ''), text).trim()

/** Lets the renderer say one line after others, many times over. The first four players have left. */
function sayMany(heard: readonly (readonly [PlayerId, SpeechIntent])[], opts: { day?: number; stress?: number; gone?: readonly PlayerId[]; caught?: readonly PlayerId[]; wit?: number } = {}): string[] {
  const { day = 2, stress = 0, gone = [], caught = [], wit = 0.5 } = opts
  return Array.from({ length: 120 }, (_, i) => {
    const renderer = new TemplateRenderer(createRng(`j${i}`, 'speech'), MOODS[i % MOODS.length])
    const people = createPersonalities(`j${i}`, 'normal')
    const past: Heard[] = []
    let text = ''
    for (const [speaker, intent] of heard) {
      text = renderer.render(intent, { speaker, personality: { ...people[speaker]!, wit }, names: NAMES, day, heard: [...past], stress, living: 8, wolves: 2, died: null, gone, caught })
      past.push({ day, speaker, intent })
    }
    return text
  })
}
const accuse = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'accuse', target, reason })
const question = (target: PlayerId, reason: Reason): SpeechIntent => ({ type: 'question', target, reason })

describe('a retort', () => {
  it('is the whole reply, never the start of an answer that contradicts it', () => {
    let retorts = 0
    for (const line of lines) {
      if (line.s.intent.type !== 'deny' || line.s.intent.slip) continue
      const said = bare(line.text)
      const retort = plainWords(EVENINGS[line.mood as keyof typeof EVENINGS].quarrel.reply).find((words) => said.startsWith(words))
      // Some of them have taken to one as an opener of their own.
      if (retort === undefined || voiceOf(line.s.speaker).hot.openers.includes(retort)) continue
      retorts++
      expect(said.slice(retort.length).trim().length, `${line.text}`).toBeLessThanOrEqual(9)
    }
    expect(retorts).toBeGreaterThan(20)
  })

  it('is no answer to a friendly question or to being asked for a role', () => {
    const all = MOODS.flatMap((mood) => plainWords(EVENINGS[mood].quarrel.reply))
    for (const kind of ['friend', 'hid_role'] as const) {
      for (const text of sayMany([[8, question(0, { kind })], [0, { type: 'deny', accuser: 8 }]])) for (const words of all) expect(bare(text).startsWith(words), text).toBe(false)
    }
  })
})

describe('an answer', () => {
  it('to being asked for a role is never a loss for words', () => {
    const lost = plainWords(say.FUMBLED)
    for (const kind of ['friend', 'hid_role'] as const) {
      for (const text of sayMany([[8, question(0, { kind })], [0, { type: 'deny', accuser: 8 }]], { wit: 0.1 })) for (const words of lost) expect(text).not.toContain(words)
    }
  })

  it('names whoever it is for, unless they have just spoken to the speaker', () => {
    let named = 0
    for (const line of lines) {
      const { intent, speaker, day } = line.s
      if (intent.type !== 'deny' || intent.accuser === null || intent.also?.length) continue
      const last = today(line).at(-1)
      if (!last || last.day !== day || last.speaker !== intent.accuser || strikes(last.intent, speaker)) continue
      named++
      expect(line.text, `after ${JSON.stringify(last.intent)}`).toContain(name(intent.accuser))
    }
    expect(named).toBeGreaterThan(10)
  })

  it('to several people who hold different things against someone picks none of them', () => {
    const crowd: readonly (readonly [PlayerId, SpeechIntent])[] = [[8, accuse(0, { kind: 'nervous', day: 2 })], [7, accuse(0, { kind: 'voted_for', day: 1, against: 3 })], [0, { type: 'deny', accuser: 7, also: [8] }]]
    const answers = plainWords([...say.ANSWER.voted_for, ...say.ANSWER.nervous])
    for (const text of sayMany(crowd)) for (const words of answers) expect(text).not.toContain(words)
  })

  it('in a fight over a role is about the role', () => {
    const fight: readonly (readonly [PlayerId, SpeechIntent])[] = [
      [0, { type: 'claim_role', role: 'jester' }], [8, { type: 'claim_role', role: 'jester' }], [8, accuse(0, { kind: 'same_role', role: 'jester', with: 8 })], [0, { type: 'deny', accuser: 8 }],
    ]
    for (const text of sayMany(fight)) expect(text).not.toMatch(/^(ตะวัน )?ไม่ใช่(ผม|เรา)/)
  })

  it('sends nobody to talk to the dead', () => {
    for (const kind of ['question', 'accuse'] as const) {
      for (const text of sayMany([[8, { type: kind, target: 0, reason: { kind: 'friend_doubts', day: 1, by: 3 } }], [0, { type: 'deny', accuser: 8 }]], { gone: [3] })) expect(text).not.toMatch(/เดี๋ยว.*(คุย|เคลียร์)|แค่ยังไม่เข้าใจ/)
    }
  })

  it('takes someone at their word when they shout that they are the wolf', () => {
    for (const text of sayMany([[8, accuse(0)], [0, { type: 'snap', target: 8, blurt: 'wolf' }], [8, { type: 'deny', accuser: 0 }]])) expect(text).not.toMatch(/ใจเย็น|ไม่ได้ตั้งใจ|ไม่ว่าแล้ว|พักก่อน|พูดดีๆ/)
  })

  it('of someone who says they are the cub does not look for the real wolf', () => {
    for (const line of lines) {
      if (line.s.intent.type !== 'deny' || heldRoles(line.past).get(line.s.speaker)?.role !== 'cub') continue
      expect(line.text).not.toMatch(/หมาป่าตัวจริง|หมาป่าก็ยิ้ม|(?<!ถ้า)ไม่ใช่(หมาป่า|ผม|เรา|หนู|ฉัน|พี่|ป้า)/)
    }
  })
})

describe('an announcement', () => {
  it('of an answer comes only with one', () => {
    for (const { s, text } of lines) {
      if (s.intent.type !== 'deny' || !/^(.{0,12} )?ขอ(รวบ)?ตอบ/.test(text)) continue
      expect(plainWords([...say.ANSWER_ALL, ...say.FUMBLED, ...MOODS.flatMap((mood) => EVENINGS[mood].quarrel.reply)]).some((w) => text.includes(w)), text).toBe(false)
    }
  })

  it('that a retort leads nowhere: it follows on from nothing', () => {
    for (const { s, text, mood } of lines) {
      if (s.intent.type !== 'deny' || s.intent.slip) continue
      const said = bare(text)
      const retort = plainWords(EVENINGS[mood as keyof typeof EVENINGS].quarrel.reply).find((w) => said.includes(w) && w.length > 8)
      if (retort) expect(said.indexOf(retort), text).toBeLessThanOrEqual(16)
    }
  })

  it('that someone has changed their mind overnight is not made by one after another', () => {
    let last = -99
    lines.forEach((line, at) => {
      if (line.s.intent.type !== 'accuse' || !/วันนี้ไม่แล้ว/.test(line.text)) return
      expect(at - last > 6 || lines[last]?.s.day !== line.s.day, line.text).toBe(true)
      last = at
    })
  })

  it('that someone takes no side is not made by one who has', () => {
    for (const line of lines) if (/ไม่กล้าเข้าข้างใคร/.test(line.text)) expect(today(line).some((e) => e.speaker === line.s.speaker && e.intent.type === 'side'), line.text).toBe(false)
  })
})

describe('the dead', () => {
  it('who claimed to see are missed out loud, though not in the middle of a vote', () => {
    const lost = say.SEER_LOST.map((p) => p.replace(/[?.]+$/, '').split('{lost}').sort((a, b) => b.length - a.length)[0]!)
    const missed = lines.filter((line) => lost.some((w) => line.text.includes(w)))
    expect(missed.length).toBeGreaterThan(2)
    for (const line of missed) expect(line.s.intent.type, line.text).toBe('remark')
  })
})

describe('words that end a line', () => {
  it('agree with the word before them', () => {
    for (const { text } of lines) {
      expect(text).not.toMatch(/(?<!ว่า|ยัง)ไง(นะ|น้า|ย่ะ|ว่ะ|วะ|อะ|จ้ะ)/)
      if (!/อย่า|ไม่|ว่าอะไรนะ/.test(text)) expect(text).not.toMatch(/(อะไร|ใคร|ไหน|เหรอ)(นะ|น้า|นะทุกคน|อ่า)$/)
      expect(text).not.toMatch(/(นะ|ไง|นี่|สิ|ล่ะ|เหรอ)ค่ะ/)
      expect(text).not.toMatch(/(?<!\.)\.\.(?!\.)/)
    }
  })

  it('trail off after an opinion only, never after an answer that says nothing', () => {
    for (const { s, text, mood } of lines) {
      if (!['remark', 'defend', 'side', 'accept'].includes(s.intent.type)) continue
      const { view } = EVENINGS[mood as keyof typeof EVENINGS].tail
      const body = text.replace(/(ครับ|ค่ะ|คะ|นะ|จ้ะ|จ้า|ย่ะ|เว้ย|ว่ะ|อะ|น้า|เนอะ|ทุกคน|ลูก| )+$/, '')
      for (const words of plainWords(view)) expect(body.endsWith(` ${words}`), text).toBe(false)
    }
  })
})

describe('what the table knows', () => {
  it('nobody answers for the inspection of an exposed wolf', () => {
    const waves = [...say.DESPITE.checked.still, ...say.DESPITE.checked.doubting]
    for (const { text, caught } of lines) for (const id of caught) {
      for (const wave of waves) for (const who of [name(id), `พี่${name(id)}`, `ป้า${name(id)}`]) {
        const words = wave.replace('{other}', who).split(/\{\w+\}/)[0]!.replace(/[?.]+$/, '')
        if (words.includes(name(id)) && words.length > name(id).length + 6) expect(text).not.toContain(words)
      }
    }
  })

  it('nobody drops someone and follows them in one breath', () => {
    for (const { s, text } of lines) {
      if (s.intent.type !== 'vote' || s.intent.from === null) continue
      const from = name(s.intent.from)
      // The reason may well be about them.
      if (Object.entries(s.intent.reason).some(([key, value]) => key !== 'day' && value === (s.intent as { from: PlayerId }).from)) continue
      expect(text.split(from).length - 1, text).toBeLessThanOrEqual(1)
    }
  })

  it('nobody who has picked a side wonders aloud who is real', () => {
    const wondering = say.REMARK_ROLES.map((p) => p.replace(/[?.]+$/, '').split('{role}').filter((w) => w.length > 6)).flat()
    for (const line of lines) {
      if (line.s.intent.type !== 'remark' || !wondering.some((w) => line.text.includes(w))) continue
      const fight = today(line).findLast((e) => e.intent.type === 'contest')
      const rivals = fight?.intent.type === 'contest' ? [fight.speaker, fight.intent.target] : []
      const taken = today(line).some((e) => e.speaker === line.s.speaker && (e.intent.type === 'side' || e.intent.type === 'dispute') && rivals.some((id) => strikes(e.intent, id)))
      expect(taken, line.text).toBe(false)
    }
  })

  it('no jester offers to be voted out as a stake', () => {
    for (const { s, text } of lines) if (s.intent.type === 'contest' && s.intent.role === 'jester') expect(text).not.toMatch(/ยอมโดนโหวต/)
  })

  it('nobody is blamed for a vote against a seer who had not spoken yet', () => {
    const late: readonly (readonly [PlayerId, SpeechIntent])[] = [[8, accuse(0, { kind: 'voted_seer', day: 1, seer: 3 })], [0, { type: 'deny', accuser: 8 }]]
    for (const text of sayMany([[3, { type: 'claim_result', night: 2, target: 5, isWolf: false }], ...late])) expect(text).not.toMatch(/คิดว่าปลอม|พูดจริง/)
  })
})

describe('a hit back at someone', () => {
  it('over being accused does not promise anything else', () => {
    const texts = sayMany([[8, accuse(0)], [0, accuse(8, { kind: 'accused_me', day: 2 })]])
    for (const text of texts) expect(text).not.toMatch(/ถามตัวเอง|มีเหมือนกัน|เรื่องค้าง|ต้องตอบ|เอาตัวเองให้รอด/)
  })
})

describe('a line cut short', () => {
  const words = (phrases: readonly string[]) => phrases.map((p) => new RegExp(p.replace(/[?.]+$/, '').replace(/[()[\]\\^$*+|]/g, '\\$&').replace(/\{\w+\}/g, '.*?').replace(/ /g, ' ?')))

  it('never happens to a retort that comes late', () => {
    const late: readonly (readonly [PlayerId, SpeechIntent])[] = [[8, accuse(0)], [5, accuse(3)], [6, accuse(3)], [0, accuse(8, { kind: 'accused_me', day: 2 })]]
    for (const text of sayMany(late)) expect(words(say.RETORT_ACCUSED).some((w) => w.test(text)), text).toBe(true)
  })

  it('has nothing trailing after someone who has said it all before', () => {
    const reason: Reason = { kind: 'nervous', day: 2 }
    const again: readonly (readonly [PlayerId, SpeechIntent])[] = [[8, accuse(0, reason)], [0, { type: 'deny', accuser: 8 }], [8, { type: 'press', target: 0, reason }], [0, { type: 'deny', accuser: 8 }]]
    const tails = MOODS.flatMap((mood) => plainWords(EVENINGS[mood].tail.reply))
    const done = words(say.ALREADY_SAID)
    for (const text of sayMany(again)) if (done.some((w) => w.test(text))) for (const tail of tails) expect(text.replace(/(ครับ|นะครับ|นะ| )+$/, '').endsWith(` ${tail}`), text).toBe(false)
  })

  it('is what a retort is, so nobody loses their temper before a calm one', () => {
    const calm = plainWords(EVENINGS.mellow.quarrel.reply)
    const texts = sayMany([[8, accuse(0, { kind: 'nervous', day: 2 })], [0, { type: 'deny', accuser: 8 }]], { stress: 0.9 })
    for (const text of texts) for (const c of calm) if (text.includes(c)) for (const hot of voiceOf(0).hot.openers) expect(text.startsWith(hot), text).toBe(false)
  })
})

describe('a word thrown in', () => {
  it('never runs out, however often the same friend is teased by the same person', () => {
    for (let speaker = 0; speaker < NAMES.length; speaker++) for (const to of [9, 0]) for (const mood of MOODS) {
      if (speaker === to) continue
      const renderer = new TemplateRenderer(createRng(`tease${speaker}`, 'speech'), mood)
      const personality = createPersonalities('tease', 'normal')[speaker]!
      const heard: Heard[] = [{ day: 1, speaker: to, intent: { type: 'remark' } }]
      for (let i = 0; i < 6; i++) expect(renderer.render({ type: 'react', what: 'tease', to }, { speaker, personality, names: NAMES, day: 1, heard, stress: 0, living: 10, wolves: 2, died: null, gone: [], caught: [] }).length).toBeLessThan(45)
    }
  })
})

describe('a bodyguard who has said so already', () => {
  it('does not announce the role again when naming the one they saved', () => {
    const personality = createPersonalities('again', 'normal')[3]!
    const said = (heard: Heard[]) => Array.from({ length: 30 }, (_, i) =>
      new TemplateRenderer(createRng(`again${i}`, 'speech'), MOODS[0]!).render({ type: 'claim_guard', night: 1, target: 5 }, { speaker: 3, personality, names: NAMES, day: 1, heard, stress: 0, living: 10, wolves: 2, died: null, gone: [], caught: [] }))
    for (const line of said([{ day: 1, speaker: 3, intent: { type: 'claim_role', role: 'bodyguard' } }])) {
      expect(line).toContain(NAMES[5]!)
      expect(line).not.toContain('เป็นบอดี้การ์ด')
    }
    for (const line of said([])) expect(line).toContain('บอดี้การ์ด')
  })
})

describe('someone who has just heard they were saved', () => {
  it('does not take it like a bystander', () => {
    const personality = createPersonalities('saved', 'normal')[4]!
    const heard: Heard[] = [{ day: 1, speaker: 3, intent: { type: 'claim_guard', night: 1, target: 4 } }]
    const lines = Array.from({ length: 30 }, (_, i) =>
      new TemplateRenderer(createRng(`saved${i}`, 'speech'), MOODS[0]!).render({ type: 'react', what: 'news', to: null }, { speaker: 4, personality, names: NAMES, day: 1, heard, stress: 0, living: 10, wolves: 2, died: null, gone: [], caught: [] }))
    for (const line of lines) expect(line).toMatch(/เกือบ|รอด|ขอบคุณ|มาหา/)
  })
})

describe('days', () => {
  it('are named the way people do', () => {
    for (const { text } of lines) expect(text).not.toMatch(/วันที่ \d/)
  })
})
