import { ROLE_LABEL, ROLE_ORDER, ROLE_POWER } from './labels.ts'
import type { Session } from './session.ts'

export function RoleList({ counts }: { counts: Session['roleCounts'] }) {
  return (
    <dl className="role-list">
      {ROLE_ORDER.filter((role) => counts[role] > 0).map((role) => (
        <div key={role}>
          <dt>
            {ROLE_LABEL[role]} <span className="count">{counts[role]} คน</span>
          </dt>
          <dd>{ROLE_POWER[role]}</dd>
        </div>
      ))}
    </dl>
  )
}
