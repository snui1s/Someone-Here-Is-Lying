import type { PlayerId } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { ROLE_LABEL } from './labels.ts'
import type { Notes } from './notes.ts'
import type { Session } from './session.ts'

interface Props {
  players: Session['players']
  departures: ReadonlyMap<PlayerId, string>
  /** The last line of everyone who has spoken today. */
  lastLines: ReadonlyMap<PlayerId, string>
  /** Whose line was shown last. */
  speaker: PlayerId | null
  notes: Notes
  onOpen: (id: PlayerId) => void
}

/** The members of the group, each with their last word and the role the viewer has in mind for them. */
export function Members({ players, departures, lastLines, speaker, notes, onOpen }: Props) {
  return (
    <ul className="members" aria-label="สมาชิก">
      {players.map(({ id, name }) => {
        const guess = notes.guesses[id]
        const departure = departures.get(id)
        return (
          <li key={id}>
            <button type="button" data-speaking={id === speaker || undefined} data-out={departure !== undefined || undefined} onClick={() => onOpen(id)}>
              <Avatar id={id} out={departure !== undefined} />
              <b>{name}</b> <small>{notes.texts[id] ? `โน้ต: ${notes.texts[id]}` : (departure ?? lastLines.get(id) ?? 'ยังไม่ได้พูด')}</small>{' '}
              {guess && <span className="guess">{ROLE_LABEL[guess]}</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
