import type { ReactNode } from 'react'
import type { PlayerId } from '../engine/types.ts'

const SHOULDERS = 'M5 50c0-8 5-11 14-13h10c9 2 14 5 14 13Z'

/** Skin from the neck up. Hair behind the head goes before it, everything else after. */
const Skin = ({ tone, shade }: { tone: string; shade: string }) => (
  <>
    <path fill={tone} d="M20 28h8v9a4 4 0 0 1-8 0Z" />
    <path fill={shade} d="M20 31c2.5 2 5.5 2 8 0v2.5c-2.5 1.8-5.5 1.8-8 0Z" />
    <path fill={tone} d="M15 20c0-7 4-11 9-11s9 4 9 11c0 8-4 13.5-9 13.5S15 28 15 20Z" />
  </>
)
const Line = ({ d }: { d: string }) => <path d={d} fill="none" stroke="#6b3a2e" strokeWidth="1.3" strokeLinecap="round" />
const Mole = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r="0.75" fill="#4a2a20" />

/** Head and shoulders of each character, without eyes or nose. Clothes and mouth carry the temper. */
const PORTRAITS: readonly ReactNode[] = [
  // ต้นกล้า: polite. Neat side parting, buttoned collar under a green jumper
  <g key="0">
    <Skin tone="#efc7a0" shade="#dba980" />
    <path fill="#4f8a5b" d={SHOULDERS} />
    <path fill="#fdfdf8" d="m18.5 35.5 5.5 7 5.5-7 2.5 2.5-5 7.5-3-3-3 3-5-7.5Z" />
    <path fill="#3a2a22" d="M14.5 21C13 11 18 6.5 25 6.5c6.5 0 10 5 8.5 14.5-1-3.5-2-5.5-3.5-7-4 1.5-8 1-11-1.5-2 2-3.5 4.5-4.5 8.5Z" />
    <Line d="M22 28.5c1.3.7 2.7.7 4 0" />
  </g>,
  // มะลิ: the youngest. Fringe, two plaits, a jasmine clip and a round collar
  <g key="1">
    <path fill="#5b3a29" d="M13 20c0-9 5-13.5 11-13.5S35 11 35 20c0 5 .5 8 2 12 .8 3-.5 7-3 8-2-2-2.5-6-2-10H16c.5 4 0 8-2 10-2.5-1-3.8-5-3-8 1.5-4 2-7 2-12Z" />
    <Skin tone="#fbdfcb" shade="#efc3ab" />
    <path fill="#f6b7a8" d={SHOULDERS} />
    <path fill="#fffaf2" d="M17 36.5c2 1 4.5 1.5 7 1.5s5-.5 7-1.5c2 2 1.5 5-1.5 6-2.5.5-4.5-.5-5.5-2.5-1 2-3 3-5.5 2.5-3-1-3.5-4-1.5-6Z" />
    <path fill="#5b3a29" d="M14.5 20C14 11 18.5 7.5 24 7.5S34 11 33.5 20c-1.5-1.5-2-3-2.5-4.5H17c-.5 1.5-1 3-2.5 4.5Z" />
    <path fill="#e8705f" d="M11 34.5h4.5V37H11Zm21.5 0H37V37h-4.5Z" />
    <g fill="#fff"><circle cx="32" cy="11" r="1.5" /><circle cx="34.5" cy="12.5" r="1.5" /><circle cx="33.6" cy="15.2" r="1.5" /><circle cx="30.7" cy="15.2" r="1.5" /><circle cx="29.7" cy="12.5" r="1.5" /></g>
    <circle cx="32.1" cy="13.3" r="1.2" fill="#f4c542" />
    <path fill="#e88a8a" d="M22 27.8c.8-.7 1.4-.7 2-.2.6-.5 1.2-.5 2 .2-.5 1.6-1.2 2.2-2 2.2s-1.5-.6-2-2.2Z" />
  </g>,
  // ภูผา: blunt. Cropped hair, stubble, a flat mouth and a leather jacket
  <g key="2">
    <Skin tone="#a86b43" shade="#8d5532" />
    <path fill="#7f4c2d" d="M15.3 23c1 7.5 4.2 10.5 8.7 10.5s7.7-3 8.7-10.5c-1 2-2 2.8-3.2 3-3.5-.9-7.5-.9-11 0-1.2-.2-2.2-1-3.2-3Z" />
    <path fill="#2c2f33" d={SHOULDERS} />
    <path fill="#e9e4d8" d="m19.5 36.5 4.5 4 4.5-4 1 13.5h-11Z" />
    <path fill="#45494f" d="m18.5 35.5-5 4 5.5 4-1.5 6.5h2.5l1.5-10Zm11 0 5 4-5.5 4 1.5 6.5H28l-1.5-10Z" />
    <path fill="#1d1a19" d="M14.7 19C13.5 11 18 7.5 24 7.5S34.5 11 33.3 19c-.8-2-1.3-3.5-1.5-5.5-5-1.7-10.6-1.7-15.6 0-.2 2-.7 3.5-1.5 5.5Z" />
    <path fill="none" stroke="#3f2114" strokeWidth="1.5" strokeLinecap="round" d="M21 29h6" />
  </g>,
  // ใบเตย: playful. Two buns, a grin, a mole under the lip and a striped tee
  <g key="3">
    <circle cx="14.5" cy="9.5" r="5" fill="#33241f" />
    <circle cx="33.5" cy="9.5" r="5" fill="#33241f" />
    <Skin tone="#e5ae85" shade="#cf9268" />
    <path fill="#f6d04d" d={SHOULDERS} />
    <path fill="none" stroke="#fff8dc" strokeWidth="2" d="M7 43.5c11 3 23 3 34 0" />
    <path fill="#e5ae85" d="M19 36.5c1 3 3 4 5 4s4-1 5-4Z" />
    <path fill="#33241f" d="M14.5 21C13.5 11.5 18 7 24 7s10.5 4.5 9.5 14c-1.5-3-3.5-6-9.5-10-6 4-8 7-9.5 10Z" />
    <path fill="#c94f56" d="M20 26.5c2.7.8 5.3.8 8 0-.3 3.3-1.7 5-4 5s-3.7-1.7-4-5Z" />
    <path fill="#fff" d="M21 27.2c2 .5 4 .5 6 0l-.3 1.1c-1.8.4-3.6.4-5.4 0Z" />
    <Mole x={28.7} y={30.7} />
  </g>,
  // ขุนเขา: methodical. Swept-back hair, a level mouth, roll-neck and blazer
  <g key="4">
    <Skin tone="#f4d3b5" shade="#e2b592" />
    <path fill="#33405e" d={SHOULDERS} />
    <path fill="#d9dce6" d="M19 33.5h10l2 5-7 11.5-7-11.5Z" />
    <path fill="#c3c8d6" d="M19 33.5h10v3c-3 1.3-7 1.3-10 0Z" />
    <path fill="#28324b" d="m17 36.5 7 13.5h-6l-4.5-8Zm14 0L24 50h6l4.5-8Z" />
    <path fill="#2a2a30" d="M14.7 21C13 13 15 6 25 6c7 0 10 5 8.3 15-.8-3-1.3-5-2.3-7.5-4.5-2-9.5-2-14 0-1 2.5-1.5 4.5-2.3 7.5Z" />
    <path fill="none" stroke="#4a4a54" strokeWidth=".8" strokeLinecap="round" d="M19 11c2-2 5-3 8-2.5M22 12c2-1.3 4.5-1.8 7-1" />
    <Line d="M21.7 28.5h4.6" />
  </g>,
  // ฟ้าใส: cheerful. Big curls, a hairband, the widest smile and a bright hoodie
  <g key="5">
    <path fill="#8a4b2a" d="M24 5c9 0 13 5 12.5 12 3 3 3 7 1 9 1.5 4-1 8-5 8h-17c-4 0-6.5-4-5-8-2-2-2-6 1-9C11 10 15 5 24 5Z" />
    <Skin tone="#d99a6c" shade="#c17f50" />
    <path fill="#f0803c" d={SHOULDERS} />
    <path fill="#d96a28" d="M16 37.5c2-2 4-2.5 5-2.5 0 3 1 5 3 6.5 2-1.5 3-3.5 3-6.5 1 0 3 .5 5 2.5-1 4-4 6.5-8 6.5s-7-2.5-8-6.5Z" />
    <path fill="none" stroke="#fff3e6" strokeWidth="1.2" strokeLinecap="round" d="M21 43v4M27 43v4" />
    <path fill="#8a4b2a" d="M14.5 20.5C14 11.5 18.5 7.5 24 7.5s10 4 9.5 13c-2-1.5-3-3.5-3.5-6-4 1-8 1-12 0-.5 2.5-1.5 4.5-3.5 6Z" />
    <path fill="none" stroke="#ffe08a" strokeWidth="2.2" d="M14.8 13.5c4-4.5 14.4-4.5 18.4 0" />
    <path fill="#c4434c" d="M19 25.8c3.3 1 6.7 1 10 0-.2 4-2 6-5 6s-4.8-2-5-6Z" />
    <path fill="#fff" d="M20 26.6c2.7.6 5.3.6 8 0l-.4 1.5c-2.4.5-4.8.5-7.2 0Z" />
  </g>,
  // สายลม: laid back. Tousled hair, a goatee, a crooked smile, a cheek mole and an open holiday shirt
  <g key="6">
    <path fill="#6d5138" d="M13 19C11.5 10 17 5 24.5 5S36.5 10 35 19l1.2 4-2.7.5.3 3-3-1h-13.6l-3 1.5.2-3.5-2.9-.5Z" />
    <Skin tone="#cf9464" shade="#b77b4b" />
    <path fill="#8d6443" d="M21.5 31c1.5-.8 3.5-.8 5 0-.3 2-1.2 3-2.5 3s-2.2-1-2.5-3Z" />
    <path fill="#2f8f8a" d={SHOULDERS} />
    <path fill="#fbfaf5" d="M19 36.5c1.5 2.5 3 3.5 5 3.5s3.5-1 5-3.5l1.5 13.5h-13Z" />
    <g fill="#f9d56e"><circle cx="11.5" cy="43" r="1.7" /><circle cx="36.5" cy="42.5" r="1.7" /><circle cx="15" cy="47.5" r="1.4" /><circle cx="33.5" cy="47" r="1.4" /></g>
    <path fill="#6d5138" d="M14 20.5C11 11 17 5.5 22 6.5 23 4.5 27 4 28.5 6c5.5.5 8 6 5.5 14.5-.8-2.5-1.5-4-2.5-5.5l-1 2-2.5-3-1.5 2.5-3-3-2 3-1.5-2-2 3-1-1.5c-1 1.5-2 3-3 4.5Z" />
    <Line d="M21 28.2c2 1.5 4.5 1.3 6.3-.9" />
    <Mole x={29.3} y={24.5} />
  </g>,
  // น้ำหวาน: sharp-tongued. Sleek long hair, red lips, a beauty spot, pearls and a black dress
  <g key="7">
    <path fill="#17151c" d="M12.5 20C12.5 10.5 17 6 24 6s11.5 4.5 11.5 14l1 20h-25Z" />
    <Skin tone="#f8d8c4" shade="#e9bca3" />
    <path fill="#f8d8c4" d={SHOULDERS} />
    <path fill="#2a1f2e" d="M5 50c0-4 1.5-7 4.5-9 4 3.5 9 5 14.5 5s10.5-1.5 14.5-5c3 2 4.5 5 4.5 9Z" />
    <path fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeDasharray=".1 2.3" d="M18 36.5c2.5 4 9.5 4 12 0" />
    <path fill="#17151c" d="M14.5 24C12.5 12 17 7 24.5 7 32 7 35.5 12 33.5 24c-1-5-4-9.5-12.5-13-1.5 5-4 9-6.5 13Z" />
    <path fill="#c21f3a" d="M20.7 28c1.2-1.2 2.3-1.6 3.3-.8 1-.8 2.1-.4 3.3.8-1 2-2.1 2.8-3.3 2.8S21.7 30 20.7 28Z" />
    <path fill="none" stroke="#8e1229" strokeWidth=".6" strokeLinecap="round" d="M21 28.1c2 .5 4 .5 6 0" />
    <Mole x={28.9} y={25.8} />
  </g>,
  // ตะวัน: plays to win. Spiky bleached hair, a sweatband, a confident grin and a jersey
  <g key="8">
    <Skin tone="#c98a57" shade="#b07240" />
    <path fill="#c8372d" d={SHOULDERS} />
    <path fill="#fff" d="M18.5 35.5 24 43l5.5-7.5 1.7.6L24 46.5 16.8 36.1Z" />
    <path fill="none" stroke="#fff" strokeWidth="1.6" d="M9.5 41.5 11 50M38.5 41.5 37 50" />
    <path fill="#e9c66b" d="M14.5 17 12.5 11l3.7 1.5L16 7l4 3 1.5-5 3 4 3-4.5 1 5 4-2-.5 5 3.5-.5-2.5 5Z" />
    <path fill="#2b4c9b" d="M14.8 14.5c6-2 12.4-2 18.4 0l.2 3.2c-6-1.9-12.8-1.9-18.8 0Z" />
    <path fill="#8f3a2f" d="M20.5 27c2.6.9 5.2.7 7.8-.6-.3 3-1.7 4.6-3.9 4.6s-3.6-1.4-3.9-4Z" />
    <path fill="#fff" d="M21.3 27.7c2.1.6 4.2.4 6.3-.5l-.4 1.2c-1.9.7-3.7.8-5.6.4Z" />
  </g>,
  // ข้าวหอม: everyone's aunt. Grey bun, earrings, warm lips, a chin mole and a knitted cardigan
  <g key="9">
    <circle cx="24" cy="6.5" r="4.5" fill="#8c8790" />
    <Skin tone="#f0c9a8" shade="#dcae89" />
    <path fill="#7a4b7d" d={SHOULDERS} />
    <path fill="#fbeedd" d="M18.5 36c1.5 3 3.5 4.5 5.5 4.5s4-1.5 5.5-4.5l1 14h-13Z" />
    <g fill="#e2726b"><circle cx="21.5" cy="44" r="1" /><circle cx="26" cy="46" r="1" /><circle cx="24.5" cy="42.3" r=".8" /></g>
    <path fill="none" stroke="#613863" strokeWidth="1" d="M11 42v8M37 42v8" />
    <path fill="#8c8790" d="M14.5 21C12.5 11.5 17.5 7.5 24 7.5S35.5 11.5 33.5 21c-.8-5-3-8-9.5-10-6.5 2-8.7 5-9.5 10Z" />
    <circle cx="14.7" cy="25" r="1.1" fill="#f4c542" />
    <circle cx="33.3" cy="25" r="1.1" fill="#f4c542" />
    <path fill="#b8434f" d="M20.5 27.7c1.2-.9 2.3-1.1 3.5-.5 1.2-.6 2.3-.4 3.5.5-.9 2-2 2.9-3.5 2.9s-2.6-.9-3.5-2.9Z" />
    <Mole x={21} y={32} />
  </g>,
]

export function Avatar({ id, out = false }: { id: PlayerId; out?: boolean }) {
  return (
    <svg className="avatar" data-tint={id} data-out={out || undefined} viewBox="1 3 46 46" aria-hidden="true">
      <g className="avatar-person">{PORTRAITS[id]}</g>
      {out && <path className="avatar-cross" d="M6 44 42 8" />}
    </svg>
  )
}
