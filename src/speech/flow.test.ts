import { describe, expect, it } from 'vitest'
import { attackedBy } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import * as say from './phrases.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'
import { voiceOf } from './voices.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
/** Whether a line contains one of these phrases, whoever is named in it. */
const holds = (text: string, phrases: readonly string[]): boolean =>
  phrases.some((phrase) => new RegExp(phrase.replace(/[?.]$/, '').replace(/[()[\]\\^$*+|]/g, '\\$&').replace(/\{\w+\}/g, '.*?').replace(/ /g, ' ?')).test(text))

/** Renders a short exchange with one renderer, so that every line knows the ones before it. */
function exchange(seed: number, turns: readonly (readonly [number, SpeechIntent])[], day = 2, wit = 0.5): string[] {
  const renderer = new TemplateRenderer(createRng(`x${seed}`, 'speech'))
  // Neither slow nor sharp, unless that is what a test is about.
  const people = createPersonalities(`x${seed}`, 'normal').map((p) => ({ ...p, wit }))
  const heard: Heard[] = []
  return turns.map(([speaker, intent]) => {
    const text = renderer.render(intent, { speaker, day, heard: [...heard], stress: 0, living: 9, wolves: 2, died: null, caught: [], names: NAMES, personality: people[speaker]! })
    heard.push({ speaker, intent, day })
    return text
  })
}
const many = (turns: Parameters<typeof exchange>[1], day = 2, wit = 0.5) => Array.from({ length: 150 }, (_, i) => exchange(i, turns, day, wit))

const DODGED = /ไม่ตรงคำถาม|เลี่ยง|ไม่ตอบ|ยังไม่ได้ตอบ|เปลี่ยนเรื่อง|ล่ะ( |$|คะ|จ๊ะ|ครับ|วะ|ฮะ|ลูก|ยะ|อะ)|ตกลงเรื่อง|ถามเรื่อง|จะว่ายังไง/
const REASONS: readonly Reason[] = [
  { kind: 'gut' }, { kind: 'hid_role' }, { kind: 'no_reason', day: 1, against: 3 }, { kind: 'voted_for', day: 1, against: 3 }, { kind: 'accused_me', day: 1 }, { kind: 'followed', day: 1, against: 3 },
  { kind: 'mismatch', day: 1, said: 3, voted: 4 }, { kind: 'nervous', day: 1 }, { kind: 'dodged', day: 1 }, { kind: 'vouched', day: 1, for: 3 }, { kind: 'switched', day: 1, from: 3, to: 4 }, { kind: 'hounded', day: 1, against: 3 },
  { kind: 'changed_story', was: 'villager', now: 'seer' }, { kind: 'same_role', role: 'seer', with: 3 }, { kind: 'shielded', day: 1, for: 3 }, { kind: 'friend_doubts', day: 1, by: 3 }, { kind: 'retracted', role: 'jester' }, { kind: 'friend' },
]

describe('pressing on after an answer', () => {
  it.each(REASONS)('takes the answer about $kind for an answer, and says what is wrong with it', (reason) => {
    for (const [, answer, press] of many([[8, { type: 'accuse', target: 0, reason }], [0, { type: 'deny', accuser: 8 }], [8, { type: 'press', target: 0, reason }]])) {
      expect(press, `${answer} → ${press}`).not.toMatch(DODGED)
    }
  })

  it('says so when the answer went round the question, or was meant for someone else', () => {
    const [mine, theirs]: Reason[] = [{ kind: 'hid_role' }, { kind: 'no_reason', day: 1, against: 3 }]
    const asked = many([[8, { type: 'accuse', target: 0, reason: mine! }], [5, { type: 'accuse', target: 0, reason: theirs! }], [0, { type: 'deny', accuser: 5, also: [8] }], [8, { type: 'press', target: 0, reason: mine! }]])
    for (const [, , answer, press] of asked) expect(press, `${answer} → ${press}`).toMatch(DODGED)
  })
})

