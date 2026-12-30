/* Which closing word a sentence can take, and what to call whoever it is spoken to. */

/** Endings that make light of what was said. */
const FLIPPANT = ['ย่ะ', 'เว้ย', 'ว่ะ', 'เนอะ']
/** Sweet ones, for a chat and not for a death or a charge of being a wolf. */
const CHEERFUL = ['จ้า', 'จ้ะ', 'น้า', 'เนอะ']
const DEADLY = /ตาย|ฆ่า|ไม่รอด|โดนเก็บ|ก็ไม่อยู่แล้ว|โดนลาก/
const GRAVE = /(?<!ไม่ใช่|ไม่ได้|อาจ|จะ|ให้|นึกว่า|ถ้า[ก-๙]{0,14})เป็นหมาป่า|หมาป่า(แน่|ชัด)|เป็นลูกหมาป่า|หลุดปาก|หักหลัง|โกหก/
/** "Isn't it?" needs something the others can see for themselves. */
const FOR_ALL_TO_SEE = /(แปลก|แปลกๆ|น่าคิด|น่าคิดอยู่|น่าสงสัย|น่าสงสัยอยู่|พิรุธ|ทะแม่งๆ|ชัด|ชัดๆ|เพลิน|สนุก|ยาก|เงียบ|จริงๆ|เหมือนกัน|อยู่ดี|ลอยๆ|เลี่ยงๆ|กลางๆ|เฉยเลย|เกินเหตุ|ไม่ตรงกันเลย|กันตลอด|กันเอง|ไวมาก)$/

/** Not in one line after the other from the same mouth. */
const TICS = ['นะ', '!']

/** What each ending is made of, so that no line says any of it twice. */
const KINDS: readonly (readonly [RegExp, RegExp])[] = [
  [/ครับ$/, /ครับ/],
  [/(ค่ะ|คะ)$/, /ค่ะ|คะ(?= |$)/],
  [/^(จ้า|จ้ะ|จ๊ะ)$/, /(จ้า|จ้ะ|จ๊ะ)(?= |$)/],
  [/ลูก$/, /ลูก(?= |$)/],
  [/^(นะ|น้า)/, /(?<!เนี่ย)นะ(?= |$|ครับ|คะ|ทุกคน|ลูก)|(?<!ห)น้า/],
  [/^(เว้ย|โว้ย|ว่ะ|ย่ะ|เนี่ย)$/, /เว้ย|โว้ย|ว่ะ|ย่ะ|เนี่ย(?!นะ)/],
]
const isSaid = (body: string, ending: string): boolean => KINDS.some(([own, there]) => own.test(ending) && there.test(body))

export interface Occasion {
  readonly body: string
  /** What the speaker calls themself. */
  readonly me: string
  /** Spoken to one person. */
  readonly direct: boolean
  /** No moment to be flippant. */
  readonly grave: boolean
  /** The ending of the speaker's last line. */
  readonly last: string | undefined
}

/** Whether a line can end this way without stumbling, making light of a death, or sounding like a tic. */
export function endsWell({ body, me, direct, grave, last }: Occasion, ending: string): boolean {
  if (!fits(body, ending) || isSaid(body, ending)) return false
  const isDeadly = grave || DEADLY.test(body)
  if (isDeadly && ending === 'ย่ะ') return false
  if (grave && (FLIPPANT.includes(ending) || ending === '!')) return false
  if ((isDeadly || GRAVE.test(body)) && CHEERFUL.includes(ending)) return false
  if (ending === 'เนอะ') return !direct && !body.includes(me) && FOR_ALL_TO_SEE.test(body)
  return !(TICS.includes(ending) && last === ending)
}

/** Some closing words clash with a particle right after them. */
function fits(body: string, ending: string): boolean {
  if (body.endsWith('แล้ว') && ending.startsWith('แล้ว')) return false
  if (ending === '' || ending === 'ครับ' || ending === 'คะ' || ending === 'จ๊ะ' || ending === 'ค่ะ') return true
  if (/(นะ|น่ะ|เนี่ย|ละ|ล่ะ|อะ|เยอะ|เถอะ|เอ่ย)$/.test(body)) return false
  if (/(สิ|น่า)$/.test(body) && /^(นะ|น้า|อะ)/.test(ending)) return false
  // "ไง" and "นี่" close a sentence by themselves, and after a question word "นะ" would ask again.
  if (/(ไง|นี่)$/.test(body)) return ending === '!'
  if (/(อะไร|ใคร|ไหน|เหรอ)$/.test(body) && /^(นะ|น้า|อ่า)/.test(ending)) return false
  return !(ending === 'อะ' && /(เหรอ|เลย)$/.test(body))
}

/** "ขอบคุณ" and "คุณพระ" are no pronouns. */
const YOU = /(?<!ขอบ)คุณ(?!พระ)/
/** What may stand before the subject of a sentence. */
const LEADING = /(?:^| )(?:แต่)?(เมื่อกี้|เมื่อวานซืน|เมื่อวาน|วันแรก|วันก่อนโน้น|ตอนแนะนำตัว)?$/

/**
 * Puts a name where a polite pronoun stood, the way friends do. Null when the name would have to be
 * said again in a place that does not bear it, or anywhere at all if it may not be repeated.
 */
export function byName(line: string, name: string, mayRepeat: boolean): string | null {
  const at = line.search(YOU)
  if (at < 0) return line
  const [before, after] = [line.slice(0, at), line.slice(at + 'คุณ'.length)]
  if (!before.includes(name) && !after.includes(name)) return byName(before + name + after, name, mayRepeat)
  const leading = LEADING.exec(before)
  if (!leading) return null
  const call = before.slice(0, leading.index)
  // "พลอย เมื่อวานโหวตใคร" and "พลอยโหวตใคร": whoever has just been called needs no other word.
  if (leading[1] && call.endsWith(name)) return byName(before + after, name, mayRepeat)
  if (leading[0] === ' ' && call.split(' ').at(-1) === name && !after.startsWith('กับ')) return byName(call + after, name, mayRepeat)
  if (mayRepeat) return byName(before + name + after, name, mayRepeat)
  // Without a word for them, these would lean on nothing.
  return /^(กับ|ต่างหาก|นั่นแหละ|ก็|เอง|นี่)/.test(after) ? null : byName(before + after, name, mayRepeat)
}
