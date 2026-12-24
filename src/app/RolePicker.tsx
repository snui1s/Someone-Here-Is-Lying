import type { Role } from '../engine/types.ts'
import { ROLE_LABEL, ROLE_ORDER } from './labels.ts'
import { countRoles, type Session } from './session.ts'

export const rolesIn = (roleCounts: Session['roleCounts']) => ROLE_ORDER.filter((role) => roleCounts[role] > 0)

interface Props {
  label: string
  value: Role | null
  /** Everyone's guesses, to count how often each role is taken. */
  guesses: readonly (Role | null)[]
  roleCounts: Session['roleCounts']
  onChange: (role: Role | null) => void
}

/** The role the viewer has in mind for one player. */
export function RolePicker({ label, value, guesses, roleCounts, onChange }: Props) {
  const placed = countRoles(guesses)
  const roles = rolesIn(roleCounts)
  return (
    <select
      className="role-picker"
      aria-label={label}
      data-set={value !== null || undefined}
      value={value ?? ''}
      onChange={(event) => onChange(roles.find((role) => role === event.target.value) ?? null)}
    >
      <option value="">ยังไม่แน่ใจ</option>
      {roles.map((role) => (
        <option key={role} value={role}>
          {ROLE_LABEL[role]} {placed[role]}/{roleCounts[role]}
        </option>
      ))}
    </select>
  )
}
