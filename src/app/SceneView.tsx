import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Painted, Play } from './scenes.js'

interface Props extends Play {
  painted: Painted
  /** It ends in the dark, which then fades, rather than in the app's own sky. */
  lifts?: boolean
  onSkip: () => void
}

/** Plays a painted scene over the page. A tap goes past it. */
export function SceneView({ painted, lifts = false, again, rate, onCovered, onEnd, onTurn, onSkip }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [isDark, setDark] = useState(false)
  const start = useEffectEvent((on: HTMLElement) =>
    painted.play(on, {
      again,
      rate,
      onTurn,
      onEnd,
      onCovered: () => {
        setDark(true)
        onCovered()
      },
    }),
  )
  useEffect(() => {
    start(host.current!)
    return () => painted.stop()
  }, [painted])
  return <div className="scene" ref={host} data-lifting={(lifts && isDark) || undefined} aria-hidden="true" onClick={onSkip} />
}
