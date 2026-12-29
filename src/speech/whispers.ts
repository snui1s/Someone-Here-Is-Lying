import { accusersOf, readFacts, UNIQUE_ROLES, type Facts } from '../brain/facts.ts'
import type { Hunt } from '../brain/hunt.ts'
import type { Rng } from '../engine/rng.ts'
import type { PlayerId, PublicGame } from '../engine/types.ts'

/*
 * What the wolves write to each other at night. The audience reads along with every name blacked
 * out, so nothing here may depend on who is typing: no personality, no pronoun, no politeness.
 *
 * It also says nothing about the writer's own past ("they voted for me"), about friends, or about
 * what only one player claims to be. Each of those would name a wolf, or the person under the bar.
 */

/** Something public that is true of several people at once. */
export type Trait = 'unsuspected' | 'accuser' | 'doubted' | 'talker' | 'claimed'
export const TRAITS: readonly Trait[] = ['unsuspected', 'accuser', 'doubted', 'talker', 'claimed']
/** A trait is mentioned only when it fits this many living players. */
const CROWD = 3

export interface Whisper {
  readonly day: number
  readonly by: PlayerId
  /** A number stands for the name of that player. */
  readonly words: readonly (string | PlayerId)[]
  readonly trait: { readonly kind: Trait; readonly of: PlayerId } | null
}

export function traitsOf(facts: Facts, id: PlayerId, day: number): Trait[] {
  // Nothing anyone does before the first night says much.
  if (day <= 1) return []
  const yesterday = day - 1
  const lines = (who: PlayerId) => facts.said.filter((s) => s.day === yesterday && s.speaker === who && s.intent.type !== 'vote').length
  const middle = facts.alive.map(lines).sort((a, b) => a - b)[Math.floor(facts.alive.length / 2)]!
  const accused = new Set(facts.said.flatMap((s) => (s.day === yesterday && s.speaker === id && s.intent.type === 'accuse' ? [s.intent.target] : [])))
  const has: Record<Trait, boolean> = {
    unsuspected: accusersOf(facts, id, yesterday).length === 0,
    accuser: accused.size >= 2,
    doubted: accusersOf(facts, id, yesterday).length > 0,
    talker: lines(id) >= middle,
    claimed: UNIQUE_ROLES.includes(facts.held.get(id)?.role ?? 'villager'),
  }
  return TRAITS.filter((trait) => has[trait])
}

/** {T} is who the line is about, and {U} someone preferred over them. */
type Lines = readonly string[]

