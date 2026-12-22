import type { PlayerId } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Dialog.tsx'
import type { Session, Traits } from './session.ts'

const TRAIT_LABEL: Readonly<Record<keyof Traits, string>> = {
  boldness: 'ความกล้า',
  paranoia: 'ความระแวง',
  talkative: 'ความช่างพูด',
  deceit: 'ความเจ้าเล่ห์',
}
const TRAITS = Object.keys(TRAIT_LABEL) as (keyof Traits)[]

export const moodOf = (stress: number) => (stress < 35 ? 'นิ่ง' : stress < 65 ? 'กดดัน' : 'เครียดจัด')

function Meter({ label, level, note, stress = false }: { label: string; level: number; note?: string; stress?: boolean }) {
  return (
    <li className="meter" data-stress={stress || undefined}>
      <span>{label}</span>
      <span>{note ? `${level}% ${note}` : `${level}%`}</span>
      <span className="meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={level}>
        <span style={{ width: `${level}%` }} />
      </span>
    </li>
  )
}

/** An avatar that opens the player's stats. */
export function ProfileButton({ id, name, out, onOpen }: { id: PlayerId; name: string; out?: boolean; onOpen: (id: PlayerId) => void }) {
  return (
    <button className="profile" type="button" aria-label={`ดูสเตตัสของ ${name}`} onClick={() => onOpen(id)}>
      <Avatar id={id} out={out} />
    </button>
  )
}

interface Props {
  player: Session['players'][number]
  /** In percent, as of what has been shown. */
  stress: number
  /** How the player left, if they did. */
  departure: string | undefined
  onClose: () => void
}

export function StatsDialog({ player: { id, name, traits }, stress, departure, onClose }: Props) {
  return (
    <Dialog title={name} onClose={onClose}>
      <div className="stats">
        <Avatar id={id} out={departure !== undefined} />
        <p>{departure ?? 'ยังอยู่ในเกม'}</p>
        <ul>
          <Meter label="ความเครียด" level={stress} note={moodOf(stress)} stress />
          {TRAITS.map((trait) => (
            <Meter key={trait} label={TRAIT_LABEL[trait]} level={traits[trait]} />
          ))}
        </ul>
        <small>ค่าพวกนี้ไม่ได้มาจากบท ความเครียดเปลี่ยนตามเหตุการณ์ ส่วนนิสัยสุ่มใหม่ทุกเกม</small>
      </div>
      <div className="dialog-actions">
        <button className="button primary" type="button" onClick={onClose}>
          กลับไปดูเกม
        </button>
      </div>
    </Dialog>
  )
}
