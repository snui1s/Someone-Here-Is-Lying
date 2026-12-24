import type { PlayerId, Role } from '../engine/types.ts'
import { ROLE_LABEL } from './labels.ts'
import { RolePicker, rolesIn } from './RolePicker.tsx'
import { countRoles, type Session } from './session.ts'
import { ProfileButton, type StatsControls } from './Stats.tsx'

export interface Notes {
  readonly guesses: readonly (Role | null)[]
  readonly texts: readonly string[]
}

interface Props {
  players: Session['players']
  roleCounts: Session['roleCounts']
  departures: ReadonlyMap<PlayerId, string>
  notes: Notes
  complaint: string | null
  onChange: (notes: Notes) => void
  onShowRoles: () => void
  stats: StatsControls
}

const replace = <T,>(list: readonly T[], index: number, value: T) => list.map((old, i) => (i === index ? value : old))

export const withGuess = (notes: Notes, id: PlayerId, role: Role | null): Notes => ({ ...notes, guesses: replace(notes.guesses, id, role) })

export function Notebook({ players, roleCounts, departures, notes, complaint, onChange, onShowRoles, stats }: Props) {
  const placed = countRoles(notes.guesses)
  return (
    <section className="notebook">
      <div className="notebook-head">
        <h2>สมุดจด</h2>
        <button className="button quiet" type="button" onClick={onShowRoles}>
          ดูพลังของแต่ละบท
        </button>
      </div>
      <ul className="tally" aria-label="จำนวนบทที่แปะแล้ว">
        {rolesIn(roleCounts).map((role) => (
          <li key={role} data-state={placed[role] === roleCounts[role] ? 'full' : placed[role] > roleCounts[role] ? 'excess' : 'open'}>
            {ROLE_LABEL[role]} {placed[role]}/{roleCounts[role]}
          </li>
        ))}
      </ul>
      {complaint && (
        <p className="complaint" role="alert">
          {complaint}
        </p>
      )}
      <ul className="suspects" aria-label="สถานะผู้เล่น">
        {players.map(({ id, name }) => {
          const departure = departures.get(id)
          return (
            <li key={id} data-out={departure !== undefined || undefined}>
              <ProfileButton id={id} name={name} out={departure !== undefined} controls={stats} />
              <div className="suspect-name">
                <b>{name}</b>
                <small className={departure === undefined ? 'unseen' : undefined}>{departure ?? 'ยังอยู่'}</small>
              </div>
              <RolePicker
                label={`บทของ ${name}`}
                value={notes.guesses[id] ?? null}
                guesses={notes.guesses}
                roleCounts={roleCounts}
                onChange={(role) => onChange(withGuess(notes, id, role))}
              />
              <textarea
                aria-label={`โน้ตเรื่อง ${name}`}
                placeholder="จดพิรุธ"
                rows={1}
                value={notes.texts[id]}
                onChange={(event) => onChange({ ...notes, texts: replace(notes.texts, id, event.target.value) })}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
