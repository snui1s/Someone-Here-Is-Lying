import { claimedIn, struckBy } from '../brain/facts.ts'
import { pick, type Rng } from '../engine/rng.ts'
import type { PlayerId, PublicGame, SpeechIntent } from '../engine/types.ts'

/*
 * What people say as they leave the game. Only the audience hears the ones who die at night.
 *
 * None of it is a clue. A line is chosen from what everyone at the table could see, so it holds
 * whoever the killer was and whatever the speaker's role is:
 *
 * - Nobody at night says that the killer came for them. The bodyguard may have died for another.
 * - Nobody says who they are, only that they are no wolf, and only once everyone has been told.
 * - "I never thought it would be you" is for people who had not suspected anyone still alive.
 *
 * Lines are whole sentences in each character's own voice, never put together from parts.
 */

export interface LastWords {
  /** Position in the public event log of the moment they left. */
  readonly event: number
  readonly speaker: PlayerId
  /** Null stands where the killer's name was. */
  readonly words: readonly (string | null)[]
}

/** {K} is the killer's name. */
type Lines = readonly string[]

interface Farewell {
  /** Killed at night. */
  readonly night: Lines
  readonly surprised: Lines
  /** Voted out, and no wolf. */
  readonly innocent: Lines
  readonly toldYou: Lines
  /** Voted out, and a wolf. */
  readonly wolf: Lines
  readonly hidden: Lines
  /** Taken along by the cub. */
  readonly dragged: Lines
}