describe('pressing on over something else', () => {
  const accused = /ไม่ตรงคำถาม|เลี่ยง|ไม่ตอบ|เปลี่ยนเรื่อง/

  it('does not blame an open question’s vague answer on someone nobody had doubted', () => {
    const open: Reason = { kind: 'gut' }
    for (const [asked, answer, press] of many([[8, { type: 'question', target: 0, reason: open }], [0, { type: 'deny', accuser: 8 }], [8, { type: 'press', target: 0, reason: open }]])) {
      expect(press, `${asked} → ${answer} → ${press}`).not.toMatch(accused)
      expect(press, `${asked} → ${answer} → ${press}`).not.toMatch(/ท่าที|พิรุธ|ตกลงเรื่อง|หลักฐาน|เซนส์/)
    }
  })

  it('blames nobody for not answering a point that was raised after they spoke', () => {
    const later: Reason = { kind: 'followed', day: 1, against: 3 }
    const openings: SpeechIntent[] = [{ type: 'dispute', target: 0, role: 'seer' }, { type: 'side', with: 5, against: 0 }, { type: 'accuse', target: 0, reason: { kind: 'hid_role' } }]
    for (const opening of openings) {
      for (const lines of many([[8, opening], [0, { type: 'deny', accuser: 8 }], [8, { type: 'vote', target: 0, reason: later, from: null }], [8, { type: 'press', target: 0, reason: later }]])) expect(lines[3], lines.join(' → ')).not.toMatch(accused)
    }
  })

  it('does not count a vague answer to an open question as having answered a later charge', () => {
    const open: Reason = { kind: 'gut' }
    for (const lines of many([[8, { type: 'question', target: 4, reason: open }], [4, { type: 'deny', accuser: 8 }], [8, { type: 'accuse', target: 4, reason: open }], [4, { type: 'deny', accuser: 8 }]])) expect(lines[3], lines.join(' → ')).not.toMatch(/ไปแล้ว|กี่รอบ|ถามวน|ถามซ้ำ/)
  })
})

describe('wit in the way people talk', () => {
  const reason: Reason = { kind: 'hid_role' }
  const fight: Parameters<typeof exchange>[1] = [[8, { type: 'accuse', target: 0, reason }], [0, { type: 'deny', accuser: 8 }], [8, { type: 'press', target: 0, reason }]]
  const slipping = (slip: 'we' | 'plan' | 'lost_track'): Parameters<typeof exchange>[1] => [
    [8, { type: 'accuse', target: 0, reason }],
    [0, { type: 'deny', accuser: 8, slip }],
    [5, { type: 'question', target: 0, reason: { kind: 'slipped', day: 2, what: slip } }],
    [0, { type: 'deny', accuser: 5 }],
  ]

  it('leaves the slow without an answer now and then, and that is held against them', () => {
    const lost = (wit: number) => many(fight, 2, wit).filter(([, answer]) => holds(answer!, say.FUMBLED))
    expect(lost(0.1).length).toBeGreaterThan(20)
    expect(lost(0.5)).toHaveLength(0)
    expect(lost(0.9)).toHaveLength(0)
    for (const [, answer, press] of lost(0.1)) expect(press, `${answer} → ${press}`).toMatch(DODGED)
  })

  it('has the sharp argue from what makes sense', () => {
    const vote: Parameters<typeof exchange>[1] = [[8, { type: 'vote', target: 0, reason, from: null }], [0, { type: 'deny', accuser: 8 }]]
    const reasoned = (wit: number) => many(vote, 2, wit).filter((lines) => holds(lines[1]!, say.REASONED)).length
    expect(reasoned(0.9)).toBeGreaterThan(5)
    expect(reasoned(0.5)).toBe(0)
  })

  it.each(['we', 'plan', 'lost_track'] as const)('says what slipped out, brings up that very thing, and answers for it (%s)', (slip) => {
    for (const [, said, asked, answer] of many(slipping(slip), 2, 0.2)) {
      expect(holds(said!, say.SLIPS[slip].said), said).toBe(true)
      expect(holds(asked!, [...say.SLIPS[slip].noticed, ...say.NOTICED.slipped]), `${said} → ${asked}`).toBe(true)
      expect(holds(answer!, [...say.ANSWER.slipped, ...say.FUMBLED]), `${asked} → ${answer}`).toBe(true)
    }
  })
})

