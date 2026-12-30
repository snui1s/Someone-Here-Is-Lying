import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import type { Role } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { ROLE_LABEL } from './labels.ts'
import { loadScenes } from './movement.ts'
import type { Truth as TruthScene } from './scene.ts'
import type { Painted } from './scenes.js'
import { SceneView } from './SceneView.tsx'
import { play } from './sound.ts'

interface Props {
  names: readonly string[]
  roles: readonly Role[]
  guess: readonly Role[]
  points: readonly number[]
  onEnd: () => void
}

/** The dullest first, the wolves last. */
const ORDER: readonly Role[] = ['villager', 'jester', 'bodyguard', 'seer', 'cub', 'wolf']
const FIRST = 1000
/** Until the next one turns. Villagers go by quickly, since nothing happens to them. */
const PAUSE = { villager: 170, other: 720 }
/** In seconds: the score follows the shadow, and the drum leads up to the first wolf. */
const SCORE_AFTER = 0.3
const ROLL_LASTS = 0.53
/** The height of a shadow in its own units, with room for one that swells. */
const TALLEST = 2.6

/** Who turns when, in milliseconds. */
export function turnsOf(roles: readonly Role[]): number[] {
  const turns = roles.map(() => 0)
  let at = FIRST
  for (const id of orderOf(roles)) {
    turns[id] = at
    at += roles[id] === 'villager' ? PAUSE.villager : PAUSE.other
  }
  return turns
}
const orderOf = (roles: readonly Role[]) => roles.map((_, id) => id).sort((a, b) => ORDER.indexOf(roles[a]!) - ORDER.indexOf(roles[b]!) || a - b)

/** Where the shadows go: each stands on its own face, all of them equally large. */
function seatsIn(list: HTMLElement): TruthScene['seats'] {
  const places = [...list.children].map((seat) => ({ cell: seat.getBoundingClientRect(), face: seat.querySelector('.avatar')!.getBoundingClientRect() }))
  const size = Math.min(...places.map(({ cell, face }) => Math.min(cell.width / 2.2, (face.top + face.height / 2 - cell.top) / TALLEST)))
  return places.map(({ face }) => ({ x: face.left + face.width / 2, y: face.top + face.height / 2, size }))
}

/** The shadows behind everybody turn into what they were, and the score goes up with every one that was found. It lies over the page with the same answers, so nobody has to watch. */
export function Truth({ names, roles, guess, points, onEnd }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const [painted, setPainted] = useState<Painted | null>(null)
  const [turned, setTurned] = useState(0)
  const [isLifting, setLifting] = useState(false)
  const end = useEffectEvent(onEnd)

  useEffect(() => {
    let isWanted = true
    let made: Painted | null = null
    loadScenes().then(
      ({ paint }) => {
        if (!isWanted) return
        const { clientWidth, clientHeight } = box.current!
        made = paint({ kind: 'truth', forms: roles, turns: turnsOf(roles), seats: seatsIn(list.current!) }, clientWidth, clientHeight, () => isWanted && setPainted(made))
      },
      () => isWanted && end(),
    )
    return () => {
      isWanted = false
      made?.release()
    }
  }, [roles])
  useEffect(() => {
    const skip = (event: KeyboardEvent) => !event.repeat && end()
    const leave = () => end()
    window.addEventListener('keydown', skip)
    window.addEventListener('resize', leave)
    return () => {
      window.removeEventListener('keydown', skip)
      window.removeEventListener('resize', leave)
    }
  }, [])

  const order = orderOf(roles)
  const turnTo = (count: number) => {
    setTurned(count)
    const id = order[count - 1]!
    const next = order[count]
    play(roles[id]!)
    if (points[id]! > 0) play('score', SCORE_AFTER)
    if (next !== undefined && roles[next] === 'wolf' && roles[id] !== 'wolf') play('roll', PAUSE.other / 1000 - ROLL_LASTS)
  }

  const known = new Set(order.slice(0, turned))
  const score = points.reduce((sum, n, id) => (known.has(id) ? sum + n : sum), 0)
  return (
    <div className="truth" ref={box} data-lifting={isLifting || undefined} aria-hidden="true" onClick={onEnd}>
      {painted && <SceneView painted={painted} again={false} rate={1} onSound={() => play('gather')} onTurn={turnTo} onCovered={() => setLifting(true)} onEnd={onEnd} onSkip={onEnd} />}
      <p className="truth-score">
        <span key={score}>{score}</span>
      </p>
      <ol ref={list} style={{ '--half': Math.ceil(names.length / 2) } as CSSProperties}>
        {names.map((name, id) => (
          <li key={id} data-known={known.has(id) || undefined} data-role={roles[id]} data-right={guess[id] === roles[id]}>
            <Avatar id={id} />
            <b>{name}</b>
            <span>{ROLE_LABEL[roles[id]!]}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
