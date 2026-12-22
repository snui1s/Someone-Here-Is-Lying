import { attackedBy } from '../brain/facts.ts'
import type { Personality } from '../brain/personality.ts'
import { shuffle, type Rng } from '../engine/rng.ts'
import type { ClaimedRole, PlayerId, Reason, SpeechIntent } from '../engine/types.ts'
import { voiceOf, type Mood } from './voices.ts'

/** Something everyone at the table heard. */
export interface Heard {
  readonly day: number
  readonly speaker: PlayerId
  readonly intent: SpeechIntent
}

export interface SpeechContext {
  readonly speaker: PlayerId
  readonly personality: Personality
  readonly names: readonly string[]
  readonly day: number
  /** All earlier speech, oldest first. */
  readonly heard: readonly Heard[]
}

/** Turns meaning into words. It is never given roles or thoughts. */
export interface SpeechRenderer {
  render(intent: SpeechIntent, context: SpeechContext): string
}

/** Ways to say one thing. Earlier groups fit the conversation better and are used up first. */
interface Wording {
  readonly groups: readonly (readonly string[])[]
  /** Null for things said plainly, with no lead-in. */
  readonly mood: Mood | null
  readonly question?: boolean
  /** The points being made. One that was already heard this game is avoided, whatever is said around it. */
  readonly points?: readonly string[]
}

/** How often someone mentions a person who already made the same accusation. */
const AGREE = 0.55
/** Statements can close with a question of their own, which takes the other set of endings. */
const ENDS_AS_QUESTION = /(ไหม|เหรอ|ทำไม|ตรงไหน)\s*$/

export class TemplateRenderer implements SpeechRenderer {
  private readonly lines = new Set<string>()
  private readonly said = new Set<string>()
  private readonly rng: Rng

  constructor(rng: Rng) {
    this.rng = rng
  }

  render(intent: SpeechIntent, context: SpeechContext): string {
    const { groups, mood, question = false, points = [] } = wordingOf(intent, context, this.rng)
    const voice = voiceOf(context.speaker)
    const openers = mood ? voice.openers[mood] : ['']
    const partsOf = (body: string) => [body, ...points.filter((point) => body.includes(point))]
    const ordered = groups.map((group) => shuffle(this.rng, group))
    // Prefer a sentence nobody has used in this game. Reuse one with another opening only when they run out.
    for (const fresh of [true, false]) {
      for (const body of ordered.flat()) {
        if (fresh && partsOf(body).some((part) => this.said.has(part))) continue
        const endings = question || ENDS_AS_QUESTION.test(body) ? voice.ask : voice.tell
        for (const opener of shuffle(this.rng, openers)) {
          for (const ending of shuffle(this.rng, endings)) {
            const line = join(opener, body, ending, context.names)
            if (this.lines.has(line)) continue
            this.lines.add(line)
            for (const part of partsOf(body)) this.said.add(part)
            return line
          }
        }
      }
    }
    throw new Error(`ran out of lines for ${intent.type}`)
  }
}

function join(opener: string, body: string, ending: string, names: readonly string[]): string {
  const sentence = body.trim()
  // Calling someone by name already closes the sentence.
  const close = names.some((name) => sentence.endsWith(name)) ? '' : ending
  return `${opener} ${sentence}${sentence.endsWith('ๆ') ? ' ' : ''}${close}`.replace(/ๆ(?=[ก-๙])/g, 'ๆ ').replace(/ +/g, ' ').trim()
}

/** Names are set off by spaces, as Thai chat does. The speaker calls themself by their own pronoun. */
const namer = ({ speaker, names }: SpeechContext) => {
  const { self } = voiceOf(speaker)
  return (id: PlayerId) => (id === speaker ? self : ` ${names[id]!} `)
}
const dayWord = (day: number, today: number) => (day === today ? 'เมื่อกี้' : day === today - 1 ? 'เมื่อวาน' : `วันที่ ${day} `)
const nightWord = (night: number, today: number) => (night === today ? 'เมื่อคืน' : `คืนที่ ${night} `)

/** Today's latest word about `target` from someone else, if any. */
function lastAbout(target: PlayerId, types: readonly SpeechIntent['type'][], { heard, day, speaker }: SpeechContext): PlayerId | null {
  const found = heard.findLast((h) => h.day === day && h.speaker !== speaker && types.includes(h.intent.type) && 'target' in h.intent && h.intent.target === target)
  return found?.speaker ?? null
}

