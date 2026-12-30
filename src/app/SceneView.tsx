import { useEffect, useEffectEvent, useRef } from 'react'
import type { Painted, Play } from './scenes.js'

interface Props extends Play {
  painted: Painted
  onSkip: () => void
}

/** Plays a painted scene over the chat. A tap goes past it, as the button for the next message does. */
export function SceneView({ painted, again, rate, onCovered, onEnd, onSkip }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const start = useEffectEvent((on: HTMLElement) => painted.play(on, { again, rate, onCovered, onEnd }))
  useEffect(() => {
    start(host.current!)
    return () => painted.stop()
  }, [painted])
  return <div className="scene" ref={host} aria-hidden="true" onClick={onSkip} />
}
