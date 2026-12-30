import type { Role } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Dialog.tsx'
import { moodOf, ROLE_LABEL, ROLE_ORDER } from './labels.ts'
import type { Notes } from './notes.ts'
import { Record as Spoken } from './Record.tsx'
import { countRoles, type FeedItem, type Session, type Traits } from './session.ts'

const TRAIT_LABEL: Readonly<Record<keyof Traits, string>> = {
  boldness: 'กล้า',
  paranoia: 'ระแวง',
  talkative: 'ช่างพูด',
  deceit: 'เจ้าเล่ห์',
  wit: 'ฉลาด',
}
const TRAITS = Object.keys(TRAIT_LABEL) as (keyof Traits)[]

interface Props {
  player: Session['players'][number]
  /** In percent, as of what has been shown. */
  stress: number
  /** The name of their friend, if they came with one. */
  friend: string | undefined
  /** How the player left, if they did. */
  departure: string | undefined
  roleCounts: Session['roleCounts']
  notes: Notes
  /** What has been shown so far. */
  items: readonly FeedItem[]
  players: Session['players']
  onFind: (index: number) => void
  onGuess: (role: Role | null) => void
  onNote: (text: string) => void
  onClose: () => void
}

/** Everything about one member of the group, and what the viewer makes of them. */
export function MemberDialog({ player: { id, name, traits }, stress, friend, departure, roleCounts, notes, items, players, onFind, onGuess, onNote, onClose }: Props) {
  const placed = countRoles(notes.guesses)
  return (
    <Dialog
      title={name}
      picture={<Avatar id={id} out={departure !== undefined} />}
      subtitle={
        <>
          <p>{departure ?? `ความเครียด ${stress}% ${moodOf(stress)}`}</p>
          {friend && <p>เพื่อนกับ{friend}</p>}
        </>
      }
      onClose={onClose}
    >
      <dl className="traits" aria-label="นิสัย">
        {TRAITS.map((trait) => (
          <div key={trait}>
            <dt>{TRAIT_LABEL[trait]}</dt>
            <dd>{traits[trait]}</dd>
          </div>
        ))}
      </dl>
      <div className="role-choice" role="group" aria-label={`บทของ ${name}`}>
        {ROLE_ORDER.filter((role) => roleCounts[role] > 0).map((role) => (
          <button key={role} type="button" aria-pressed={notes.guesses[id] === role} onClick={() => onGuess(notes.guesses[id] === role ? null : role)}>
            {ROLE_LABEL[role]}{' '}
            <small>{role === 'villager' ? 'ไม่ต้องเลือกก็ได้' : `${placed[role]}/${roleCounts[role]}`}</small>
          </button>
        ))}
      </div>
      <label className="note">
        จดพิรุธ
        <textarea rows={2} value={notes.texts[id]} onChange={(event) => onNote(event.target.value)} />
      </label>
      <Spoken id={id} items={items} players={players} onFind={onFind} />
      <button className="button primary" type="button" onClick={onClose}>
        เสร็จ
      </button>
    </Dialog>
  )
}