/** The latest thing `by` said against `on`, if any. */
const attackFrom = (by: PlayerId, on: PlayerId, { heard }: SpeechContext) =>
  heard.findLast(({ speaker, intent }) => speaker === by && attackedBy(intent) === on)

const ROLE_NAME: Readonly<Record<ClaimedRole, string>> = { seer: 'ผู้หยั่งรู้', bodyguard: 'บอดี้การ์ด', jester: 'ตัวตลก', villager: 'ชาวบ้านธรรมดา' }

/** The observation itself, as a full clause about `target`. `called` replaces the name once it has been said. */
function observations(reason: Reason, target: PlayerId, context: SpeechContext, called?: string): string[] {
  const name = namer(context)
  const t = called ?? name(target)
  const me = voiceOf(context.speaker).self
  const on = (day: number) => dayWord(day, context.day)
  switch (reason.kind) {
    case 'gut':
      return [`ไม่มีหลักฐานหรอก แต่${t}ดูแปลกๆ`, `บอกไม่ถูกเหมือนกัน แต่${t}มันตะหงิดๆ`, `ลางสังหรณ์ล้วนๆ แต่${t}ดูมีอะไรซ่อนอยู่`]
    case 'quiet':
      return [`${t}พูดมาหลายรอบแล้วยังไม่ชี้ใครเลย`, `${t}เอาแต่พูดกลางๆ ไม่ยอมบอกว่าสงสัยใคร`, `ฟัง${t}มาตั้งนาน ยังไม่รู้เลยว่าสงสัยใคร`]
    case 'voted_for':
      return [`${on(reason.day)}${t}โหวต${name(reason.against)}ทั้งที่ไม่ใช่หมาป่า`, `${name(reason.against)}ไม่ใช่หมาป่า แต่${on(reason.day)}${t}ก็ไปโหวตใส่`]
    case 'voted_me':
      return [`${on(reason.day)}${t}โหวตใส่${me}`, `${me}ยังจำได้ว่า${on(reason.day)}${t}โหวตจะเอา${me}ออก`]
    case 'accused_me':
      return [`${on(reason.day)}${t}โยนความผิดมาที่${me}`, `อยู่ดีๆ ${on(reason.day)}${t}ก็มาว่า${me}`]
    case 'victim_suspected': {
      const night = nightWord(reason.day, context.day)
      return [`${name(reason.victim)}เคยสงสัย${t}แล้ว${night}ก็โดนฆ่า`, `คนที่ตาย${night}อย่าง${name(reason.victim)}เคยชี้${t}ไว้`]
    }
    case 'mismatch':
      return [
        `${on(reason.day)}${t}บอกว่าสงสัย${name(reason.said)}แต่ไปโหวต${name(reason.voted)}`,
        `${t}ปากว่า${name(reason.said)}แต่มือโหวต${name(reason.voted)}เมื่อ${reason.day === context.day - 1 ? 'วาน' : `วันที่ ${reason.day}`}`,
      ]
    case 'no_reason':
      return [`${on(reason.day)}${t}กล่าวหา${name(reason.against)}ลอยๆ ไม่มีเหตุผล`, `${t}กล่าวหา${name(reason.against)}${on(reason.day)} แต่พอหาเหตุผลก็ไม่มี`]
    case 'followed':
      return [`${on(reason.day)}${t}รอให้คนอื่นว่า${name(reason.against)}ก่อนแล้วค่อยผสมโรง`, `ตอนคนรุม${name(reason.against)}${on(reason.day)}${t}ก็แค่เกาะกระแส`]
    case 'nervous':
      return [`${on(reason.day)}${t}รีบแก้ตัวทั้งที่ยังไม่มีใครว่า`, `ไม่มีใครว่าอะไร${t}เลย แต่${on(reason.day)}ก็ร้อนตัวขึ้นมาเอง`]
    case 'seer_said':
      return reason.by === context.speaker
        ? [`${me}ตรวจ${t}มาแล้ว เป็นหมาป่า`, `ผลตรวจของ${me}ชัดเจน${t}เป็นหมาป่า`]
        : [`${name(reason.by)}ตรวจเจอว่า${t}เป็นหมาป่า`, `ผลตรวจของ${name(reason.by)}ชี้ไปที่${t}`]
    case 'no_death':
      return [`${nightWord(reason.day, context.day)}ไม่มีใครตาย ${me}เลยคิดว่า${t}ไว้ใจได้`, `ดูจาก${nightWord(reason.day, context.day)}ที่ไม่มีคนตาย${t}ไม่น่าใช่หมาป่า`]
    case 'crowd':
      return [`หลายคนชี้ไปที่${t}ตรงกัน`, `ฟังมาทั้งวงแล้ว${t}โดนสงสัยเยอะสุด`, `มีคนทัก${t}มาหลายเสียงแล้ว`]
    case 'moved_vote':
      return [`${on(reason.day)}${t}โหวต${name(reason.from)}อยู่ดีๆ ก็ย้ายไป${name(reason.to)}`, `${on(reason.day)}${t}เปลี่ยนโหวตจาก${name(reason.from)}มาลง${name(reason.to)}ตอนท้าย`]
    case 'false_claim':
      return [`${t}อ้างว่า${name(reason.about)}เป็นหมาป่า แต่ออกไปแล้วเกมก็ยังไม่จบ`, `ผลตรวจเรื่อง${name(reason.about)}ของ${t}ผิดเต็มๆ`]
  }
}

