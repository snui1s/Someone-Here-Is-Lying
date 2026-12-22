import type { PlayerId } from '../engine/types.ts'

/** What an opener leads into. */
export type Mood = 'point' | 'muse' | 'reply'

/** How a character talks. It belongs to the name, never to the role. */
export interface Voice {
  readonly self: string
  /** Endings for statements and for questions. An empty one means none. */
  readonly tell: readonly string[]
  readonly ask: readonly string[]
  readonly openers: Readonly<Record<Mood, readonly string[]>>
}

const VOICES: readonly Voice[] = [
  // ต้นกล้า: polite and careful
  {
    self: 'ผม', tell: ['ครับ', 'นะครับ'], ask: ['ครับ'],
    openers: { point: ['ขออนุญาตพูดตรงๆ', 'ผมลองคิดดูแล้ว', ''], muse: ['เอ่อ…', 'ส่วนผม', ''], reply: ['ขอชี้แจงก่อน', 'เอ่อ…', ''] },
  },
  // มะลิ: gentle
  {
    self: 'หนู', tell: ['ค่ะ', 'นะคะ'], ask: ['คะ'],
    openers: { point: ['ขอโทษนะคะ', 'หนูสังเกตว่า', ''], muse: ['อืม…', 'หนูว่า', ''], reply: ['ใจเย็นก่อนค่ะ', 'อย่าเพิ่งเข้าใจผิดค่ะ', ''] },
  },
  // ภูผา: blunt
  {
    self: 'ฉัน', tell: [''], ask: [''],
    openers: { point: ['พูดตรงๆ', 'เข้าเรื่องเลย', 'จบเรื่องง่ายๆ', ''], muse: ['บอกไว้ก่อน', 'เอาจริงๆ', ''], reply: ['ฟังให้ดี', 'ไร้สาระ', 'เฮ้ย', ''] },
  },
  // ใบเตย: playful
  {
    self: 'เรา', tell: ['น้า', ''], ask: ['อ่า', ''],
    openers: { point: ['แอบเห็นนะว่า', 'อุ๊ย', 'จับได้แล้ว'], muse: ['แหะๆ', 'งื้อ', ''], reply: ['ง่ะ', 'โธ่', 'อ้าว'] },
  },
  // ขุนเขา: methodical
  {
    self: 'ผม', tell: [''], ask: [''],
    openers: { point: ['ดูตามเหตุการณ์', 'ไล่เรียงดูแล้ว', 'ประเด็นคือ'], muse: ['คิดดูแล้ว', 'สรุปตอนนี้', ''], reply: ['ตอบตามตรง', 'แยกประเด็นก่อน', ''] },
  },
  // ฟ้าใส: cheerful
  {
    self: 'เรา', tell: ['นะทุกคน', 'นะ', ''], ask: ['เนี่ย', ''],
    openers: { point: ['ทุกคนๆ', 'นี่ๆ', 'ฟังทางนี้'], muse: ['โอ๊ย', 'ฮือ', 'เอาล่ะ'], reply: ['เดี๋ยวๆ', 'ไม่จริ๊ง', 'หยุดก่อน'] },
  },
  // สายลม: laid back
  {
    self: 'เรา', tell: ['อะ', ''], ask: ['อะ', 'วะ'],
    openers: { point: ['ก็นะ', 'เท่าที่ฟังมา', 'ไม่ได้อยากว่าใครหรอก'], muse: ['เรื่อยๆ', 'ไม่รู้สิ', ''], reply: ['ใจเย็น', 'อ้าว', 'ชิลก่อน'] },
  },
  // น้ำหวาน: sharp-tongued
  {
    self: 'ฉัน', tell: ['จ้ะ', 'นะจ๊ะ', ''], ask: ['จ๊ะ', ''],
    openers: { point: ['แหม', 'ขอเมาท์หน่อย', 'อย่าหาว่าว่าเลย'], muse: ['ต๊าย', 'แหม', ''], reply: ['ตลกแล้ว', 'พูดมาได้', 'อุ๊ยตาย'] },
  },
]

export const voiceOf = (speaker: PlayerId): Voice => VOICES[speaker]!