/** By player, in the same order and voice as in voices.ts. */
export const FAREWELLS: readonly Farewell[] = [
  // ต้นกล้า
  {
    surprised: ['ผมไม่คิดเลยว่าจะเป็นคุณ', 'คุณเองเหรอครับ ผมไม่เคยสงสัยคุณเลย', '{K} เองเหรอครับ ผมมองคนผิดมาตลอดเลย'],
    night: ['ใจเย็นๆ ก่อนครับ เราคุยกันได้', 'ขอร้องล่ะครับ ผมยังไม่อยากไป', 'ขอโทษทุกคนด้วยนะครับ ผมช่วยได้แค่นี้'],
    innocent: ['ผมไม่โกรธครับ แต่คราวหน้าดูกันให้ดีๆ กว่านี้นะ', 'เลือกผิดคนแล้วครับ หมาป่ายังนั่งอยู่ในวงนี้', 'ผมอธิบายไม่เก่งเอง ไม่โทษใครหรอกครับ'],
    toldYou: ['ผมบอกแล้วว่าไม่ใช่ผม ทีนี้เชื่อหรือยังครับ', 'บอกแล้วว่าไม่ใช่ผม ไม่น่าใจร้อนกันเลยครับ'],
    wolf: ['ครับ ผมเอง', 'เก่งมากครับ ผมยอมแล้ว'],
    hidden: ['จับได้จนได้นะครับ ผมนึกว่าทำเนียนแล้ว', 'ขอโทษที่หลอกทุกคนนะครับ ผมก็ไม่สบายใจเหมือนกัน'],
    dragged: ['เดี๋ยวสิครับ ผมไม่เกี่ยวด้วยเลยนะ', 'ทำไมต้องลากผมไปด้วยล่ะครับ'],
  },
  // มะลิ calls everyone พี่ but one, who is ป้า, so at night she must use neither.
  {
    surprised: ['หนูไม่คิดเลยว่าจะเป็น{K}', '{K} เองเหรอคะ หนูไม่เคยสงสัยเลย', 'ไม่จริงใช่ไหมคะ หนูไม่คิดว่าจะเป็นคนนี้เลย'],
    night: ['หนูกลัว อย่าทำหนูเลยนะคะ', 'หนูยังอยากเล่นต่ออยู่เลย ฮือออ', 'ใครก็ได้ ช่วยหนูด้วย!'],
    innocent: ['หนูน้อยใจนะคะ แต่ฝากหาหมาป่าให้เจอด้วย', 'ฮือออ พี่ๆ เลือกผิดคนแล้วค่ะ', 'หนูไปก็ได้ค่ะ แต่คราวหน้าอย่าเลือกผิดอีกนะคะ'],
    toldYou: ['หนูบอกแล้วว่าไม่ใช่หนู ทำไมไม่เชื่อกันคะ', 'เห็นไหมคะ หนูบอกแล้วว่าไม่ได้ทำ'],
    wolf: ['ขอโทษนะคะ หนูเป็นหมาป่าจริงๆ', 'หนูยอมแล้วค่ะ อย่าดุหนูนะ'],
    hidden: ['โดนจับได้แล้ว หนูอุตส่าห์ทำตัวน่ารัก', 'หนูนึกว่าจะไม่มีใครดูออกซะอีก'],
    dragged: ['ไม่เอา หนูไม่ไปด้วย!', 'หนูเกี่ยวอะไรด้วยคะเนี่ย'],
  },
  // ภูผา
  {
    surprised: ['ฉันไม่คิดว่าจะเป็นแก', 'แกเองเหรอ ฉันดูแกผิดไป', '{K} เหรอ ไม่เคยนึกถึงเลย'],
    night: ['เออ จะเอาก็เอา ไม่ต้องพูดมาก', 'ฉันไม่กลัวแกหรอก', 'คืนนี้แกได้ไป พรุ่งนี้แกโดนแน่'],
    innocent: ['เลือกผิดคนแล้ว ไปหากันต่อเอง', 'เก่งกันจริงนะ หมาป่ายังนั่งหัวเราะอยู่ในวง', 'เออ ไปก็ไป ขี้เกียจเถียงแล้ว'],
    toldYou: ['บอกแล้วว่าไม่ใช่ฉัน', 'ฉันพูดไปแล้ว ไม่ฟังกันเอง'],
    wolf: ['เออ ฉันเอง', 'จบ ฉันยอม'],
    hidden: ['ดูออกด้วยเหรอ เก่งนี่', 'ฉันก็นิ่งแล้วนะ พลาดตรงไหนวะ'],
    dragged: ['เฮ้ย ลากฉันไปทำไมวะ', 'จะไปก็ไปคนเดียวสิวะ'],
  },
  // ใบเตย
  {
    surprised: ['เอ๊ะ เธอเองเหรอ เราไม่คิดเลยอะ', 'เราไม่คิดว่าจะเป็นเธอเลยน้า ใจร้ายอะ', 'หา {K} เนี่ยนะ เรานึกว่าคนดีซะอีก'],
    night: ['เดี๋ยวๆ เราขอกินขนมให้หมดก่อนได้ไหม', 'เธอเก็บเขี้ยวก่อนได้ไหม เราเสียวอะ', 'งื้อ เราจะมาหลอกเธอทุกคืนเลย คอยดู'],
    innocent: ['ง่ะ เลือกผิดคนแล้ว งอนทุกคนเลย', 'เราไปก็ได้ แต่ขนมเราห้ามใครแตะน้า', 'หมาป่าตัวจริงแอบขำอยู่แน่เลย'],
    toldYou: ['ก็บอกแล้วไงว่าไม่ใช่เรา', 'เห็นไหมล่ะ เราบอกแล้วน้า'],
    wolf: ['แหะๆ เราเองแหละ', 'โอเคๆ ยอมแล้ว บรู๊ววว'],
    hidden: ['ว้า โดนจับได้ซะแล้ว กำลังสนุกเลย', 'เราน่ารักขนาดนี้ยังดูออกกันอีกเหรอ'],
    dragged: ['เอ๊ะ แล้วเราเกี่ยวอะไรด้วยอะ', 'ไม่ไปน้า ปล่อยขาเราเดี๋ยวนี้เลย'],
  },
  // ขุนเขา
  {
    surprised: ['คุณเองเหรอ ไม่อยู่ในรายชื่อที่ผมคิดไว้เลย', 'ผมไม่คิดว่าจะเป็นคุณ ผมพลาดตรงไหนกัน', '{K} เหรอ ผมตัดชื่อนี้ทิ้งไปตั้งแต่แรก'],
    night: ['เสียดาย ผมใกล้จะสรุปได้แล้ว', 'คุณกำจัดผมได้ แต่ลบร่องรอยไม่หมดหรอก', 'ผมคงไม่ได้อยู่ฟังบทสรุปแล้วสินะ'],
    innocent: ['สรุปผิดครับ กลับไปทบทวนกันใหม่', 'ตัดผมออกแล้ว ตัวเลือกก็แคบลง คิดกันดีๆ', 'หมาป่ายังอยู่ในวง อย่ามัวเสียเวลาเถียงกันเอง'],
    toldYou: ['ผมบอกแล้วว่าไม่ใช่ผม คราวหน้าใช้เหตุผลกันหน่อย', 'ก็อย่างที่ผมบอก ไม่ใช่ผม'],
    wolf: ['ถูกต้องครับ ผมเป็นหมาป่า', 'ไม่มีอะไรจะแย้งครับ'],
    hidden: ['ผมวางแผนไว้ดีแล้วแท้ๆ', 'อยากรู้จริงๆ ว่าผมพลาดตรงไหน'],
    dragged: ['เดี๋ยว แบบนี้ไม่มีเหตุผลเลย', 'ลากผมไปแล้วได้อะไรขึ้นมา'],
  },
  // ฟ้าใส
  {
    surprised: ['หา! เธอเองเหรอ เราไม่คิดเลยนะเนี่ย', 'ไม่จริ๊ง เราไม่คิดว่าจะเป็นเธอเลย', 'กรี๊ด {K} เหรอ ใครจะไปคิดล่ะเนี่ย'],
    night: ['ทุกคนตื่นเร็ว! ช่วยด้วย!', 'อย่าเข้ามานะ เราร้องดังนะบอกก่อน', 'โอ๊ย กำลังสนุกอยู่เลย ไม่อยากไปตอนนี้'],
    innocent: ['โอ๊ย ผิดคนแล้วทุกคน ผิดคน!', 'ไม่เป็นไรนะ สู้ๆ กันต่อล่ะทุกคน', 'เสียใจอะ แต่เราจะเชียร์อยู่ข้างสนามนะ'],
    toldYou: ['เห็นไหม! เราบอกแล้วว่าไม่ใช่เรา!', 'โธ่ ก็บอกแล้วไงว่าไม่ใช่เรา'],
    wolf: ['แฮ่! เราเองแหละ หมาป่า!', 'เก่งกันมากเลย ยอมแล้วๆ'],
    hidden: ['อ้าว รู้ได้ไงเนี่ย เรานึกว่าเนียนแล้ว', 'เฮ้อ เก็บความลับมาตั้งนาน อกจะแตกแล้ว'],
    dragged: ['เดี๋ยว! ลากเราไปด้วยทำไมเนี่ย!', 'ไม่เอานะ ใครก็ได้ดึงเราไว้ที!'],
  },
  // สายลม
  {
    surprised: ['อ้าว แกเองเหรอ ไม่คิดเลยว่ะ', 'โห เราไม่เคยคิดว่าจะเป็นแกเลยนะ', '{K} เหรอ เออ เนียนดีว่ะ'],
    night: ['เออ กำลังง่วงพอดี เอาเลย', 'ใจเย็นดิ จะรีบไปไหนวะ', 'ช่างเถอะ เดี๋ยวแกก็โดนจับอยู่ดี'],
    innocent: ['ผิดคนว่ะ แต่ช่างเถอะ', 'ไปนอนละ หาหมาป่ากันต่อเองนะ', 'เอาที่สบายใจเลย แต่หมาป่ายังอยู่นะ'],
    toldYou: ['บอกแล้วว่าไม่ใช่เรา ไม่ฟังเองนะ', 'เห็นปะ เราบอกแล้ว'],
    wolf: ['เออ เราเองแหละ', 'ยอมละ ขี้เกียจหนี'],
    hidden: ['อ้าว จับได้ด้วย นึกว่าเนียนแล้วนะ', 'เหนื่อยว่ะ โกหกมาทั้งเกม'],
    dragged: ['อ้าวเฮ้ย เราก็โดนด้วยเหรอ', 'จะไปทั้งที ทำไมต้องชวนเราด้วยวะ'],
  },
  // น้ำหวาน
  {
    surprised: ['ต๊าย เธอเองเหรอ ฉันไม่คิดเลยนะเนี่ย', 'ฉันไม่คิดว่าจะเป็นเธอ หน้าซื่อเชียวนะ', 'อุ๊ยตาย {K} ตีบทแตกมากย่ะ'],
    night: ['เบาๆ หน่อย ชุดนี้ฉันเพิ่งซื้อมา', 'จำหน้าฉันไว้ให้ดี ฉันจะตามไปหลอกเธอ', 'กล้ามากนะ เธอไม่รอดแน่'],
    innocent: ['ตาถั่วกันทั้งวงจริงๆ', 'เชิญหากันต่อเลยจ้ะ ฉันไม่ช่วยแล้ว', 'เสียของมาก หมาป่าตัวจริงแอบยิ้มอยู่โน่น'],
    toldYou: ['ฉันบอกแล้วว่าไม่ใช่ หูตึงกันจริงๆ', 'เป็นไงล่ะ ฉันบอกแล้วไม่ใช่เหรอ'],
    wolf: ['จ้ะ ฉันเอง มีอะไรไหม', 'สวยขนาดนี้ เป็นหมาป่าก็ไม่แปลกหรอก'],
    hidden: ['แหม ดูออกกันด้วยเหรอ ไม่ธรรมดานี่', 'แสดงมาตั้งนาน น่าจะได้รางวัลสักตัว'],
    dragged: ['ปล่อยนะ อย่ามาจับแขนฉัน', 'จะตายก็ตายไปคนเดียวสิยะ'],
  },
  // ตะวัน
  {
    surprised: ['เฮ้ย น้องเองเหรอ พี่ไม่คิดเลย', 'พี่ไม่คิดว่าจะเป็นน้อง เกมนี้พี่อ่านพลาด', '{K} เหรอ ร้ายไม่เบานี่หว่า'],
    night: ['โอ้โห เล่นแรงนะเรา พี่ยอมรับเลย', 'พี่ไปก่อน ที่เหลือฝากเอาคืนให้พี่ด้วย', 'ขออีกสักยกไม่ได้เหรอวะ'],
    innocent: ['พลาดแล้วน้องๆ เสียตาไปฟรีๆ เลย', 'พี่ออกก่อน ที่เหลือเล่นกันให้ดีๆ ล่ะ', 'อ่านเกมพลาดกันแล้ว หมาป่ายังลอยตัวอยู่เลย'],
    toldYou: ['พี่บอกแล้วว่าไม่ใช่พี่ ไม่ฟังกันเองนะ', 'เป็นไง พี่บอกแล้วไม่เชื่อ'],
    wolf: ['เออ พี่เอง เล่นกันเก่งนี่หว่า', 'พี่ยอมรับ ยกนี้น้องๆ เอาไปเลย'],
    hidden: ['จับพี่ได้ด้วย แสดงว่าพี่สอนมาดี', 'นึกว่าจะไม่มีใครอ่านพี่ออกซะแล้ว'],
    dragged: ['เฮ้ย แบบนี้ไม่แฟร์นี่หว่า', 'เดี๋ยว พี่ยังเล่นไม่จบเลย!'],
  },
  // ข้าวหอม
  {
    surprised: ['โถ หนูเองเหรอ ป้าไม่คิดเลยนะลูก', 'ป้าไม่คิดว่าจะเป็นหนูเลย ป้าใจหายหมดแล้ว', 'คุณพระช่วย {K} เองเหรอลูก'],
    night: ['หนูหิวเหรอลูก ป้าทำกับข้าวให้กินเอาไหม', 'ทำกับคนแก่ลงคอเหรอลูก', 'ป้าอโหสิให้นะลูก แต่พอแค่นี้เถอะ'],
    innocent: ['ป้าไม่โกรธหรอก แต่หมาป่ายังอยู่นะลูก ระวังตัวกันด้วย', 'โถ เลือกป้าซะได้ ดูกันให้ดีๆ กว่านี้นะลูก', 'ป้าไปพักก่อนนะ อย่าลืมล็อกประตูกันล่ะ'],
    toldYou: ['ป้าบอกแล้วว่าไม่ใช่ป้า เด็กพวกนี้ไม่ฟังเลย', 'เห็นไหมลูก ป้าบอกแล้วว่าไม่ได้ทำ'],
    wolf: ['จ้ะ ป้าเอง ป้าขอโทษนะลูก', 'ป้าแก่แล้ว วิ่งหนีไม่ไหวหรอก'],
    hidden: ['ตาไวกันจริงนะ เด็กสมัยนี้', 'ป้าอุตส่าห์ซ่อนเขี้ยวไว้อย่างดี'],
    dragged: ['ว้าย ปล่อยป้านะลูก ป้าเจ็บเข่า', 'จะไปก็ไปสิ ลากคนแก่ไปด้วยทำไม'],
  },
]