/** What an argument is about, in a few words. */
function topic(reason: Reason, context: SpeechContext): string {
  const name = namer(context)
  switch (reason.kind) {
    case 'gut':
      return 'เรื่องท่าทีแปลกๆ'
    case 'quiet':
      return 'เรื่องไม่ยอมชี้ใคร'
    case 'voted_for':
      return `เรื่องโหวต${name(reason.against)}`
    case 'voted_me':
      return `เรื่องโหวตใส่${voiceOf(context.speaker).self}`
    case 'accused_me':
      return `เรื่องที่มาว่า${voiceOf(context.speaker).self}`
    case 'victim_suspected':
      return `เรื่องที่${name(reason.victim)}ตาย`
    case 'mismatch':
      return 'เรื่องพูดอย่างโหวตอย่าง'
    case 'no_reason':
      return `เรื่องกล่าวหา${name(reason.against)}ลอยๆ`
    case 'followed':
      return `เรื่องตามกระแสไปรุม${name(reason.against)}`
    case 'nervous':
      return 'เรื่องร้อนตัว'
    case 'seer_said':
      return 'เรื่องผลตรวจ'
    case 'no_death':
      return 'เรื่องคืนที่ไม่มีคนตาย'
    case 'crowd':
      return 'เรื่องที่หลายคนสงสัย'
    case 'moved_vote':
      return 'เรื่องย้ายโหวต'
    case 'false_claim':
      return `เรื่องผลตรวจ${name(reason.about)}`
  }
}

const cross = (heads: readonly string[], tails: readonly string[]) => heads.flatMap((head) => tails.map((tail) => `${head} ${tail}`))

function accusation(target: PlayerId, reason: Reason, context: SpeechContext, rng: Rng): Wording {
  const name = namer(context)
  const { self } = voiceOf(context.speaker)
  const { boldness } = context.personality
  const verdicts =
    // Certainty would clash with admitting there is no evidence.
    reason.kind === 'gut' ? [`${self}แอบสงสัยอยู่`, `${self}ไม่ค่อยไว้ใจเท่าไหร่`, 'ขอจับตาไว้ก่อน']
    : boldness > 0.66 ? ['วันนี้โหวตคนนี้กันดีกว่า', `${self}ว่าคนนี้แหละหมาป่า`, 'แบบนี้ปล่อยไว้ไม่ได้', `${self}มั่นใจว่าใช่`]
    : boldness < 0.33 ? [`${self}แอบสงสัยอยู่`, `${self}ไม่ค่อยไว้ใจเท่าไหร่`, 'มันน่าสงสัยอยู่เหมือนกัน', `${self}เลยเริ่มสงสัย`]
    : ['น่าสงสัยมาก', `${self}สงสัยคนนี้`, 'ต้องจับตาไว้', `${self}ว่าไม่ปกติแล้ว`]
  const points = observations(reason, target, context)
  const plain = cross(points, verdicts)
  const ally = lastAbout(target, ['accuse'], context)
  const friend = lastAbout(target, ['defend'], context)
  if (attackFrom(target, context.speaker, context)?.day === context.day) {
    const t = name(target)
    const retorts = [`${t}ว่าแต่${self} ดูตัวเองก่อน`, `ย้อนกลับไปที่${t}บ้าง`, `${t}อย่ามาโยนให้${self}`, `คนที่ควรโดนถามคือ${t}มากกว่า`, `${t}พูดเหมือนตัวเองใสสะอาด`]
    return { groups: [cross(retorts, observations(reason, target, context, 'ตัวเอง')), plain], mood: null, points }
  }
  if (ally !== null && rng() < AGREE) {
    const who = name(ally)
    const t = name(target)
    // A second gut feeling adds nothing to explain, so it is only an echo.
    const echo = reason.kind === 'gut' ? [`${self}ก็รู้สึกไม่ดีกับ${t}`, `${self}ก็รู้สึกว่า${t}แปลกๆ แต่ไม่มีหลักฐาน`] : points
    return { groups: [cross([`เห็นด้วยกับ${who}`, `${self}คิดเหมือน${who}`, `เหมือนที่${who}ว่าเลย`], echo), plain], mood: null, points }
  }
  if (friend !== null) {
    return { groups: [cross([`${name(friend)}จะปกป้องก็ตามใจ`, `ไม่เห็นด้วยกับ${name(friend)}เลย`], plain), plain], mood: null, points }
  }
  return { groups: [plain], mood: reason.kind === 'gut' ? 'muse' : 'point', points }
}