describe('after an outburst', () => {
  const [BROKEN, BLAMED] = [9, 3]
  const OLD: Reason = { kind: 'vouched', day: 1, for: 8 }
  const lead = (blurt: 'wolf' | null, first: SpeechIntent = { type: 'accuse', target: BROKEN, reason: { kind: 'gut' } }): Parameters<typeof exchange>[1] => [[BLAMED, first], [BROKEN, { type: 'snap', target: BLAMED, blurt }]]
  const after = (turns: Parameters<typeof exchange>[1], next: SpeechIntent) => many([...turns, [BLAMED, next]]).map((lines) => [lines[1]!, lines[2]!] as const)

  it.each(['wolf', null] as const)('nobody answers as if they had been accused of something (%s)', (blurt) => {
    for (const reason of [OLD, { kind: blurt === 'wolf' ? 'blurted_wolf' : 'snapped', day: 2 } as Reason]) {
      for (const [cry, reply] of after(lead(blurt), { type: 'accuse', target: BROKEN, reason })) expect(holds(reply, say.RETORT), `${cry} → ${reply}`).toBe(false)
    }
  })

  it('nobody asks why it was aimed at them unless it was', () => {
    const AT_ME = /มาลงที่|ใส่(เรา|หนู)ทำไม/
    for (const [cry, reply] of after(lead('wolf'), { type: 'deny', accuser: BROKEN })) expect(reply, `${cry} → ${reply}`).not.toMatch(AT_ME)
    expect(after(lead(null), { type: 'deny', accuser: BROKEN }).some(([, reply]) => AT_ME.test(reply))).toBe(true)
  })

  it('only someone who did no more than ask says so', () => {
    const ASKED = /แค่ถามเอง/
    for (const [cry, reply] of after(lead(null), { type: 'deny', accuser: BROKEN })) expect(reply, `${cry} → ${reply}`).not.toMatch(ASKED)
    const asking = lead(null, { type: 'question', target: BROKEN, reason: { kind: 'hid_role' } })
    expect(after(asking, { type: 'deny', accuser: BROKEN }).some(([, reply]) => ASKED.test(reply))).toBe(true)
  })

  it('is not calmed down by someone who opens in anger', () => {
    const renderer = (i: number) => new TemplateRenderer(createRng(`hot${i}`, 'speech'))
    const heard: Heard[] = [{ speaker: 7, intent: { type: 'accuse', target: BROKEN, reason: OLD }, day: 2 }, { speaker: BROKEN, intent: { type: 'snap', target: 7, blurt: 'wolf' }, day: 2 }]
    const { hot } = voiceOf(7)
    for (let i = 0; i < 150; i++) {
      const line = renderer(i).render({ type: 'deny', accuser: BROKEN }, { speaker: 7, day: 2, heard, stress: 0.95, living: 9, wolves: 2, died: null, caught: [], names: NAMES, personality: createPersonalities('hot', 'normal')[7]! })
      for (const opener of hot.openers) expect(line.startsWith(opener), line).toBe(false)
    }
  })

  it('is met with calm, not with the word of a seer', () => {
    for (const [cry, reply] of after(lead('wolf'), { type: 'deny', accuser: BROKEN, clearedBy: 1 })) expect(holds(reply, say.WAS_CLEARED), `${cry} → ${reply}`).toBe(false)
  })
})

