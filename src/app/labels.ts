import type { Difficulty, Role, Winner } from '../engine/types.ts'

export const ROLE_ORDER: readonly Role[] = ['wolf', 'cub', 'seer', 'bodyguard', 'jester', 'villager']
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
  easy: '8 คน หมาป่า 1 ตัว มีผู้หยั่งรู้ ตัวตลก และชาวบ้าน',
  normal: '10 คน หมาป่า 2 ตัว เพิ่มบอดี้การ์ด เบาะแสชัดเจน',
  hard: '10 คน มีลูกหมาป่าที่ลากคนตายได้ โกหกเก่งกว่า เบาะแสก้ำกึ่ง',
}
export const WINNER_LABEL: Readonly<Record<Winner, string>> = { wolf: 'หมาป่า', village: 'ฝ่ายหมู่บ้าน', jester: 'ตัวตลก' }