function question(target: PlayerId, reason: Reason, context: SpeechContext): Wording {
  const t = namer(context)(target)
  if (reason.kind === 'gut') {
    return { groups: [[`${t}คิดยังไงกับเรื่องนี้`, `${t}สงสัยใครอยู่`, `${t}มีอะไรอยากบอกไหม`, `อยากฟัง${t}บ้าง ตอนนี้คิดอะไรอยู่`, `${t}ว่าใครน่าสงสัยสุด`, `${t}เห็นอะไรแปลกๆ บ้างไหม`, `ถ้าต้องโหวตตอนนี้${t}จะเลือกใคร`, `${t}ไว้ใจใครได้บ้าง`, `แล้ว${t}ล่ะ มองเรื่องนี้ยังไง`, `${t}ฟังมาทั้งหมดแล้วคิดว่าไง`]], mood: null, question: true }
  }
  const asks = reason.kind === 'quiet' ? ['ตกลงคิดอะไรอยู่', 'มีเหตุผลอะไรไหม', 'รออะไรอยู่'] : ['อธิบายหน่อยได้ไหม', 'เพราะอะไร', 'คิดอะไรอยู่', 'จะว่ายังไง']
  const points = observations(reason, target, context)
  return { groups: [cross(points, asks)], mood: null, question: true, points }
}

