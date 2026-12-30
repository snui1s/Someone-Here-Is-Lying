import type { CSSProperties } from 'react'

interface Props {
  to: 'night' | 'day'
  /** From the first glow until the sky has cleared, in milliseconds. */
  time: number
  /** Nothing below can be seen now. This follows the drawing rather than a clock, so a slow device never shows the change. */
  onCovered: () => void
  onEnd: () => void
}

/**
 * The sun comes down, turns into the moon and goes back up, or the other way round in the morning.
 * Halfway through it covers everything, so whatever lies below can change unseen.
 */
export const Sky = ({ to, time, onCovered, onEnd }: Props) => (
  <div className="sky" data-to={to} aria-hidden="true" style={{ '--turn': `${time}ms` } as CSSProperties}>
    <i className="halfway" onAnimationEnd={onCovered} />
    <i className="glow" />
    <i className={to === 'night' ? 'stars' : 'dawn'} />
    <div className="orb" onAnimationEnd={({ target, currentTarget }) => target === currentTarget && onEnd()}>
      <i className="halo" />
      <div className="disc">
        <i className="shade" />
      </div>
    </div>
  </div>
)