describe('two players on one role', () => {
  const [FIRST, LATER, WATCHER] = [4, 5, 8]
  const claims: Parameters<typeof exchange>[1] = [[FIRST, { type: 'introduce', role: 'seer' }], [LATER, { type: 'contest', target: FIRST, role: 'seer' }]]
  const against = (target: number): Reason => ({ kind: 'same_role', role: 'seer', with: target === FIRST ? LATER : FIRST })
  /** Says that someone took the role from another, or came after them. */
  const COPIED = /ซ้ำกับ|ตาม(ขุนเขา|ฟ้าใส|ผม|เรา)|เพิ่งมา|แล้ว.*จะเป็นได้|ขโมย|เอาบท|มาทีหลัง|ก็เป็นด้วย|ปล่อยให้.*พูดก่อน/
  const lastOf = (...turns: Parameters<typeof exchange>[1]) => many([...claims, ...turns], 1).map((lines) => lines.at(-1)!)
  const charges = (target: number): (readonly [string, Parameters<typeof exchange>[1]])[] => [
    ['accuse', [[WATCHER, { type: 'accuse', target, reason: against(target) }]]],
    ['question', [[WATCHER, { type: 'question', target, reason: against(target) }]]],
    ['ask again', [[2, { type: 'accuse', target, reason: against(target) }], [WATCHER, { type: 'question', target, reason: against(target) }]]],
    ['agree', [[2, { type: 'accuse', target, reason: against(target) }], [WATCHER, { type: 'accuse', target, reason: against(target) }]]],
    ['vote', [[WATCHER, { type: 'vote', target, reason: against(target), from: null }]]],
    ['press', [[WATCHER, { type: 'accuse', target, reason: against(target) }], [target, { type: 'deny', accuser: WATCHER }], [WATCHER, { type: 'press', target, reason: against(target) }]]],
  ]

  it.each(charges(FIRST))('%s: never tells the one who claimed it first that they copied the other', (_, turns) => {
    for (const line of lastOf(...turns)) expect(line).not.toMatch(COPIED)
  })

  it('does tell the one who came later', () => {
    for (const [kind, turns] of charges(LATER)) if (kind !== 'press') expect(lastOf(...turns).some((line) => COPIED.test(line)), kind).toBe(true)
  })

  it('has the later one own up to being later, and the first one point at it', () => {
    const later = [...lastOf(), ...lastOf([FIRST, { type: 'contest', target: LATER, role: 'seer' }], [LATER, { type: 'contest', target: FIRST, role: 'seer' }])]
    for (const line of later) expect(line).not.toMatch(COPIED)
    expect(later.some((line) => /ก่อน/.test(line))).toBe(true)
    const first = lastOf([FIRST, { type: 'contest', target: LATER, role: 'seer' }])
    expect(first.some((line) => COPIED.test(line))).toBe(true)
  })

  it('answers according to who was first', () => {
    const replies = (id: number) => lastOf([WATCHER, { type: 'accuse', target: id, reason: against(id) }], [id, { type: 'deny', accuser: WATCHER }])
    const [first, later] = [replies(FIRST), replies(LATER)]
    expect(first.some((line) => /บอกก่อนแท้ๆ/.test(line))).toBe(true)
    for (const line of first) expect(line).not.toMatch(/บอกทีหลัง|บอกก่อนก็จริง/)
    expect(later.some((line) => /บอกทีหลัง|บอกก่อนก็จริง/.test(line))).toBe(true)
    for (const line of later) expect(line).not.toMatch(/บอกก่อนแท้ๆ|มาอ้างตาม|ยกบทให้/)
  })
})

describe('giving in', () => {
  const praise = /มีเหตุผล|สมเหตุสมผล|ฟังขึ้น|พูดดี|ที่อธิบาย|เคลียร์แล้ว|เข้าใจ|สอบผ่าน/

  it('praises an explanation only when there was one', () => {
    const accuse = (from: number): readonly [number, SpeechIntent] => [from, { type: 'accuse', target: 0, reason: { kind: 'hid_role' } }]
    let vague = 0
    for (let speaker = 1; speaker < NAMES.length; speaker++) {
      const other = speaker === 5 ? 6 : 5
      for (const [, , answer, accept] of many([accuse(speaker), accuse(other), [0, { type: 'deny', accuser: speaker, also: [other] }], [speaker, { type: 'accept', target: 0 }]])) {
        if (!holds(answer!, say.ANSWER_ALL)) continue
        vague++
        expect(accept, `${answer} → ${accept}`).not.toMatch(praise)
      }
    }
    expect(vague).toBeGreaterThan(100)
  })

  it('does not take back a charge that was never made: an open question gets a light reply', () => {
    for (const [, answer, accept] of many([[8, { type: 'question', target: 0, reason: { kind: 'gut' } }], [0, { type: 'deny', accuser: 8 }], [8, { type: 'accept', target: 0 }]])) {
      expect(accept, `${answer} → ${accept}`).not.toMatch(/ผิดไป|มีเหตุผล|ฟังขึ้น|สอบผ่าน|เชื่อ|ปล่อย|รอด/)
    }
  })
})

