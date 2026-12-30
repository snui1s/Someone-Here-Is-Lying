import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Painted, Play } from './scenes.js'

interface Props extends Play {
  painted: Painted
  /** Starts what is heard with it, and returns how to end that early. */
  onSound: () => () => void
  /** It ends in the dark, which then fades, rather than in the app's own sky. */
  lifts?: boolean
  onSkip: () => void
}

/** Plays a painted scene over the page. A tap goes past it. */
export function SceneView({ painted, lifts = false, again, rate, onCovered, onEnd, onTurn, onSkip, onSound }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [isDark, setDark] = useState(false)
  /** Played to the end, so that the last bell may ring out. */
  const isOver = useRef(false)
  const sound = useEffectEvent(onSound)
  const start = useEffectEvent((on: HTMLElement) =>
    painted.play(on, {
      again,
      rate,
      onTurn,
      onEnd: () => {
        isOver.current = true
        onEnd()
      },
      onCovered: () => {
        setDark(true)
        onCovered()
      },
    }),
  )
  useEffect(() => {
    start(host.current!)
    const endSound = sound()
    return () => {
      painted.stop()
      if (!isOver.current) endSound()
    }
  }, [painted])
  return <div className="scene" ref={host} data-lifting={(lifts && isDark) || undefined} aria-hidden="true" onClick={onSkip} />
}