/** Answers to the very thing the accuser brought up. */
function answers(reason: Reason, accuser: PlayerId, context: SpeechContext): string[] {
  const name = namer(context)
  const { self } = voiceOf(context.speaker)
  const who = name(accuser)
  const on = (day: number) => dayWord(day, context.day)
  switch (reason.kind) {
    case 'gut':
      return [`${who}ใช้แต่ความรู้สึกแบบนี้ไม่ได้ มีหลักฐานไหม`, `แค่รู้สึกก็ว่ากันแล้วเหรอ${who} ${self}ไม่ใช่หมาป่า`, `${self}ไม่ใช่หมาป่า ${who}ลองหาเหตุผลมาก่อน`]
    case 'quiet':
      return [`ที่${self}ยังไม่ชี้ใครเพราะยังไม่มั่นใจ`, `${who}จะให้${self}ชี้มั่วๆ เหรอ ข้อมูลยังไม่พอ`, `ไม่ชี้ใครไม่ได้แปลว่าเป็นหมาป่า ${who}`]
    case 'voted_for':
      return [`ตอนนั้น${self}คิดว่า${name(reason.against)}ใช่จริงๆ โหวตพลาดกันได้`, `ใครจะไปรู้ล่วงหน้าว่า${name(reason.against)}ไม่ใช่ ${self}โหวตตามที่คิด`]
    case 'voted_me':
      return [`ที่${self}โหวต${who}${on(reason.day)}เพราะสงสัยจริงๆ ไม่ได้มีอะไรแอบแฝง`, `โหวตใส่กันไม่ได้แปลว่าเป็นหมาป่า ${who}`]
    case 'accused_me':
      return [`${self}แค่พูดตามที่สงสัย ${who}อย่าเอามาแค้นกัน`, `ว่า${who}ไปก็เพราะสงสัย ไม่ใช่เพราะ${self}เป็นหมาป่า`]
    case 'victim_suspected':
      return [`${name(reason.victim)}ตายไม่ได้แปลว่า${self}ฆ่า หมาป่าอาจจงใจโยนมา`, `ถ้า${self}เป็นหมาป่าจริง จะฆ่า${name(reason.victim)}ให้คนสงสัยทำไม`]
    case 'mismatch':
      return [`ฟังทุกคนแล้ว${self}เปลี่ยนใจมาโหวต${name(reason.voted)}ก็แค่นั้น`, `คนเราเปลี่ยนใจกันได้ ตอนแรกสงสัย${name(reason.said)}จริงๆ`]
    case 'no_reason':
      return [`เรื่อง${name(reason.against)} ${self}อาจพูดไม่เคลียร์ แต่ไม่ได้มีเจตนาอะไร`, `ยอมรับว่ากล่าวหา${name(reason.against)}ไปแบบไม่มีเหตุผล แต่${self}ไม่ใช่หมาป่า`]
    case 'followed':
      return [`${self}สงสัย${name(reason.against)}อยู่แล้ว แค่พูดทีหลังคนอื่น`, `คิดตรงกับคนอื่นเรื่อง${name(reason.against)} ไม่ได้แปลว่าเกาะกระแส`]
    case 'nervous':
      return [`${self}กลัวโดนโหวตเลยรีบพูด ก็แค่นั้น`, `ออกตัวไว้ก่อนมันผิดตรงไหน${who} ${self}แค่กลัวโดนเข้าใจผิด`]
    case 'seer_said':
      return reason.by === accuser ? falseResult(accuser, context) : [`${name(reason.by)}ตรวจจริงหรือเปล่าก็ไม่รู้ ${self}ไม่ใช่หมาป่า`, `${who}อย่าเพิ่งเชื่อผลตรวจของ${name(reason.by)} ${self}ไม่ใช่หมาป่า`]
    case 'no_death':
      return [`เรื่องคืนนั้น${self}ไม่เกี่ยว`]
    case 'crowd':
      return [`คนชี้เยอะไม่ได้แปลว่าถูก ${who}คิดเองบ้าง`, `${who}ตามคนอื่นมาทั้งนั้น ${self}ไม่ใช่หมาป่า`, `พวกมากลากไปแบบนี้ หมาป่ายิ้มเลย ${who}`]
    case 'moved_vote':
      return [`ฟังเถียงกันแล้ว${self}เปลี่ยนใจ ย้ายโหวตมันผิดตรงไหน`, `${self}ย้ายโหวตเพราะเห็นว่า${name(reason.to)}น่าสงสัยกว่า`]
    case 'false_claim':
      return [`เรื่อง${name(reason.about)} ${self}พลาดเอง แต่${self}ไม่ใช่หมาป่า`, `${who}จะจับผิดเรื่อง${name(reason.about)}อย่างเดียวเลยเหรอ`]
  }
}

function falseResult(accuser: PlayerId, context: SpeechContext): string[] {
  const { self } = voiceOf(context.speaker)
  const who = namer(context)(accuser)
  return [`ผลตรวจของ${who}ไม่จริง ${self}ไม่ใช่หมาป่า`, `${who}กุผลตรวจขึ้นมาเอง ${self}ไม่ใช่หมาป่า`, `อย่าไปเชื่อที่${who}ตรวจ ${self}ไม่ใช่หมาป่า`]
}

