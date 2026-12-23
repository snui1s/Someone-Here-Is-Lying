import type { PlayerId, Role } from '../engine/types.ts'
import { ROLE_LABEL, ROLE_ORDER } from './labels.ts'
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

export const rolesIn = (roleCounts: Session['roleCounts']) => ROLE_ORDER.filter((role) => roleCounts[role] > 0)

const replace = <T,>(list: readonly T[], index: number, value: T) => list.map((old, i) => (i === index ? value : old))

export const withGuess = (notes: Notes, id: PlayerId, role: Role | null): Notes => ({ ...notes, guesses: replace(notes.guesses, id, role) })

export function Notebook({ players, roleCounts, departures, notes, complaint, onChange, onShowRoles, stats }: Props) {
  const placed = countRoles(notes.guesses)
  const roles = rolesIn(roleCounts)
  return (
    <section className="notebook">
      <div className="notebook-head">
        <h2>สมุดจด</h2>
        <button className="button" type="button" onClick={onShowRoles}>
          ดูพลังของแต่ละบท
        </button>
      </div>
      <ul className="tally" aria-label="จำนวนบทที่แปะแล้ว">
        {roles.map((role) => (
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
      <ul className="suspects">
        {players.map(({ id, name }) => (
          <li key={id}>
            <ProfileButton id={id} name={name} out={departures.has(id)} controls={stats} />
            <div className="suspect-name">
              <b>{name}</b>
              <small>{departures.get(id) ?? 'ยังอยู่'}</small>
            </div>
            <select
              aria-label={`บทของ ${name}`}
              value={notes.guesses[id] ?? ''}
              onChange={(event) => onChange(withGuess(notes, id, roles.find((r) => r === event.target.value) ?? null))}
            >
              <option value="">ยังไม่แน่ใจ</option>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABEL[role]}
                </option>
              ))}
            </select>
            <textarea
              aria-label={`โน้ตเรื่อง ${name}`}
              placeholder="จดพิรุธ"
              rows={1}
              value={notes.texts[id]}
              onChange={(event) => onChange({ ...notes, texts: replace(notes.texts, id, event.target.value) })}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
