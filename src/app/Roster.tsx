import type { PlayerId, Role } from '../engine/types.ts'
import { ROLE_LABEL } from './labels.ts'
import { rolesIn, type Notes } from './Notebook.tsx'
import { countRoles, type Session } from './session.ts'
import { ProfileButton, type StatsControls } from './Stats.tsx'

interface Props {
  players: Session['players']
  roleCounts: Session['roleCounts']
  departures: ReadonlyMap<PlayerId, string>
  /** Whose line was shown last. */
  speaker: PlayerId | null
  guesses: Notes['guesses']
  onGuess: (id: PlayerId, role: Role | null) => void
  stats: StatsControls
}

/** Everyone at the table, each with the role the viewer has in mind for them. */
export function Roster({ players, roleCounts, departures, speaker, guesses, onGuess, stats }: Props) {
  const placed = countRoles(guesses)
  const roles = rolesIn(roleCounts)
  return (
    <ul className="roster" data-size={players.length} aria-label="สถานะผู้เล่น">
      {players.map(({ id, name }) => {
        const guess = guesses[id] ?? null
        return (
          <li key={id} data-out={departures.has(id) || undefined} data-speaking={id === speaker || undefined}>
            <ProfileButton id={id} name={name} out={departures.has(id)} controls={stats} />
            <div className="pick">
              <span className="name">{name}</span>
              <span className="chip" data-set={guess !== null || undefined}>
                {guess ? ROLE_LABEL[guess] : 'เดาบท'}
              </span>
              {/* Lies unseen over the name and chip, which gives a small label a full-size target. */}
              <select
                aria-label={`เดาบทของ ${name}`}
                value={guess ?? ''}
                onChange={(event) => onGuess(id, roles.find((r) => r === event.target.value) ?? null)}
              >
                <option value="">ยังไม่แน่ใจ</option>
                {roles.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABEL[role]} {placed[role]}/{roleCounts[role]}
                  </option>
                ))}
              </select>
            </div>
            <span className="unseen">{departures.get(id) ?? 'ยังอยู่'}</span>
          </li>
        )
      })}
    </ul>
  )
}
