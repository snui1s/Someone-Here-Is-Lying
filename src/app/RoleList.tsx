import { ROLE_LABEL, ROLE_ORDER, ROLE_POWER } from './labels.ts'
import { POINTS } from './score.ts'
import type { Session } from './session.ts'

export function RoleList({ counts, difficulty }: { counts: Session['roleCounts']; difficulty: Session['difficulty'] }) {
  return (
    <dl className="role-list">
      {ROLE_ORDER.filter((role) => counts[role] > 0).map((role) => (
        <div key={role}>
          <dt>
            {ROLE_LABEL[role]} <span className="count">{counts[role]} คน{role !== 'villager' && ` · ${counts[role] > 1 ? 'คนละ ' : ''}${POINTS[difficulty][role]} คะแนน`}</span>
          </dt>
          <dd>{ROLE_POWER[role]}</dd>
        </div>
      ))}
    </dl>
  )
}
