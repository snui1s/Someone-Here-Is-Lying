import type { Difficulty, Role, Winner } from '../engine/types.ts'

export const ROLE_ORDER: readonly Role[] = ['wolf', 'seer', 'bodyguard', 'jester', 'villager']
export const ROLE_LABEL: Readonly<Record<Role, string>> = {
  wolf: 'หมาป่า',
  seer: 'ผู้หยั่งรู้',
  bodyguard: 'บอดี้การ์ด',
  jester: 'ตัวตลก',
  villager: 'ชาวบ้าน',
}
export const ROLE_POWER: Readonly<Record<Role, string>> = {
  wolf: 'ฆ่าคืนละ 1 คน ชนะเมื่อรอดถึง 2 คนสุดท้าย',
  seer: 'ตรวจคืนละ 1 คน รู้แค่ว่าเป็นหมาป่าหรือไม่',
  bodyguard: 'กันคืนละ 1 คน ห้ามซ้ำคนเดิม 2 คืนติด กันสำเร็จครั้งแรกไม่มีใครตาย ครั้งต่อไปตายแทน',
  jester: 'ไม่มีพลัง ชนะเมื่อตัวเองโดนโหวตออก',
  villager: 'ไม่มีพลัง ชนะเมื่อหมาป่าโดนโหวตออก',
}
export const DIFFICULTY_LABEL: Readonly<Record<Difficulty, string>> = { easy: 'ง่าย', normal: 'ปกติ', hard: 'โหด' }
export const DIFFICULTY_NOTE: Readonly<Record<Difficulty, string>> = {
  easy: 'มีหมาป่า ผู้หยั่งรู้ ตัวตลก และชาวบ้าน',
  normal: 'ครบทุกบท เบาะแสชี้ไปทางเดียวชัดเจน',
  hard: 'ครบทุกบท โกหกเก่งกว่า เบาะแสก้ำกึ่ง',
}
export const WINNER_LABEL: Readonly<Record<Winner, string>> = { wolf: 'หมาป่า', village: 'ฝ่ายหมู่บ้าน', jester: 'ตัวตลก' }