describe('answers that fit the question', () => {
  it('does not refuse to point at anyone when asked whom to trust', () => {
    let seen = 0
    for (const [asked, answer] of many([[8, { type: 'question', target: 0, reason: { kind: 'gut' } }], [0, { type: 'deny', accuser: 8 }]])) {
      if (!/ไว้ใจใคร/.test(asked!)) continue
      seen++
      expect(answer, `${asked} → ${answer}`).toMatch(/ไว้ใจ|เชื่อ/)
    }
    expect(seen).toBeGreaterThan(5)
  })

  it('says it was answered before only about something that was', () => {
    const [first, second]: Reason[] = [{ kind: 'hid_role' }, { kind: 'no_reason', day: 1, against: 3 }]
    const again = /ไปแล้ว|กี่รอบ|ถามวน|ถามซ้ำ|สิบรอบ|พูดซ้ำ|เหมือนเดิม|กี่ยก|ถามอยู่ได้/
    for (let speaker = 0; speaker < 8; speaker++) {
      for (const lines of many([[8, { type: 'accuse', target: speaker, reason: first! }], [speaker, { type: 'deny', accuser: 8 }], [8, { type: 'accuse', target: speaker, reason: second! }], [speaker, { type: 'deny', accuser: 8 }]])) {
        expect(lines[3], lines.join(' → ')).not.toMatch(again)
      }
    }
  })

  it('does not hit back at someone who only asked', () => {
    for (const [asked, reply] of many([[8, { type: 'question', target: 0, reason: { kind: 'gut' } }], [0, { type: 'accuse', target: 8, reason: { kind: 'hid_role' } }]])) {
      expect(reply, `${asked} → ${reply}`).not.toMatch(/ก่อนจะว่า|มาว่า|โยนให้|กล้าว่า/)
    }
  })
})

it('asks a friend only what a friend can answer: whether they are lying', () => {
  for (const [asked, answer] of many([[8, { type: 'question', target: 0, reason: { kind: 'friend' } }], [0, { type: 'deny', accuser: 8 }]], 0)) expect(asked, `${asked} → ${answer}`).toMatch(/หมาป่า|โกหก|หลอก|ตรงๆ/)
})

it('does not claim a role again in the very words that doubt someone else, once it was given up', () => {
  const heard: readonly (readonly [number, SpeechIntent])[] = [
    [0, { type: 'claim_result', night: 1, target: 3, isWolf: false }], [0, { type: 'claim_role', role: 'villager' }], [5, { type: 'claim_result', night: 1, target: 4, isWolf: false }], [0, { type: 'dispute', target: 5, role: 'seer' }],
  ]
  for (const lines of many(heard)) expect(lines[3]).not.toMatch(/คือผม|ผมเป็น|ผมต่างหาก/)
})

it.each([1, 2])('calls for a hearing once when it calms someone down and answers %i more', (more) => {
  const others = [7, 6].slice(0, more)
  const heard: readonly (readonly [number, SpeechIntent])[] = [
    ...others.map((id) => [id, { type: 'accuse', target: 0, reason: { kind: 'gut' } }] as const), [8, { type: 'snap', target: 0, blurt: null }], [0, { type: 'deny', accuser: 8, also: others }],
  ]
  for (const lines of many(heard)) expect(lines.at(-1)).not.toMatch(/ฟังก่อน .*ก่อน|ขอตอบทุกคนเลย/)
})