/** Asking what someone thinks holds nothing against them. Asking about something they did does. */
const suspectsIn = (intent: SpeechIntent): PlayerId[] => (intent.type === 'question' && intent.reason.kind === 'gut' ? [] : struckBy(intent))
const claimsWolf = (intent: SpeechIntent): boolean => claimedIn(intent) === 'cub' || (intent.type === 'snap' && intent.blurt === 'wolf')

/** Takes only what everyone at the table can see, so no line can depend on the killer or on a role. */
export function lastWordsOf(game: PublicGame, rng: Rng): LastWords[] {
  const all: LastWords[] = []
  const said = new Map<PlayerId, SpeechIntent[]>()
  const gone = new Set<PlayerId>()
  const leave = (event: number, speaker: PlayerId, lines: Lines) => {
    const words = pick(rng, lines).split(/(\{K\})/).filter((part) => part !== '').map((part) => (part === '{K}' ? null : part))
    all.push({ event, speaker, words })
    gone.add(speaker)
  }
  game.events.forEach((event, index) => {
    if (event.type === 'speech') said.set(event.speaker, [...(said.get(event.speaker) ?? []), event.intent])
    if (event.type === 'dawn' && event.died !== null) {
      const { night, surprised } = FAREWELLS[event.died]!
      const suspected = (said.get(event.died) ?? []).flatMap(suspectsIn).some((id) => !gone.has(id))
      leave(index, event.died, suspected ? night : surprised)
    }
    if (event.type === 'vote' && event.eliminated !== null) {
      const { innocent, toldYou, wolf, hidden } = FAREWELLS[event.eliminated]!
      const own = said.get(event.eliminated) ?? []
      const boasted = own.some(claimsWolf)
      if (event.wolf) leave(index, event.eliminated, boasted ? wolf : [...wolf, ...hidden])
      else leave(index, event.eliminated, !boasted && own.some((intent) => intent.type === 'deny') ? [...innocent, ...toldYou] : innocent)
    }
    if (event.type === 'drag') leave(index, event.victim, FAREWELLS[event.victim]!.dragged)
  })
  return all
}
