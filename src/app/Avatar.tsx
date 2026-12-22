import type { ReactNode } from 'react'
import type { PlayerId } from '../engine/types.ts'

/** One emblem per character, drawn from what the name means. */
const EMBLEMS: readonly ReactNode[] = [
  // ต้นกล้า: seedling
  <path key="0" d="M16 25V15M16 17C16 11 11 9 7 9c0 5 3 8 9 8Zm0-2c0-5 4-7 9-7 0 5-3 8-9 8" />,
  // มะลิ: jasmine
  <g key="1"><circle cx="16" cy="16" r="2.500" /><path d="M16 13.500c-3-3-2-7 0-8 2 1 3 5 0 8Zm2.500 2c1-4 5-5 7-4 0 2-3 5-7 4Zm-1 2.500c4 1 5 5 4 7-2 0-5-3-4-7Zm-3 0c1 4-2 7-4 7-1-2 0-6 4-7Zm-1-2.500c-4 1-7-2-7-4 2-1 6 0 7 4Z" /></g>,
  // ภูผา: cliff
  <path key="2" d="M6 25 11 9h7l2 6h4l3 10ZM11 9l3 8-2 8M20 15l-1 10" />,
  // ใบเตย: pandan leaves
  <path key="3" d="M16 26C15 18 16 11 16 5c2 6 2 13 0 21Zm0 0C12 21 8 17 6 11c6 3 9 8 10 15Zm0 0c4-5 8-9 10-15-6 3-9 8-10 15Z" />,
  // ขุนเขา: twin peaks
  <path key="4" d="M4 24 12 9l5 9 3-5 8 11ZM9.500 14l2.500 2 2-3" />,
  // ฟ้าใส: clear sky
  <path key="5" d="M8 23h15a4 4 0 0 0 0-8 6.500 6.500 0 0 0-12-2 5 5 0 0 0-3 10ZM22 9V5m4 6 3-2" />,
  // สายลม: wind
  <path key="6" d="M5 13h14a3.500 3.500 0 1 0-3-5M5 18h19a3 3 0 1 1-3 4.500M5 23h9" />,
  // น้ำหวาน: sweet drink
  <path key="7" d="M9 11h14l-2 15H11ZM8 11h16M17 11l3-7h4M10 17h12" />,
]

export function Avatar({ id, out = false }: { id: PlayerId; out?: boolean }) {
  return (
    <svg className="avatar" data-tint={id} data-out={out || undefined} viewBox="0 0 32 32" aria-hidden="true">
      <circle className="avatar-disc" cx="16" cy="16" r="16" />
      <g className="avatar-emblem">{EMBLEMS[id]}</g>
      {out && <path className="avatar-cross" d="M5 27 27 5" />}
    </svg>
  )
}