function denial(accuser: PlayerId | null, context: SpeechContext): Wording {
  const { self } = voiceOf(context.speaker)
  if (accuser === null) {
    return {
      groups: [[`${self}ไม่ใช่หมาป่า บอกไว้ก่อน`, `อย่าเพิ่งมองมาที่${self}`, `ใครคิดจะสงสัย${self} บอกเลยว่าเสียเวลาเปล่า`, `รู้ว่า${self}ดูแปลกๆ แต่ไม่ได้ทำอะไรผิด`, `ก่อนมีใครถาม ${self}บริสุทธิ์`]],
      mood: null,
    }
  }
  const who = namer(context)(accuser)
  const attack = attackFrom(accuser, context.speaker, context)?.intent
  const before = context.heard.filter((h) => h.day === context.day && h.speaker === context.speaker && h.intent.type === 'deny' && h.intent.accuser === accuser).length
  const general = [`${who}เข้าใจผิดแล้ว ${self}ไม่ใช่หมาป่า`, `${who}มองผิดคนแล้ว`, `${self}ไม่ใช่หมาป่าจริงๆ ${who}ลองคิดดูใหม่`, `เสียเวลากับ${self}เปล่าๆ ${who}ไปดูคนอื่นดีกว่า`, `โหวต${self}ไปก็เสียเปล่า ${self}ไม่ใช่หมาป่า`, `${who}จ้องจะเล่นงาน${self}อย่างเดียวเลย`, `ถ้า${self}ออกไปแล้วเกมไม่จบ ${who}อย่ามาเสียใจ`]
  if (attack?.type === 'question' && attack.reason.kind === 'gut') {
    const open = [`${self}ยังไม่แน่ใจเหมือนกัน ${who} ขอดูอีกหน่อย`, `ถามได้เลย ${who} แต่${self}ยังไม่มีคำตอบ`, `${who} ${self}ยังตอบไม่ได้ ข้อมูลมันน้อย`, `${who} ขอเวลา${self}คิดก่อน`, `${self}ก็อยากรู้เหมือนกัน ${who} ตอนนี้ยังมองไม่ออก`, `ตอนนี้${self}ก็กำลังดูอยู่ ${who} ยังไม่ปักใจใคร`]
    return { groups: [open, general], mood: null }
  }
  if (attack?.type === 'claim_result') return { groups: [falseResult(accuser, context), general], mood: 'reply' }
  if (attack?.type === 'side') {
    const partner = namer(context)(attack.with)
    return { groups: [[`${who}จะเข้าข้าง${partner}ก็ฟัง${self}ก่อน`, `${who}กับ${partner}รุม${self}กันสองคนเลยเหรอ`, `${who}ฟัง${partner}ข้างเดียวแล้วตัดสินเลยเหรอ`], general], mood: 'reply' }
  }
  if (attack?.type === 'dispute') {
    const role = ROLE_NAME[attack.role]
    return { groups: [[`${who}ไม่เชื่อก็ตามใจ ${self}ยืนยันว่าเป็น${role}`, `${self}พูดไปหมดแล้ว ${who}จะเชื่อหรือไม่เชื่อก็แล้วแต่`, `ถ้า${self}ไม่ใช่${role}แล้วใครเป็น ${who}ตอบมา`], general], mood: 'reply' }
  }
  const direct = attack && 'reason' in attack ? answers(attack.reason, accuser, context) : []
  const again = [`${self}ตอบไปแล้ว ${who}ไม่ฟังเอง`, `${who}ถามวนอยู่เรื่องเดิม จะให้พูดกี่รอบ`, `${who}จะเอาให้ได้เลยใช่ไหม`, `พูดไปก็เท่านั้น ${who}ตัดสิน${self}ไปแล้ว`, `${who}ยิ่งจี้ ยิ่งดูเหมือนอยากให้${self}ออก`]
  if (before > 0) return { groups: [[...again, ...direct], general], mood: 'reply' }
  const ballot = [`${who}โหวตผิดคนแล้ว`, `เสียงของ${who}เสียเปล่าแล้ว ${self}ไม่ใช่หมาป่า`, `${who}โหวต${self}แล้วหมาป่าก็ลอยนวล`]
  return { groups: [direct, attack?.type === 'vote' ? [...ballot, ...general] : general], mood: 'reply' }
}

function pressing(target: PlayerId, reason: Reason, context: SpeechContext): Wording {
  const t = namer(context)(target)
  const { self } = voiceOf(context.speaker)
  const about = topic(reason, context)
  const heads = [`${t}แก้ตัวฟังไม่ขึ้น`, `${t}ตอบไม่ตรงคำถาม`, `${t}อย่าเปลี่ยนเรื่อง`, `${t}พูดวนไปวนมา`, `${t}เถียงข้างๆ คูๆ`, `ฟัง${t}แล้วยิ่งสงสัยหนักกว่าเดิม`]
  const tails = [`${about}ยังไม่เคลียร์`, `ตอบ${about}มาก่อน`, `${about}ยังไม่ได้อธิบายเลย`, `${self}ถาม${about}อยู่`]
  return { groups: [cross(heads, tails)], mood: null, points: [...heads, ...tails] }
}

function acceptance(target: PlayerId, context: SpeechContext): Wording {
  const t = namer(context)(target)
  const { self } = voiceOf(context.speaker)
  return {
    groups: [[`โอเค ที่${t}อธิบายก็ฟังขึ้น`, `${self}พอเข้าใจ${t}แล้ว`, `${t}พูดแบบนี้${self}ก็สงสัยน้อยลง`, `งั้น${self}ยอมฟัง${t}ก่อนก็ได้`, `เออ ที่${t}พูดก็มีเหตุผล`, `${self}อาจมอง${t}ผิดไป`]],
    mood: null,
  }
}

