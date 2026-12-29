import type { PlayerId } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { moodLevel, moodOf, ROLE_LABEL } from './labels.ts'
import type { Notes } from './notes.ts'
import type { Session } from './session.ts'

interface Props {
  players: Session['players']
  departures: ReadonlyMap<PlayerId, string>
  /** In percent, by player, as of the last line shown. */
  stress: readonly number[]
  /** Whose line was shown last. */
  speaker: PlayerId | null
  notes: Notes
  onOpen: (id: PlayerId) => void
}

/** A dot in the colour of their mood. The row spells it out where there is room. */
const StressDot = ({ percent }: { percent: number }) => (
  <i className="stress-dot" data-mood={moodLevel(percent)} role="img" aria-label={`ความเครียด ${percent}% ${moodOf(percent)}`} />
)

/** The members of the group, each with the viewer's note, how they left, and the role the viewer has in mind for them. */
export function Members({ players, departures, stress, speaker, notes, onOpen }: Props) {
  return (
    <ul className="members" aria-label="สมาชิก">
      {players.map(({ id, name }) => {
        const guess = notes.guesses[id]
        const departure = departures.get(id)
        const line = notes.texts[id] ? `โน้ต: ${notes.texts[id]}` : departure
        return (
          <li key={id}>
            <button type="button" data-speaking={id === speaker || undefined} data-out={departure !== undefined || undefined} onClick={() => onOpen(id)}>
              <Avatar id={id} out={departure !== undefined} />
              <b>
                {name}
                {!departure && <StressDot percent={stress[id]!} />}
              </b>{' '}
              {line ? <small>{line}</small> : <span className="mood" aria-hidden="true">{stress[id]}% {moodOf(stress[id]!)}</span>}{' '}
              {guess && <span className="guess">{ROLE_LABEL[guess]}</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
