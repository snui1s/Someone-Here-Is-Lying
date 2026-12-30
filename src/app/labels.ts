import type { Difficulty, Role, Round, Winner } from '../engine/types.ts'

export const ROLE_ORDER: readonly Role[] = ['wolf', 'cub', 'seer', 'bodyguard', 'jester', 'villager']
/** The roles the viewer has to name. */
export const KEY_ROLES = ROLE_ORDER.filter((role) => role !== 'villager')
export const ROLE_LABEL: Readonly<Record<Role, string>> = {
  wolf: 'หมาป่า',
  cub: 'ลูกหมาป่า',
  seer: 'ผู้หยั่งรู้',
  bodyguard: 'บอดี้การ์ด',
  jester: 'ตัวตลก',
  villager: 'ชาวบ้าน',
}
export const ROLE_POWER: Readonly<Record<Role, string>> = {
  wolf: 'ฆ่าคืนละ 1 คน ถ้ามี 2 ตัวจะรู้จักกันและฆ่ารวมกัน 1 คน ชนะเมื่อหมาป่ามีเท่ากับหรือมากกว่าคนอื่น',
  cub: 'เป็นหมาป่าเต็มตัว ถ้าโดนโหวตออกจะเลือกลากคนตายไปด้วย 1 คน บอดี้การ์ดกันไม่ได้',
  seer: 'ตรวจคืนละ 1 คน รู้แค่ว่าเป็นหมาป่าหรือไม่',
  bodyguard: 'กันคืนละ 1 คน ห้ามซ้ำคนเดิม 2 คืนติด กันสำเร็จครั้งแรกไม่มีใครตาย ครั้งต่อไปตายแทน',
  jester: 'ไม่มีพลัง ชนะเมื่อตัวเองโดนโหวตออก',
  villager: 'ไม่มีพลัง ชนะเมื่อหมาป่าโดนโหวตออกหมด',
}
export const DIFFICULTY_LABEL: Readonly<Record<Difficulty, string>> = { easy: 'ง่าย', normal: 'ปกติ', hard: 'โหด' }
export const DIFFICULTY_NOTE: Readonly<Record<Difficulty, string>> = {
  easy: '8 คน หมาป่า 1 ตัว',
  normal: '10 คน หมาป่า 2 ตัว',
  hard: '10 คน มีลูกหมาป่าลากคนตายได้',
}
export const WINNER_LABEL: Readonly<Record<Winner, string>> = { wolf: 'หมาป่า', village: 'ฝ่ายหมู่บ้าน', jester: 'ตัวตลก' }
export const ROUND_LABEL: Readonly<Record<Round, string>> = {
  intro: 'แนะนำตัว',
  chat: 'คุยกันก่อนคืนแรก',
  1: 'คุยกันรอบแรก',
  2: 'คุยกันรอบสอง',
  clash: 'เถียงกัน',
  ballot: 'ประกาศโหวต',
  rebuttal: 'เถียงก่อนนับคะแนน',
  recount: 'ย้ายโหวต',
}
const MOODS = ['นิ่ง', 'กดดัน', 'เครียดจัด', 'สติแตก'] as const
/** From 0, at ease, to 3, out of control. */
export const moodLevel = (stress: number): 0 | 1 | 2 | 3 => (stress < 35 ? 0 : stress < 65 ? 1 : stress < 100 ? 2 : 3)
export const moodOf = (stress: number) => MOODS[moodLevel(stress)]