function siding(friend: PlayerId, against: PlayerId, context: SpeechContext): Wording {
  const name = namer(context)
  const { self } = voiceOf(context.speaker)
  const [w, a] = [name(friend), name(against)]
  return {
    groups: [[
      `ฟังทั้งคู่แล้ว ${self}เชื่อ${w}มากกว่า${a}`, `${w}พูดมีน้ำหนักกว่า${a}`, `ถ้าให้เลือก ${self}อยู่ข้าง${w} ไม่ใช่${a}`, `${a}เถียง${w}ไม่ขึ้นหรอก`,
      `${a}ยิ่งเถียง${w}ยิ่งดูน่าสงสัย`, `${w}อย่าไปยอม${a} ${self}อยู่ฝั่งเดียวกัน`, `${a}พอได้แล้ว ${w}พูดถูก`, `ระหว่างสองคนนี้ ${self}ไม่ไว้ใจ${a}มากกว่า${w}`,
    ]],
    mood: null,
  }
}

function disbelief(target: PlayerId, role: ClaimedRole, context: SpeechContext): Wording {
  const t = namer(context)(target)
  const { self } = voiceOf(context.speaker)
  const title = ROLE_NAME[role]
  const lines = [`${self}ไม่เชื่อว่า${t}เป็น${title}จริง`, `${t}บอกว่าเป็น${title} ใครๆ ก็พูดได้`, `${t}อ้างเป็น${title}แบบนี้ มีอะไรยืนยันไหม`, `ระวัง${t}ไว้ อาจปลอมเป็น${title}ก็ได้`, `${title}ตัวจริงเขาไม่พูดแบบ${t}หรอก`]
  const bait = [`${t}บอกว่าเป็นตัวตลกให้เราไม่กล้าโหวตหรือเปล่า`, `หมาป่าก็อ้างเป็นตัวตลกได้ ${t}อย่ามาหลอกกัน`]
  return { groups: [role === 'jester' ? [...bait, ...lines] : lines], mood: null }
}

function ballot(target: PlayerId, reason: Reason, from: PlayerId | null, context: SpeechContext): Wording {
  const name = namer(context)
  const t = name(target)
  const { self } = voiceOf(context.speaker)
  const heads = from === null
    ? [`${self}โหวต${t}`, `โหวต${t}`, `เสียงของ${self}ให้${t}`, `${self}เลือก${t}`]
    : [`${self}เปลี่ยนใจ ย้ายจาก${name(from)}มาโหวต${t}`, `ฟังแล้วขอย้ายโหวตจาก${name(from)}ไปที่${t}`, `ปล่อย${name(from)}ไปก่อน ${self}ย้ายมาโหวต${t}`]
  const points = observations(reason, target, context, 'เขา')
  return { groups: [cross(heads, points)], mood: null, points }
}

function defence(target: PlayerId, reason: Reason, context: SpeechContext): Wording {
  const name = namer(context)
  const { self } = voiceOf(context.speaker)
  const t = name(target)
  if (reason.kind !== 'gut') return { groups: [observations(reason, target, context)], mood: null }
  const plain = [`${self}ว่า${t}ดูจริงใจดี`, `${self}เชื่อ${t}อยู่ ยังไม่เห็นพิรุธตรงไหน`, `${t}ไม่น่าใช่หมาป่า ที่พูดมาก็ฟังขึ้น`, `อย่าเพิ่งโหวต${t}เลย`, `${self}ฟัง${t}แล้วเชื่อได้`, `โหวต${t}ไปน่าจะพลาด`]
  // Being asked something, or being cleared by an inspection, leaves nothing to object to.
  const accuser = context.heard.findLast(
    ({ day, speaker, intent }) =>
      day === context.day && speaker !== context.speaker &&
      (intent.type === 'accuse' || (intent.type === 'claim_result' && intent.isWolf)) && intent.target === target,
  )?.speaker
  if (accuser === undefined) return { groups: [plain], mood: null }
  const who = name(accuser)
  return { groups: [[`${who}ใจเย็นก่อน ${self}ว่า${t}ไม่น่าใช่`, `${self}ไม่เห็นด้วยกับ${who} ${t}ดูจริงใจดี`, `ที่${who}ว่ามา ${self}ว่ายังเอาผิด${t}ไม่ได้`], plain], mood: null }
}