describe('within one line', () => {
  const games = Array.from({ length: 150 }, (_, i) => playGame(`flow${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!))
  const texts = games.flatMap((g) => g.lines.map((l) => l.text))

  it('never says the same thing twice', () => {
    for (const text of texts) {
      expect(text).not.toMatch(/ตอบทุกคนเลย.*(ตอบทีเดียว|ฟัง.*ก่อนได้ไหม|ทีละคน|ตอบไม่ทัน)|ฟังก่อน.*(ฟัง.*ก่อนได้ไหม|ใจเย็นก่อน)|กันแน่.*กันแน่|ได้ไง ?ว่าไง|ทำไม.*เพราะอะไร|ฟังไม่ขึ้น.*ฟังไม่ขึ้น/)
    }
  })

  it('never opens by objecting and then goes along', () => {
    for (const text of texts) expect(text).not.toMatch(/^(ขอแย้ง|ไม่จริ๊ง|เหลวไหล|ตลกละ|พูดมาได้|ขำเลย).*(ไม่ว่าแล้ว|ยอมรับ|ขอโทษ|เสียใจ|ตกลงเรื่อง|ถามเรื่อง|แล้วเรื่อง|พลาดเอง)/)
  })

  it('does not present old news as a discovery', () => {
    for (const text of texts) expect(text).not.toMatch(/^(จับได้แล้ว|แอบเห็นนะ|หนูเห็นนะ|ป้าเห็นหมดแหละ|อุ๊ยตาย|ตายแล้ว) .*(ยังติดใจ|ยังไม่เคลียร์|ยังไม่รอด|ยังไม่พ้นตัว|จะเงียบ)/)
  })

  it('ends its sentences the way people do', () => {
    for (const text of texts) expect(text).not.toMatch(/สักหน่อยแล้ว|ไหง.*(นะคะ|นะครับ|จ้ะ|จ้า|น้า)$/)
  })
})

describe('across a whole game', () => {
  const games = Array.from({ length: 150 }, (_, i) => playGame(`flow${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!))
  const speeches = (g: (typeof games)[number]) => g.state.events.filter((e): e is Speech => e.type === 'speech')
  const vague = (text: string, id: number) => holds(text, [...say.ANSWER_ALL, ...say.ALREADY_SAID, ...say.NOT_ME, ...say.VOTED, ...say.FUMBLED, ...say.REASONED, ...Object.values(say.SLIPS).flatMap((slip) => slip.said), ...voiceOf(id).own.notMe, ...voiceOf(id).own.alreadySaid, ...voiceOf(id).hot.cornered])

  it('says someone has kept quiet about a matter only if they have', () => {
    let seen = 0
    for (const g of games) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const { text } = g.lines[i]!
        if (!('reason' in s.intent) || !/ยังไม่ได้ตอบ|จะเงียบ|ตอบหรือยัง|ต้องตอบ/.test(text)) return
        seen++
        const { target, reason } = s.intent
        const key = JSON.stringify(reason)
        const raised = all.slice(0, i).findIndex((x) => x.day === s.day && 'reason' in x.intent && x.intent.target === target && JSON.stringify(x.intent.reason) === key)
        if (raised < 0) return
        const answered = all.slice(raised, i).some((x, k) => {
          if (x.speaker !== target || x.intent.type !== 'deny' || x.intent.accuser === null || vague(g.lines[raised + k]!.text, target)) return false
          const asked = all.slice(0, raised + k).findLast((y) => y.speaker === (x.intent as { accuser: number }).accuser && attackedBy(y.intent) === target)
          return asked !== undefined && 'reason' in asked.intent && !(asked.intent.type === 'question' && asked.intent.reason.kind === 'gut') && JSON.stringify(asked.intent.reason) === key
        })
        expect(answered, text).toBe(false)
      })
    }
    expect(seen).toBeGreaterThan(30)
  })

  it('sticks to a choice only if there was one', () => {
    for (const g of games) {
      const all = speeches(g)
      all.forEach((s, i) => {
        if (s.intent.type !== 'vote' || !/ไม่เปลี่ยนใจ|เหมือนเดิม|บอกไว้แล้ว/.test(g.lines[i]!.text)) return
        const { target } = s.intent
        const own = all.slice(0, i).filter((x) => x.day === s.day && x.speaker === s.speaker)
        expect(own.some(({ intent: t }) => ((t.type === 'accuse' || t.type === 'press' || (t.type === 'claim_result' && t.isWolf)) && t.target === target) || (t.type === 'side' && t.against === target)), g.lines[i]!.text).toBe(true)
      })
    }
  })

  it('credits someone with a point only if they made that very point', () => {
    for (const g of games) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const by = new RegExp(`อย่างที่(?:พี่|ป้า)?(${NAMES.join('|')})(?:บอก|พูด)`).exec(g.lines[i]!.text)?.[1]
        if (by === undefined || !('reason' in s.intent)) return
        const { target, reason } = s.intent
        const made = all.slice(0, i).some((x) => x.day === s.day && NAMES[x.speaker] === by && (('reason' in x.intent && x.intent.target === target && JSON.stringify(x.intent.reason) === JSON.stringify(reason)) || (x.intent.type === 'claim_result' && x.intent.target === target)))
        expect(made, g.lines[i]!.text).toBe(true)
      })
    }
  })
})