const OPEN: Lines = ['คืนนี้เอาใครดี', 'หลับกันหมดแล้ว เริ่มเลย', 'ได้เวลาแล้ว ใครก่อน', 'รีบเลือก เดี๋ยวสว่าง', 'คืนนี้ต้องเก็บคนที่อันตรายสุด', 'อยู่ไหม มาเลือกกัน', 'พร้อมยัง คืนนี้ใคร', 'เงียบแล้ว คุยได้']
const OPEN_ALONE: Lines = ['คืนนี้ใครดี', 'ไม่มีใครให้ปรึกษา ต้องเลือกเอง', 'หลับกันหมดแล้ว', 'เงียบดี ได้เวลาแล้ว', 'ไล่ดูทีละคน ใครอันตรายสุด', 'พลาดคืนนี้ไม่ได้']
const FIRST_NIGHT: Lines = ['ยังไม่รู้จักใครเลย เลือกคนที่ดูฉลาดไว้ก่อน', 'คืนแรก เอาคนที่จะเป็นปัญหาทีหลัง', 'เพิ่งเริ่ม ยังไม่มีใครระวังตัว', 'คืนแรกต้องเปิดให้สวย']
/** Safe to say about anyone, so it tells nobody anything. */
const WANT: Lines = ['{T} ต้องไปก่อน', '{T} รู้มากไป', 'ปล่อย {T} ไว้นานไม่ได้', '{T} อันตรายสุดตอนนี้', 'เก็บ {T}', '{T} สำคัญสุดในวงแล้ว', 'ถ้า {T} หายไป ที่เหลือก็ง่าย', '{T} อยู่ต่ออีกวันจะยุ่ง', 'เล็ง {T} ไว้ตั้งแต่กลางวัน', '{T} คือตัวปัญหา']
const WANT_FOR: Readonly<Record<Exclude<Trait, 'doubted'>, Lines>> = {
  unsuspected: ['ไม่มีใครสงสัย {T} เลย โหวตออกไม่ได้แน่ ต้องลงมือเอง', '{T} ลอยตัวอยู่ ไม่มีใครว่าอะไรสักคำ'],
  accuser: ['{T} ไล่จี้คนทั้งวัน เดี๋ยวก็จี้ถูกตัว', '{T} ชี้ไปเรื่อย สักวันต้องโดน'],
  talker: ['{T} พูดทีคนฟังทั้งวง', '{T} คุมวงอยู่ เอาออกแล้ววงแตก'],
  claimed: ['{T} อ้างบทใหญ่ไว้ เสี่ยงปล่อยไม่ได้', '{T} บอกว่ามีดี จะจริงไม่จริงก็ต้องเก็บ'],
}
const RATHER: Lines = ['{T} ยังไม่รีบ {U} ก่อน', '{T} ไว้ทีหลังได้ {U} น่ากลัวกว่า', 'ไม่ใช่ {T} ดู {U} ดีๆ', '{T} เหรอ {U} ต่างหาก', 'เอา {T} ไปก็เท่านั้น ต้อง {U}', '{U} สำคัญกว่า {T}']
const RATHER_DOUBTED: Lines = ['{T} คนสงสัยอยู่แล้ว ปล่อยให้โดนโหวตเอง เอา {U}', 'เก็บ {T} ไว้เป็นแพะดีกว่า คืนนี้ {U}']
const INSIST: Lines = ['ไม่ ยังไงก็ {T}', 'ฟังก่อน {T} อยู่แล้วพังแน่', 'คิดดีๆ {T} น่ากลัวกว่าเยอะ', 'พลาด {T} คืนนี้ พรุ่งนี้ลำบาก', 'เถียงไปก็เสียเวลา {T}']
const YES: Lines = ['โอเค {T}', 'ตกลง {T}', 'ก็ได้ {T}', 'คิดตรงกัน {T}', 'เอาตามนั้น {T}', 'จบที่ {T}', '{T} แล้วกัน', 'ได้ งั้น {T}']
const AGAIN: Lines = ['เมื่อคืนพลาดไป คืนนี้ {T} คนเดิม', '{T} รอดได้ครั้งเดียว กันซ้ำไม่ได้แล้ว', 'กลับไปเก็บ {T} ให้จบ']
const SPARE: Lines = ['{T} ไว้ก่อน ยังไม่คุ้ม', '{T} ก็น่าเก็บ แต่ยังไม่ใช่คืนนี้', '{T} ปล่อยไปอีกวัน']
const MAYBE: Lines = ['หรือจะ {T} ดี', 'แล้ว {T} ล่ะ', '{T} ไม่น่ากลัวกว่าเหรอ', 'มอง {T} ไว้เหมือนกันนะ']
const CLOSE: Lines = ['ลงมือ', 'พรุ่งนี้ทำหน้าตกใจด้วย', 'เช้ามาทำตัวปกติ', 'อย่าหลุดพิรุธ', 'แยกย้าย', 'ลบแชทด้วย', 'เร็วๆ ก่อนมีใครตื่น']
const CLOSE_ALONE: Lines = ['ลงมือ', 'พรุ่งนี้ต้องทำหน้าตกใจ', 'เช้ามาต้องทำตัวปกติ', 'ห้ามหลุดพิรุธ', 'เร็วๆ ก่อนมีใครตื่น']

interface Night {
  readonly game: PublicGame
  readonly day: number
  readonly hunt: Hunt
  /** Saved from the wolves last night, if everyone saw that nobody died. */
  readonly missed: PlayerId | null
}

/** Writes the chat of a whole game, one night at a time. */
export class WhisperWriter {
  /** How often each line was used in this game. The least used go first. */
  private readonly uses = new Map<string, number>()
  private readonly rng: Rng