function inspection(intent: Extract<SpeechIntent, { type: 'claim_result' }>, context: SpeechContext): Wording {
  const name = namer(context)
  const { self } = voiceOf(context.speaker)
  const t = name(intent.target)
  const night = nightWord(intent.night, context.day)
  const result = intent.isWolf ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'
  const claims = context.heard.filter((h) => h.intent.type === 'claim_result')
  const report = [`${night}ตรวจ${t}แล้ว ${result}`, `${night}ตรวจ${t}ผลคือ${result}`]
  if (claims.some((h) => h.speaker === context.speaker)) {
    return { groups: [cross([`ในฐานะผู้หยั่งรู้ มีผลอีกคน`, `ผู้หยั่งรู้ขอรายงานเพิ่ม`], report)], mood: null }
  }
  const first = cross([`ขอเปิดตัว ${self}คือผู้หยั่งรู้`, `${self}เป็นผู้หยั่งรู้`, `ปิดต่อไม่ไหวแล้ว ${self}คือผู้หยั่งรู้`], report)
  const rival = claims.at(-1)?.speaker
  if (rival === undefined) return { groups: [first], mood: null }
  return { groups: [cross([`${name(rival)}โกหก ${self}ต่างหากคือผู้หยั่งรู้`, `อย่าเชื่อ${name(rival)} ผู้หยั่งรู้ตัวจริงคือ${self}`], report), first], mood: null }
}

function remark(context: SpeechContext): Wording {
  const { self } = voiceOf(context.speaker)
  const today = context.heard.filter((h) => h.day === context.day)
  const pointed = today.findLast((h) => h.speaker !== context.speaker && (h.intent.type === 'accuse' || h.intent.type === 'question' || h.intent.type === 'press'))
  const general = ['ข้อมูลยังน้อยไป', `${self}ยังชี้ใครไม่ได้`, `${self}ขอดูผลโหวตก่อน`, 'อย่าเพิ่งรีบตัดสินกัน', 'ค่อยๆ ไล่กันทีละคนดีกว่า', `${self}ยังจับอะไรไม่ได้`]
  if (!pointed) return { groups: [[`${self}ขอฟังคนอื่นก่อน`, 'ใครมีเบาะแสก็ว่ามา', `ยังไม่มีอะไรให้จับ ${self}ขอฟังก่อน`], general], mood: 'muse' }
  const who = namer(context)(pointed.speaker)
  return { groups: [[`ที่${who}พูดก็น่าคิด แต่${self}ยังไม่มั่นใจ`, `ฟัง${who}แล้ว ${self}ยังตัดสินใจไม่ได้`, `${self}ขอเก็บที่${who}พูดไปคิดก่อน`], general], mood: 'muse' }
}

function wordingOf(intent: SpeechIntent, context: SpeechContext, rng: Rng): Wording {
  const { self } = voiceOf(context.speaker)
  switch (intent.type) {
    case 'accuse':
      return accusation(intent.target, intent.reason, context, rng)
    case 'question':
      return question(intent.target, intent.reason, context)
    case 'defend':
      return defence(intent.target, intent.reason, context)
    case 'deny':
      return denial(intent.accuser, context)
    case 'claim_role': {
      const role = ROLE_NAME[intent.role]
      if (intent.role === 'jester') {
        return { groups: [[`อยากโหวต${self}ก็เอาเลย ${self}เป็นตัวตลก`, `${self}คือตัวตลก โหวต${self}ก็เข้าทาง${self}พอดี`, `เตือนไว้ก่อน ${self}เป็นตัวตลก โหวตมาเกมจบทันที`, `${self}เป็นตัวตลก รุมกันขนาดนี้${self}ยิ่งชอบ`]], mood: null }
      }
      return { groups: [[`หยุดรุม${self}ได้แล้ว ${self}เป็น${role}`, `โหวต${self}ไปจะเสียใจ ${self}คือ${role}`, `ยอมบอกก็ได้ ${self}เป็น${role}`, `ขอเปิดตัว ${self}คือ${role}`]], mood: null }
    }
    case 'claim_result':
      return inspection(intent, context)
    case 'claim_guard': {
      const night = nightWord(intent.night, context.day)
      const saved = intent.target === context.speaker ? 'ตัวเอง' : namer(context)(intent.target)
      return { groups: [[`${self}คือบอดี้การ์ด ${night}กัน${saved}ไว้สำเร็จ`, `ที่${night}ไม่มีคนตาย เพราะ${self}เป็นบอดี้การ์ดแล้วกัน${saved}ไว้`]], mood: null }
    }
    case 'remark':
      return remark(context)
    case 'press':
      return pressing(intent.target, intent.reason, context)
    case 'accept':
      return acceptance(intent.target, context)
    case 'side':
      return siding(intent.with, intent.against, context)
    case 'dispute':
      return disbelief(intent.target, intent.role, context)
    case 'vote':
      return ballot(intent.target, intent.reason, intent.from, context)
  }
}
