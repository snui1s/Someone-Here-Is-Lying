import type { PlayerId, Vote } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import type { Session } from './session.ts'

interface Props {
  votes: readonly Vote[]
  players: Session['players']
  /** Also says who voted for whom. */
  named?: boolean
}

/** Votes per player, the most first. */
export function Poll({ votes, players, named = false }: Props) {
  const targets = [...new Set(votes.map((v) => v.target))]
    .map((target) => ({ target, voters: votes.filter((v) => v.target === target).map((v) => v.voter) }))
    .sort((a, b) => b.voters.length - a.voters.length)
  const nameOf = (id: PlayerId) => players[id]!.name
  return (
    <ul className="poll">
      {targets.map(({ target, voters }) => (
        <li key={target}>
          <Avatar id={target} />
          <span className="poll-name">{nameOf(target)}</span>
          <strong aria-label={`${voters.length} เสียง`}>{voters.length}</strong>
          <span className="poll-bar" style={{ width: `${(voters.length / votes.length) * 100}%` }} />
          {named && <small>{voters.map(nameOf).join(', ')}</small>}
        </li>
      ))}
    </ul>
  )
}