  constructor(rng: Rng) {
    this.rng = rng
  }

  write({ game, day, hunt, missed }: Night): Whisper[] {
    const facts = readFacts(game)
    const fits = (trait: Trait) => facts.alive.filter((id) => traitsOf(facts, id, day).includes(trait)).length >= CROWD
    const chat: Whisper[] = []
    const say = (by: PlayerId, lines: Lines, T: PlayerId | null = null, U: PlayerId | null = null, trait: Trait | null = null) =>
      chat.push({ day, by, words: this.fill(this.choose(lines), T, U), trait: trait && { kind: trait, of: T! } })
    /** Why this one should die: something that fits a few others too, or nothing in particular. */
    const want = (by: PlayerId, id: PlayerId) => {
      if (id === missed) return say(by, AGAIN, id)
      const known = traitsOf(facts, id, day).filter((trait): trait is Exclude<Trait, 'doubted'> => trait !== 'doubted' && fits(trait))
      const trait = known.length > 0 && this.rng() < 0.6 ? known[Math.floor(this.rng() * known.length)]! : null
      return say(by, trait ? WANT_FOR[trait] : WANT, id, null, trait)
    }
    const rather = (by: PlayerId, id: PlayerId, other: PlayerId) => {
      // Two true things about one person may leave a single name, and so may a hint at who was missed.
      const known = id === missed || chat.some((line) => line.trait?.of === id)
      const doubted = !known && traitsOf(facts, id, day).includes('doubted') && fits('doubted') && this.rng() < 0.6
      return say(by, doubted ? RATHER_DOUBTED : RATHER, id, other, doubted ? 'doubted' : null)
    }

    const { target, wishes } = hunt
    if (wishes.length === 1) {
      const [{ by, choices }] = wishes as [Hunt['wishes'][number]]
      say(by, day === 1 && this.rng() < 0.6 ? FIRST_NIGHT : OPEN_ALONE)
      if (choices[1] !== undefined && this.rng() < 0.5) say(by, SPARE, choices[1])
      want(by, target)
      say(by, CLOSE_ALONE)
      return chat
    }

    // Who writes first is a coin toss every night, so the order says nothing either.
    const [a, b] = this.rng() < 0.5 ? [wishes[0]!, wishes[1]!] : [wishes[1]!, wishes[0]!]
    const [mine, theirs] = [a.choices[0]!, b.choices[0]!]
    // Whoever has a name to put forward lets the other one start.
    say(theirs === target && mine !== theirs ? b.by : a.by, day === 1 && this.rng() < 0.5 ? FIRST_NIGHT : OPEN)
    if (mine === theirs) {
      want(b.by, target)
      const other = a.choices[1]
      if (other !== undefined && this.rng() < 0.5) {
        say(a.by, MAYBE, other)
        rather(b.by, other, target)
      }
      say(a.by, YES, target)
    } else if (theirs === target) {
      want(a.by, mine)
      rather(b.by, mine, theirs)
      say(a.by, YES, target)
    } else {
      want(b.by, theirs)
      rather(a.by, theirs, target)
      if (this.rng() < 0.5) {
        say(b.by, INSIST, theirs)
        want(a.by, target)
      }
      say(b.by, YES, target)
    }
    say(chat.at(-1)!.by === a.by ? b.by : a.by, CLOSE)
    return chat
  }

  private choose(lines: Lines): string {
    const least = Math.min(...lines.map((line) => this.uses.get(line) ?? 0))
    const fresh = lines.filter((line) => (this.uses.get(line) ?? 0) === least)
    const line = fresh[Math.floor(this.rng() * fresh.length)]!
    this.uses.set(line, least + 1)
    return line
  }

  private fill(line: string, T: PlayerId | null, U: PlayerId | null): (string | PlayerId)[] {
    return line.split(/(\{[TU]\})/).flatMap((part): (string | PlayerId)[] => {
      if (part === '') return []
      const id = part === '{T}' ? T : part === '{U}' ? U : undefined
      if (id === null) throw new Error(`nobody to name in "${line}"`)
      return [id ?? part]
    })
  }
}
