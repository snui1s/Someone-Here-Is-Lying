import { describe, expect, it } from 'vitest'
import { attackedBy, strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { isNews, linkOf } from '../brain/thread.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PlayerId, PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { EVENINGS } from './moods.ts'
import * as say from './phrases.ts'
import { reactionsOf } from './reactions.ts'
import { TemplateRenderer, type Heard } from './renderer.ts'
import { callsThem, voiceOf } from './voices.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
/** What a phrase looks like once it is spoken, whoever is named in it. */
const spoken = (phrase: string): string => phrase.replace(/[?.]$/, '').replace(/[()[\]\\^$*+|]/g, '\\$&').replace(/\{\w+\}/g, '.*?').replace(/ /g, ' ?')
/** Whether a line contains one of these phrases. */
const holds = (text: string, phrases: readonly string[]): boolean => phrases.some((phrase) => new RegExp(spoken(phrase)).test(text))
/** Whether a line starts with one of them, and goes on. */
const opensWith = (text: string, phrases: readonly string[]): boolean => phrases.some((phrase) => new RegExp(`^${spoken(phrase).replaceAll('.*?', '[ก-๙]*?')} `).test(text))
const allOf = (banks: Readonly<Record<string, say.Phrases>>): string[] => Object.values(banks).flat()
/** Everything that leads from one subject to another. */
const BRIDGES = [say.PASS_OVER, say.LATE_ANSWER, say.LATE_RETORT, say.BACK, say.NEW, say.LEAD_IN].flatMap(allOf)

/** What an open question is after, whether it was put in the usual words or in those of a plain evening. */
const kindOf = (text: string) => (['suspect', 'trust', 'odd', 'mind'] as const).find((kind) => holds(text, [...say.ASK_ANYTHING[kind], ...EVENINGS.earnest.ask[kind]]))

/** Renders a short exchange with one renderer, so that every line knows the ones before it. */
function exchange(seed: number, turns: readonly (readonly [number, SpeechIntent])[], day = 2, wit = 0.5): string[] {
  const renderer = new TemplateRenderer(createRng(`x${seed}`, 'speech'))
  // Neither slow nor sharp, unless that is what a test is about.
  const people = createPersonalities(`x${seed}`, 'normal').map((p) => ({ ...p, wit }))
  const heard: Heard[] = []
  return turns.map(([speaker, intent]) => {
    const text = renderer.render(intent, { speaker, day, heard: [...heard], stress: 0, living: 9, wolves: 2, died: null, gone: [], caught: [], names: NAMES, personality: people[speaker]! })
    // Nobody takes up a word thrown in, so the talk goes on from the line before it.
    if (intent.type !== 'react') heard.push({ speaker, intent, day })
    return text
  })
}
const many = (turns: Parameters<typeof exchange>[1], day = 2, wit = 0.5) => Array.from({ length: 150 }, (_, i) => exchange(i, turns, day, wit))

const DODGED = /ไม่ตรงคำถาม|เลี่ยง|ไม่ตอบ|ยังไม่ได้ตอบ|เปลี่ยนเรื่อง|ล่ะ( |$|คะ|จ๊ะ|ครับ|วะ|ฮะ|ลูก|ยะ|อะ)|ตกลงเรื่อง|ถามเรื่อง|จะว่ายังไง/
/** Someone who asks again shows that they are still waiting. */
const waits = (press: string): boolean => DODGED.test(press) || holds(press, [...say.PRESS_DODGED, ...say.EXPLAIN.open, ...say.ASK_ONCE_MORE])
const REASONS: readonly Reason[] = [
  { kind: 'gut' }, { kind: 'hid_role' }, { kind: 'no_reason', day: 1, against: 3 }, { kind: 'voted_for', day: 1, against: 3 }, { kind: 'accused_me', day: 1 }, { kind: 'followed', day: 1, against: 3 },
  { kind: 'mismatch', day: 1, said: 3, voted: 4 }, { kind: 'nervous', day: 1 }, { kind: 'dodged', day: 1 }, { kind: 'vouched', day: 1, for: 3 }, { kind: 'switched', day: 1, from: 3, to: 4 }, { kind: 'hounded', day: 1, against: 3 },
  { kind: 'changed_story', was: 'villager', now: 'seer' }, { kind: 'same_role', role: 'seer', with: 3 }, { kind: 'shielded', day: 1, for: 3 }, { kind: 'friend_doubts', day: 1, by: 3 }, { kind: 'retracted', role: 'jester' }, { kind: 'friend' },
]

describe('pressing on after an answer', () => {
  it.each(REASONS)('takes the answer about $kind for an answer, and says what is wrong with it', (reason) => {
    for (const [, answer, press] of many([[8, { type: 'accuse', target: 0, reason }], [0, { type: 'deny', accuser: 8 }], [8, { type: 'press', target: 0, reason }]])) {
      // A retort is none, and is held against them.
      if (reason.kind !== 'gut' && holds(answer!, EVENINGS.earnest.quarrel.reply)) {
        expect(waits(press!), `${answer} → ${press}`).toBe(true)
        continue
      }
      expect(press, `${answer} → ${press}`).not.toMatch(DODGED)
    }
  })

  it('says so when the answer went round the question, or was meant for someone else', () => {
    const [mine, theirs]: Reason[] = [{ kind: 'hid_role' }, { kind: 'no_reason', day: 1, against: 3 }]
    const asked = many([[8, { type: 'accuse', target: 0, reason: mine! }], [5, { type: 'accuse', target: 0, reason: theirs! }], [0, { type: 'deny', accuser: 5, also: [8] }], [8, { type: 'press', target: 0, reason: mine! }]])
    for (const [, , answer, press] of asked) expect(waits(press!), `${answer} → ${press}`).toBe(true)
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
  const reason: Reason = { kind: 'nervous', day: 1 }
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
    for (const [, answer, press] of lost(0.1)) expect(waits(press!), `${answer} → ${press}`).toBe(true)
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
      expect(holds(answer!, [...say.ANSWER.slipped, ...say.ANSWER_BRIEF.slipped!, ...say.FUMBLED]), `${asked} → ${answer}`).toBe(true)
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
      const line = renderer(i).render({ type: 'deny', accuser: BROKEN }, { speaker: 7, day: 2, heard, stress: 0.95, living: 9, wolves: 2, died: null, gone: [], caught: [], names: NAMES, personality: createPersonalities('hot', 'normal')[7]! })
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
  const COPIED = /ซ้ำกับ|ตาม(กวิน|ฟ้าใส|ผม|เรา)|เพิ่งมา|แล้ว.*จะเป็นได้|ขโมย|เอาบท|มาทีหลัง|ก็เป็นด้วย|ปล่อยให้.*พูดก่อน/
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

describe('leaving one subject for another', () => {
  const [HID, ODD]: Reason[] = [{ kind: 'hid_role' }, { kind: 'nervous', day: 1 }]
  const accuse = (target: number, reason = HID!): SpeechIntent => ({ type: 'accuse', target, reason })
  const ask = (target: number, reason = HID!): SpeechIntent => ({ type: 'question', target, reason })
  const starts = (turns: Parameters<typeof exchange>[1]) => many(turns).map((lines) => lines.at(-1)!)
  const share = (lines: readonly string[], phrases: readonly string[]) => lines.filter((line) => opensWith(line, phrases)).length / lines.length

  const { any, asked, said, pressed, charge } = say.LATE_ANSWER
  it.each<[string, Parameters<typeof exchange>[1], readonly string[]]>([
    ['a role is passed over', [[6, { type: 'claim_role', role: 'bodyguard' }], [8, accuse(1)]], say.PASS_OVER.role],
    ['someone owned up to a lie', [[6, { type: 'claim_role', role: 'villager' }], [8, accuse(1)]], say.PASS_OVER.backed_down],
    ['an inspection is passed over', [[6, { type: 'claim_result', night: 2, target: 3, isWolf: false }], [8, accuse(1)]], say.PASS_OVER.result],
    ['a night without a death is passed over', [[6, { type: 'claim_guard', night: 1, target: 3 }], [8, accuse(1)]], say.PASS_OVER.save],
    ['an outburst is passed over', [[6, { type: 'snap', target: 3, blurt: null }], [8, ask(1)]], say.PASS_OVER.outburst],
    ['a threat is passed over', [[6, { type: 'threaten', target: 3 }], [8, ask(1)]], say.PASS_OVER.threat],
    ['a slip is passed over', [[6, { type: 'deny', accuser: 3, slip: 'plan' }], [8, ask(1)]], say.PASS_OVER.slip],
    ['a question is answered late', [[8, ask(0)], [5, accuse(3)], [0, { type: 'deny', accuser: 8 }]], [...any, ...asked]],
    ['a charge is answered late', [[8, accuse(0)], [5, accuse(3)], [0, { type: 'deny', accuser: 8 }]], [...any, ...said, ...charge]],
    ['someone who pressed is answered late', [[8, accuse(0)], [0, { type: 'deny', accuser: 8 }], [8, { type: 'press', target: 0, reason: HID! }], [5, accuse(3)], [0, { type: 'deny', accuser: 8 }]], [...any, ...pressed, ...charge]],
    ['two people are answered late', [[8, accuse(0)], [6, accuse(0)], [5, accuse(3)], [0, { type: 'deny', accuser: 6, also: [8] }]], say.LATE_ANSWER.two],
    ['an attacker is hit back late', [[8, accuse(0)], [5, accuse(3)], [0, accuse(8)]], allOf(say.LATE_RETORT)],
    ['an inspection comes out of nowhere', [[5, accuse(3)], [8, { type: 'claim_result', night: 2, target: 1, isWolf: true }]], say.LEAD_IN.claim],
  ])('says so when %s', (_, turns, expected) => {
    const lines = starts(turns)
    expect(share(lines, expected), lines.slice(0, 5).join(' / ')).toBeGreaterThan(0.6)
    expect(share(lines, expected)).toBeLessThan(1)
    for (const line of lines) if (opensWith(line, BRIDGES)) expect(opensWith(line, expected), line).toBe(true)
  })

  it.each<[string, Parameters<typeof exchange>[1], readonly string[]]>([
    ['the same point comes back', [[8, accuse(1)], [5, accuse(3)], [6, accuse(1)]], [...say.BACK.matter, ...say.BACK.on, ...say.BACK.nagging, ...say.BACK.about]],
    ['the same person comes back over something else', [[8, accuse(1, ODD)], [5, accuse(3)], [6, accuse(1)]], [...say.BACK.about, ...say.NEW.any]],
    ['someone goes on about the same person', [[8, accuse(1, ODD)], [5, accuse(3)], [8, accuse(1)]], [...say.BACK.person, ...say.BACK.about, ...say.NEW.any]],
    ['a role claimed a while ago is doubted', [[1, { type: 'claim_role', role: 'bodyguard' }], [5, accuse(3)], [8, { type: 'dispute', target: 1, role: 'bodyguard' }]], [...say.LEAD_IN.role, ...say.BACK.matter, ...say.BACK.on, ...say.BACK.nagging]],
    ['someone new comes up', [[5, accuse(3)], [8, accuse(1)]], [...say.NEW.any, ...say.NEW.leaving, ...say.NEW.named, ...say.NEW.another, ...say.NEW.behind]],
    ['someone new is asked something', [[5, accuse(3)], [8, ask(1)]], [...say.NEW.any, ...say.NEW.leaving, ...say.NEW.named, ...say.NEW.toThem]],
  ])('begins with a name, or else says so, when %s', (_, turns, expected) => {
    const lines = starts(turns)
    expect(lines.filter((line) => NAMES.some((name) => line.slice(0, 18).includes(name)) || opensWith(line, expected)).length / lines.length, lines.slice(0, 5).join(' / ')).toBeGreaterThan(0.6)
    for (const line of lines) if (opensWith(line, BRIDGES)) expect(opensWith(line, expected), line).toBe(true)
  })

  it.each<[string, Parameters<typeof exchange>[1]]>([
    ['the accused answers at once', [[5, accuse(3)], [8, accuse(0)], [0, { type: 'deny', accuser: 8 }]]],
    ['another joins in against the same one', [[5, accuse(3)], [8, accuse(3)]]],
    ['the same one is pressed by another', [[5, accuse(3)], [8, ask(3)]]],
    ['the news itself is taken up', [[6, { type: 'claim_role', role: 'bodyguard' }], [8, { type: 'dispute', target: 6, role: 'bodyguard' }]]],
    ['nothing was said yet that day', [[8, accuse(1)]]],
    ['names have only just gone round', [[5, { type: 'introduce', role: null }], [8, accuse(1)]]],
    ['a vote was declared', [[5, { type: 'vote', target: 3, reason: HID!, from: null }], [8, accuse(1)]]],
    ['a vote follows', [[5, accuse(3)], [8, { type: 'vote', target: 1, reason: HID!, from: null }]]],
  ])('needs no such words when %s', (_, turns) => {
    for (const line of starts(turns)) expect(opensWith(line, BRIDGES), line).toBe(false)
  })

  it('tells a question from a charge when it goes back to either', () => {
    const ASKED = /^[^ ]*( ?[^ ]*)? ?ถาม/
    for (const line of starts([[8, accuse(0)], [5, accuse(3)], [0, { type: 'deny', accuser: 8 }]])) expect(line).not.toMatch(ASKED)
    for (const line of starts([[8, ask(0)], [5, accuse(3)], [0, { type: 'deny', accuser: 8 }]])) expect(line).not.toMatch(/ตะวัน(ว่า|พูด)/)
  })

  it('says something about the last line rather than nothing in particular', () => {
    const cases: [SpeechIntent, readonly string[]][] = [
      [accuse(3), say.REMARK_ON.charge], [ask(3), say.REMARK_ON.question], [{ type: 'deny', accuser: 3 }, say.REMARK_ON.answer], [{ type: 'defend', target: 3, reason: { kind: 'gut' } }, say.REMARK_ON.support],
      [{ type: 'side', with: 3, against: 1 }, say.REMARK_ON.side], [{ type: 'mourn', target: 2, how: 'killed' }, say.REMARK_ON.grief], [{ type: 'remark' }, [...say.REMARK_ON.musing, ...say.REMARK_ON.inviting]], [{ type: 'remark', note: 'cub_gone' }, say.REMARK_ON.counting], [{ type: 'credit', target: 3, wolf: 2 }, say.REMARK_ON.credit],
      [{ type: 'claim_role', role: 'bodyguard' }, say.REMARK_ON.role], [{ type: 'claim_result', night: 2, target: 3, isWolf: true }, say.REMARK_ON.result], [{ type: 'warn', target: 3 }, say.REMARK_ON.warning],
    ]
    for (const [intent, comments] of cases) {
      const lines = Array.from({ length: 1000 }, (_, i) => exchange(i, [[6, intent], [8, { type: 'remark' }]], 2, 0.5).at(-1)!)
      expect(lines.filter((line) => holds(line, [...comments, ...EVENINGS.earnest.comment])).length / lines.length, `${intent.type}: ${lines[0]}`).toBeGreaterThan(0.6)
      for (const line of lines) expect(opensWith(line, BRIDGES), line).toBe(false)
    }
  })

  it('never brushes aside someone who mourns a friend', () => {
    for (const line of starts([[6, { type: 'mourn', target: 2, how: 'killed' }], [8, { type: 'remark' }]])) expect(holds(line, say.REMARK_ON.grief), line).toBe(true)
  })

  it('offers someone else the floor when the last line asked who wants to begin, and only then', () => {
    let invited = 0
    for (const [first, next] of many([[6, { type: 'remark' }], [8, { type: 'remark' }]])) {
      const asked = holds(first!, say.REMARK_EARLY)
      if (asked) invited++
      expect(holds(next!, asked ? say.REMARK_ON.musing : say.REMARK_ON.inviting), `${first} → ${next}`).toBe(false)
    }
    expect(invited).toBeGreaterThan(20)
  })

  it('never has one person change the subject in so many words twice running', () => {
    const turns: Parameters<typeof exchange>[1] = [[5, accuse(3)], [8, accuse(1)], [5, accuse(3)], [8, accuse(2)]]
    for (const [, first, , second] of many(turns)) expect(opensWith(first!, BRIDGES) && opensWith(second!, BRIDGES), `${first} / ${second}`).toBe(false)
  })

  it.each(['news', 'died', 'tease'] as const)('starts a word thrown in with nothing at all (%s)', (what) => {
    for (const before of [accuse(3), { type: 'claim_role', role: 'bodyguard' }] as const) {
      for (const [, text] of many([[5, before], [8, { type: 'react', what, to: what === 'died' ? null : 5 }]])) {
        const { died, tease, gasp, news } = reactionsOf(8)
        const own = { died, tease, news: [...gasp, ...allOf(news)] }[what]
        expect([...own, ...EVENINGS.earnest.react[what]].some((phrase) => new RegExp(`^${spoken(phrase)}`).test(text!)), text).toBe(true)
      }
    }
  })

  it('goes on from the line before a word thrown in, whoever threw it', () => {
    for (const lines of many([[6, { type: 'claim_role', role: 'bodyguard' }], [2, { type: 'react', what: 'news', to: 6 }], [8, accuse(1)]])) {
      if (opensWith(lines[2]!, BRIDGES)) expect(opensWith(lines[2]!, say.PASS_OVER.role), lines.join(' / ')).toBe(true)
    }
  })

  it('has the heated drop a subject roughly, if they say anything about it', () => {
    const { hot } = voiceOf(8)
    let rough = 0
    for (let i = 0; i < 150; i++) {
      const line = new TemplateRenderer(createRng(`hot${i}`, 'speech')).render(accuse(1), { speaker: 8, day: 2, heard: [{ speaker: 5, intent: accuse(3), day: 2 }], stress: 1, living: 9, wolves: 2, died: null, gone: [], caught: [], names: NAMES, personality: createPersonalities('hot', 'normal')[8]! })
      expect(opensWith(line, [...allOf(say.BACK), ...allOf(say.NEW)]), line).toBe(false)
      if (!opensWith(line, say.LEAD_IN.heated)) continue
      rough++
      expect(holds(line, hot.openers), line).toBe(false)
    }
    expect(rough).toBeGreaterThan(30)
  })
})

describe('picking up the thread', () => {
  const [HID, ODD]: Reason[] = [{ kind: 'hid_role' }, { kind: 'nervous', day: 1 }]
  const [T, FIRST] = [3, 5]
  const share = (first: SpeechIntent, next: SpeechIntent, mood: 'agree' | 'against') => {
    const lines = NAMES.flatMap((_, id) => (id === T || id === FIRST ? [] : many([[FIRST, first], [id, next]]).map((line) => [id, line[1]!] as const)))
    return lines.filter(([id, line]) => opensWith(line, voiceOf(id).openers[mood])).length / lines.length
  }

  it('goes along with the line before now and then, in words of its own', () => {
    const agreed = share({ type: 'dispute', target: T, role: 'seer' }, { type: 'dispute', target: T, role: 'seer' }, 'agree')
    expect(agreed).toBeGreaterThan(0.2)
    expect(agreed).toBeLessThan(0.45)
  })

  it('objects to it now and then when it goes the other way', () => {
    const against = share({ type: 'defend', target: T, reason: { kind: 'gut' } }, { type: 'dispute', target: T, role: 'seer' }, 'against')
    expect(against).toBeGreaterThan(0.2)
    expect(against).toBeLessThan(0.45)
    expect(share({ type: 'defend', target: T, reason: { kind: 'gut' } }, { type: 'dispute', target: T, role: 'seer' }, 'agree')).toBe(0)
  })

  it('does neither when it turns to someone by name, who would seem to be meant', () => {
    for (const mood of ['agree', 'against'] as const) for (const first of [{ type: 'question', target: T, reason: HID! }, { type: 'defend', target: T, reason: { kind: 'gut' } }] as const) {
      expect(share(first, { type: 'question', target: T, reason: ODD! }, mood)).toBe(0)
    }
  })

  it('says neither where the line agrees or objects already, or where nobody took a stand', () => {
    const point: SpeechIntent = { type: 'accuse', target: T, reason: HID! }
    for (const mood of ['agree', 'against'] as const) {
      expect(share({ type: 'question', target: T, reason: { kind: 'gut' } }, point, mood)).toBe(0)
      expect(share(point, { type: 'defend', target: T, reason: { kind: 'gut' } }, mood)).toBe(0)
      expect(share({ type: 'defend', target: T, reason: { kind: 'gut' } }, point, mood)).toBe(0)
    }
  })

  it('gives every character words of their own for both', () => {
    for (const mood of ['agree', 'against'] as const) {
      for (const [id] of NAMES.entries()) expect(voiceOf(id).openers[mood].length, `${NAMES[id]} ${mood}`).toBeGreaterThanOrEqual(3)
      const all = NAMES.flatMap((_, id) => voiceOf(id).openers[mood])
      expect(new Set(all).size).toBeGreaterThan(all.length * 0.9)
    }
  })

  const open: SpeechIntent = { type: 'question', target: 0, reason: { kind: 'gut' } }

  it('puts the same open question to the next one in a few words', () => {
    const seen = new Set<string>()
    for (const [first, , next] of many([[8, open], [0, { type: 'deny', accuser: 8 }], [8, { ...open, target: 6 }]])) {
      const kind = kindOf(first!)!
      seen.add(kind)
      expect(holds(next!, say.ASK_NEXT[kind]), `${first} → ${next}`).toBe(true)
      expect(next).toContain(NAMES[6]!)
    }
    expect(seen.size).toBe(4)
  })

  it('asks in full when the first question is long past, or went to the same one', () => {
    const after = (turns: Parameters<typeof exchange>[1]) => many(turns).map((lines) => lines.at(-1)!)
    const far = after([[8, open], [0, { type: 'deny', accuser: 8 }], [5, { type: 'remark' }], [4, { type: 'remark' }], [8, { ...open, target: 6 }]])
    for (const line of [...far, ...after([[8, open], [5, open]])]) expect(holds(line, allOf(say.ASK_NEXT)), line).toBe(false)
  })

  it('answers the short form of a question for what it asked', () => {
    for (const [first, , next, answer] of many([[8, open], [0, { type: 'deny', accuser: 8 }], [8, { ...open, target: 6 }], [6, { type: 'deny', accuser: 8 }]])) {
      if (kindOf(first!) === 'trust') expect(answer, `${next} → ${answer}`).toMatch(/ไว้ใจ|เชื่อ/)
    }
  })
})

describe('naming a suspect in reply', () => {
  const [ASKER, ASKED, SUSPECT] = [8, 0, 5]
  const open: SpeechIntent = { type: 'question', target: ASKED, reason: { kind: 'gut' } }
  const names = (reason: Reason): SpeechIntent => ({ type: 'accuse', target: SUSPECT, reason, answers: ASKER })
  const HID: Reason = { kind: 'hid_role' }
  const FEELING = /เซนส์|รู้สึก|บอกไม่ถูก/g

  it.each<Reason>([HID, { kind: 'gut' }, { kind: 'accused_me', day: 1 }, { kind: 'seer_said', by: 4 }, { kind: 'crowd' }])('fits what was asked ($kind)', (reason) => {
    const seen = new Set<string>()
    for (const [question, answer] of many([[ASKER, open], [ASKED, names(reason)]])) {
      const kind = kindOf(question!)!
      seen.add(kind)
      expect(holds(answer!, say.NAMED[kind]), `${question} → ${answer}`).toBe(true)
      expect(answer).not.toContain(NAMES[ASKER]!)
      expect(answer!.split(NAMES[SUSPECT]!).length, answer).toBe(2)
    }
    expect(seen.size).toBe(4)
  })

  it('admits once to going by a feeling, and only then', () => {
    for (const [, answer] of many([[ASKER, open], [ASKED, names({ kind: 'gut' })]])) expect(answer!.match(FEELING)?.length, answer).toBe(1)
    for (const [, answer] of many([[ASKER, open], [ASKED, names(HID)]])) expect(answer).not.toMatch(FEELING)
  })

  it('speaks of the asker as "you" when the reason is about them', () => {
    for (const [, answer] of many([[ASKER, open], [ASKED, names({ kind: 'no_reason', day: 1, against: ASKER })]])) {
      expect(answer).not.toContain(NAMES[ASKER]!)
      expect(answer).toContain(voiceOf(ASKED).you)
    }
  })

  it('says whom it answers once someone else has spoken in between', () => {
    const late = many([[ASKER, open], [6, { type: 'accuse', target: 3, reason: HID }], [ASKED, names(HID)]]).map((lines) => lines[2]!)
    for (const line of late) expect(line).toContain(NAMES[ASKER]!)
    expect(late.filter((line) => opensWith(line, [...say.LATE_ANSWER.any, ...say.LATE_ANSWER.asked])).length / late.length).toBeGreaterThan(0.6)
  })

  it('refers to a point everyone has heard without telling it again', () => {
    const old: Reason = { kind: 'nervous', day: 1 }
    for (const lines of many([[4, { type: 'accuse', target: SUSPECT, reason: old }], [ASKER, open], [ASKED, names(old)]])) {
      expect(holds(lines[2]!, allOf(say.NAMED)), lines[2]).toBe(true)
      expect(holds(lines[2]!, say.NOTICED.nervous), lines[2]).toBe(false)
    }
  })

  it('is not pressed for the name it gave, nor told to come back with one', () => {
    for (const reason of [HID, { kind: 'gut' } as const]) {
      for (const [, answer, press] of many([[ASKER, open], [ASKED, names(reason)], [ASKER, { type: 'press', target: ASKED, reason: { kind: 'gut' } }]])) {
        expect(holds(press!, allOf(say.PRESS_ASKED)), `${answer} → ${press}`).toBe(false)
        expect(press, `${answer} → ${press}`).not.toMatch(/ไม่ตรงคำถาม|เลี่ยง|ไม่ตอบ|เปลี่ยนเรื่อง/)
      }
      for (const [, answer, accept] of many([[ASKER, open], [ASKED, names(reason)], [ASKER, { type: 'accept', target: ASKED }]])) {
        expect(accept, `${answer} → ${accept}`).not.toMatch(/คิดออกแล้ว|ยังไม่รู้|ค่อยถาม|ผิดไป|ปล่อย|รอด/)
      }
    }
  })

  it('can be agreed with, and answered by the one it names', () => {
    const joined = many([[ASKER, open], [ASKED, names(HID)], [4, { type: 'accuse', target: SUSPECT, reason: HID }]]).map((lines) => lines[2]!)
    expect(joined.some((line) => holds(line, [...say.AGREE, ...say.AS_THEY_SAID]) && line.includes(NAMES[ASKED]!))).toBe(true)
    for (const lines of many([[ASKER, open], [ASKED, names(HID)], [SUSPECT, { type: 'deny', accuser: ASKED }]])) expect(holds(lines[2]!, [...say.ANSWER.hid_role, ...say.ANSWER_BRIEF.hid_role!]), lines[2]).toBe(true)
  })

  it('is no answer to a charge made later', () => {
    for (const lines of many([[ASKER, open], [ASKED, names(HID)], [ASKER, { type: 'accuse', target: ASKED, reason: { kind: 'gut' } }], [ASKED, { type: 'deny', accuser: ASKER }]])) expect(lines[3], lines.join(' → ')).not.toMatch(/ไปแล้ว|กี่รอบ|ถามวน|ถามซ้ำ/)
  })
})

describe('an answer without an answer', () => {
  const vote = (reason: Reason): Parameters<typeof exchange>[1] => [[8, { type: 'accuse', target: 0, reason }], [0, { type: 'deny', accuser: 8 }], [8, { type: 'accuse', target: 0, reason }], [0, { type: 'deny', accuser: 8 }]]
  const VAGUE = [...say.ALREADY_SAID, ...voiceOf(0).own.alreadySaid]
  const taken = (line: string) => holds(line, allOf(say.TAKE_UP))

  it('first takes up what was said, about half the time', () => {
    const vague = many(vote({ kind: 'no_reason', day: 1, against: 3 })).map((lines) => lines[3]!).filter((line) => holds(line, VAGUE))
    expect(vague.length).toBeGreaterThan(50)
    const share = vague.filter(taken).length / vague.length
    expect(share).toBeGreaterThan(0.3)
    expect(share).toBeLessThan(0.7)
    for (const line of vague) if (taken(line)) expect(line).toContain(NAMES[3]!)
  })

  it('is never followed by a loss for words, which would answer nothing', () => {
    for (const [, answer] of many([[8, { type: 'accuse', target: 0, reason: { kind: 'nervous', day: 1 } }], [0, { type: 'deny', accuser: 8 }]], 2, 0.1)) {
      if (holds(answer!, say.FUMBLED)) expect(taken(answer!), answer).toBe(false)
    }
  })

  it('turns "me" around when it repeats what was said about the accuser', () => {
    for (const kind of ['accused_me', 'voted_me', 'betrayed_me'] as const) {
      const said = many(vote({ kind, day: 1 })).map((lines) => lines[3]!).filter(taken)
      expect(said.length).toBeGreaterThan(10)
      for (const line of said) expect(line.slice(0, line.search(/น่ะเหรอ|เนี่ยนะ|อีกแล้วเหรอ/)), line).not.toContain(voiceOf(0).me)
    }
  })

  it('does not make a topic of an open question', () => {
    for (const lines of many([[8, { type: 'question', target: 0, reason: { kind: 'gut' } }], [0, { type: 'deny', accuser: 8 }]], 2, 0.1)) expect(taken(lines[1]!), lines[1]).toBe(false)
  })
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
  /** The talk without the words thrown in, which nobody takes up. */
  const games = Array.from({ length: 150 }, (_, i) => {
    const { state, lines } = playGame(`flow${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!)
    const all = state.events.filter((e): e is Speech => e.type === 'speech')
    const kept = all.map(({ intent }) => intent.type !== 'react')
    return { said: all.filter((_, at) => kept[at]), lines: lines.filter((_, at) => kept[at]) }
  })
  const speeches = (g: (typeof games)[number]) => g.said
  const moody = Object.values(EVENINGS).flatMap(({ quarrel }) => quarrel.reply)
  const vague = (text: string, id: number) => moody.some((phrase) => new RegExp(`${spoken(phrase)}[ก-๙]{0,8}$`).test(text)) || holds(text, [...say.ANSWER_ALL, ...say.ALREADY_SAID, ...say.NOT_ME, ...say.VOTED, ...say.FUMBLED, ...say.REASONED, ...Object.values(say.SLIPS).flatMap((slip) => slip.said), ...voiceOf(id).own.notMe, ...voiceOf(id).own.alreadySaid, ...voiceOf(id).hot.cornered])

  it('says someone has kept quiet about a matter only if they have', () => {
    let seen = 0
    for (const g of games) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const { text } = g.lines[i]!
        if (!('reason' in s.intent) || !(/ยังไม่ได้ตอบ|จะเงียบ|ตอบหรือยัง|ต้องตอบ/.test(text) || holds(text, say.UNSETTLED.open))) return
        seen++
        const { target, reason } = s.intent
        const key = JSON.stringify(reason)
        const raised = all.slice(0, i).findIndex((x) => x.day === s.day && 'reason' in x.intent && x.intent.target === target && JSON.stringify(x.intent.reason) === key)
        if (raised < 0) return
        const answered = all.slice(raised, i).some((x, k) => {
          if (x.speaker !== target || x.intent.type !== 'deny' || x.intent.accuser === null || vague(g.lines[raised + k]!.text, target)) return false
          // Whoever has owned up to being the cub waves everything else away with that.
          if (reason.kind !== 'claimed_cub' && holds(g.lines[raised + k]!.text, [...say.ANSWER.claimed_cub, ...say.CUB_STANDS])) return false
          // "You accused me" is a matter between two people. An answer to someone else's leaves it open.
          if (/_me$/.test(reason.kind) && x.intent.accuser !== s.speaker && !x.intent.also?.includes(s.speaker)) return false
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
        if (s.intent.type !== 'vote' || !(/ไม่เปลี่ยนใจ|เหมือนเดิม|คนเดิม|บอกไว้แล้ว/.test(g.lines[i]!.text) || opensWith(`${g.lines[i]!.text} `, say.VOTE_SAME))) return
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

  /** Every line of a day together with the one before it, unless that was an introduction or a declared vote. */
  /** An answer to something older does not follow from what the same person has said since. */
  const linkBetween = (before: Speech, now: Speech) =>
    now.intent.type === 'deny' && now.intent.accuser === before.speaker && !strikes(before.intent, now.speaker) ? 'jump' : linkOf(before, now)
  const steps = games.flatMap((g) => {
    const all = speeches(g)
    const text = (i: number) => g.lines[i]!.text
    return all.flatMap((now, i) => {
      const before = all[i - 1]
      return before && before.day === now.day && !['introduce', 'vote'].includes(before.intent.type) && !['introduce', 'vote'].includes(now.intent.type) ? [{ all, i, before, now, last: text(i - 1), text: text(i), link: linkBetween(before, now) }] : []
    })
  })

  /** Someone who first names what they were asked about is not changing the subject. */
  const announces = (text: string) => opensWith(text, BRIDGES.filter((phrase) => !phrase.includes('{charge}'))) && !holds(text, allOf(say.TAKE_UP))

  it('leads into a new subject by naming it or by announcing it, and announces nothing else', () => {
    const jumps = steps.filter((s) => s.link === 'jump')
    const connected = jumps.filter((s) => opensWith(s.text, BRIDGES) || holds(s.text, allOf(say.ASK_NEXT)) || (s.now.intent.type === 'remark' && holds(s.text, [...allOf(say.REMARK_ON), ...say.REMARK_SNAP])))
    // Whoever hears a name first knows what the line is about.
    const named = jumps.filter((s) => !connected.includes(s) && NAMES.some((name) => s.text.slice(0, 18).includes(name)))
    expect((connected.length + named.length) / jumps.length).toBeGreaterThan(0.65)
    expect(jumps.filter((s) => opensWith(s.text, BRIDGES)).length / jumps.length).toBeLessThan(0.6)
    // What is left are lines that come out of nowhere.
    expect((jumps.length - connected.length - named.length) / steps.length).toBeLessThan(0.1)
    for (const s of steps) if (s.link !== 'jump') expect(announces(s.text), `${s.last} → ${s.text}`).toBe(false)
  })

  it('names a suspect when asked for one, to whoever asked, and never as if that had been an attack', () => {
    let seen = 0
    for (const g of games) {
      const all = speeches(g)
      all.forEach(({ intent, speaker, day }, i) => {
        if (intent.type !== 'accuse' || intent.answers === undefined) return
        seen++
        const [{ text }, asker] = [g.lines[i]!, intent.answers]
        const asked = all.slice(0, i).some((s) => s.day === day && s.speaker === asker && s.intent.type === 'question' && s.intent.target === speaker && (s.intent.reason.kind === 'gut' || s.intent.reason.kind === 'withheld' || s.intent.reason.kind === 'choose' || s.intent.reason.kind === 'sounding' || (s.intent.reason.kind === 'meant_you' && s.intent.reason.about === intent.target)))
        expect(asked, text).toBe(true)
        const T = callsThem(speaker, intent.target, NAMES[intent.target]!)
        expect(text, text).toContain(T)
        if (all[i - 1]!.speaker !== asker) expect(text, text).toContain(callsThem(speaker, asker, NAMES[asker]!))
        const { me, you } = voiceOf(speaker)
        for (const phrase of [...say.TURN_ON, ...say.RETORT]) expect(text, text).not.toContain(phrase.replace('{T}', T).replace('{me}', me).replace('{you}', you))
      })
    }
    expect(seen).toBeGreaterThan(50)
  })

  it('reacts to the news it passes over, and only to news', () => {
    let seen = 0
    for (const s of steps) {
      if (!opensWith(s.text, allOf(say.PASS_OVER))) continue
      seen++
      expect(isNews(s.before.intent), `${s.last} → ${s.text}`).toBe(true)
    }
    expect(seen).toBeGreaterThan(10)
  })

  it('never needs an opener after a bridge, nor a name said twice because of one', () => {
    for (const { text, now } of steps) {
      const bridge = BRIDGES.map((phrase) => new RegExp(`^${spoken(phrase).replaceAll('.*?', '[ก-๙]*?')} `).exec(text)?.[0] ?? '').reduce((a, b) => (b.length > a.length ? b : a), '')
      if (bridge === '') continue
      const rest = text.slice(bridge.length)
      const { openers, hot } = voiceOf(now.speaker)
      for (const opener of [...Object.values(openers).flat(), ...hot.openers]) if (!holds(rest, [...say.FUMBLED, ...say.CLAIM_ROLE, ...say.ACCEPT_REPLY, ...say.ACCEPT_NAMED, ...say.SLIPS.plan.said, ...allOf(voiceOf(now.speaker).own)])) expect(rest.startsWith(`${opener} `), text).toBe(false)
      for (const name of NAMES) if (bridge.includes(name)) expect(rest, text).not.toContain(name)
    }
  })

  it('lets nobody announce a change of subject twice running', () => {
    for (const g of games) {
      const bridged = new Map<PlayerId, string>()
      for (const { speaker, text } of g.lines) {
        const now = announces(text) ? text : ''
        expect(now !== '' && (bridged.get(speaker) ?? '') !== '', `${bridged.get(speaker)} / ${text}`).toBe(false)
        bridged.set(speaker, now)
      }
    }
  })

  it('goes back to a question only if one was asked, and to a charge only if one was made', () => {
    const seen = { asked: 0, said: 0, pressed: 0 }
    for (const { all, i, now, text } of steps) {
      for (const how of ['asked', 'said', 'pressed'] as const) {
        const phrase = say.LATE_ANSWER[how].find((option) => opensWith(text, [option]))
        if (phrase === undefined) continue
        seen[how]++
        const who = NAMES.findIndex((name, id) => id !== now.speaker && text.startsWith(phrase.slice(0, phrase.indexOf('{')) + callsThem(now.speaker, id, name)))
        const attack = all.slice(0, i).findLast((s) => s.day === now.day && s.speaker === who && strikes(s.intent, now.speaker))?.intent.type
        expect(attack, text).toBeDefined()
        expect(how === 'asked' ? attack === 'question' : how === 'pressed' ? attack === 'press' : attack !== 'question' && attack !== 'press', `${text} (${attack})`).toBe(true)
      }
    }
    expect(seen.asked + seen.said + seen.pressed).toBeGreaterThan(40)
  })

  it('agrees only with a line that goes the same way, and objects only to one that does not', () => {
    const standsFor = ({ intent }: Speech): number[] => (intent.type === 'defend' || intent.type === 'accept' || intent.type === 'credit' ? [intent.target] : intent.type === 'side' ? [intent.with] : intent.type === 'claim_result' && !intent.isWolf ? [intent.target] : [])
    const standsAgainst = ({ intent }: Speech): number[] => (intent.type === 'claim_result' && intent.rival !== undefined ? [intent.rival] : []).concat(attackedBy(intent) ?? [])
    const meet = (a: readonly number[], b: readonly number[]) => a.some((id) => b.includes(id))
    const seen = { agree: 0, against: 0 }
    for (const g of games) {
      const all = speeches(g)
      all.forEach((now, i) => {
        const before = all[i - 1]
        const { text } = g.lines[i]!
        const { openers } = voiceOf(now.speaker)
        for (const mood of ['agree', 'against'] as const) {
          // One of them starts to give in with the very word they agree with.
          if (now.intent.type === 'accept' || !opensWith(text, openers[mood])) continue
          seen[mood]++
          expect(before?.day, text).toBe(now.day)
          expect(before!.speaker, text).not.toBe(now.speaker)
          const [same, other] = [meet(standsFor(before!), standsFor(now)) || meet(standsAgainst(before!), standsAgainst(now)), meet(standsFor(before!), standsAgainst(now)) || meet(standsAgainst(before!), standsFor(now))]
          expect(mood === 'agree' ? same && !other : other && !same, `${g.lines[i - 1]!.text} → ${text}`).toBe(true)
        }
      })
    }
    expect(seen.agree).toBeGreaterThan(100)
    expect(seen.against).toBeGreaterThan(20)
  })
})
