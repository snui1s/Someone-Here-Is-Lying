import { useState } from 'react'
import type { FriendPair, PlayerId } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import type { Session } from './session.ts'
import { feelingOf, strongest, visibleTies, type Tie } from './ties.ts'

interface Props {
  players: Session['players']
  friends: readonly FriendPair[]
  departures: ReadonlyMap<PlayerId, string>
  /** As of what has been shown. */
  ties: readonly Tie[]
}

const SIZE = 360
const MIDDLE = SIZE / 2
const REACH = 138
/** Threads stop short of the faces. */
const FACE = 25
const RINGS = [0.3, 0.55, 0.8, 1]
/** How many of the strongest ties are put into words when nobody is picked. */
const TOP = 4

const FEELING = { doubt: 'สงสัย', trust: 'ไว้ใจ' } as const
const STRENGTH = { 1: 'นิดหน่อย', 2: 'พอสมควร', 3: 'หนักมาก' } as const

type Point = readonly [x: number, y: number]
const toward = ([ax, ay]: Point, [bx, by]: Point, share: number): Point => [ax + (bx - ax) * share, ay + (by - ay) * share]
const at = (points: Point) => points.map((n) => n.toFixed(1)).join(' ')

const seatOf = (id: PlayerId, count: number): Point => {
  const angle = (id / count) * 2 * Math.PI - Math.PI / 2
  return [MIDDLE + Math.cos(angle) * REACH, MIDDLE + Math.sin(angle) * REACH]
}

/** From one face to another, bent to its own right so that there and back do not overlap. */
function threadPath(a: Point, b: Point, bend: number): string {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const [start, end] = [toward(a, b, FACE / length), toward(b, a, (FACE + 3) / length)]
  const half = toward(a, b, 0.5)
  const control: Point = [half[0] - ((b[1] - a[1]) / length) * bend, half[1] + ((b[0] - a[0]) / length) * bend]
  return `M${at(start)} Q${at(control)} ${at(end)}`
}

/** The empty web behind the threads. */
function Cobweb({ seats }: { seats: readonly Point[] }) {
  const ring = (share: number) => {
    const points = seats.map((seat) => toward([MIDDLE, MIDDLE], seat, share))
    return points.map((p, i) => {
      const next = points[(i + 1) % points.length]!
      return `${i === 0 ? `M${at(p)} ` : ''}Q${at(toward(toward(p, next, 0.5), [MIDDLE, MIDDLE], 0.16))} ${at(next)}`
    }).join(' ')
  }
  return (
    <g className="cobweb">
      {seats.map((seat, id) => <path key={id} d={`M${MIDDLE} ${MIDDLE} L${at(seat)}`} />)}
      {RINGS.map((share) => <path key={share} d={ring(share)} />)}
    </g>
  )
}

export function Web({ players, friends, departures, ties }: Props) {
  const [picked, setPicked] = useState<PlayerId | null>(null)
  const name = (id: PlayerId) => players[id]!.name
  const seats = players.map(({ id }) => seatOf(id, players.length))
  const living = players.flatMap(({ id }) => (departures.has(id) ? [] : [id]))
  // Someone who has left still has a story, but only when asked for.
  const all = visibleTies(ties, picked === null || !departures.has(picked) ? living : [...living, picked])
  const shown = picked === null ? strongest(ties, living) : all.filter((t) => t.from === picked || t.to === picked)
  const pairs = friends.filter((pair) => picked === null || pair.includes(picked))
  const friendOf = (id: PlayerId) => friends.find((pair) => pair.includes(id))?.find((other) => other !== id)

  return (
    <section className="web">
      <h2>ใยความสัมพันธ์</h2>
      <p className="web-note">มาจากคำพูดและโหวตที่ทุกคนได้ยิน ไม่ใช่ความคิดจริงของใคร</p>
      <div className="web-board">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <defs>
            {(['doubt', 'trust'] as const).map((kind) => (
              <marker key={kind} id={`tip-${kind}`} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">
                <path className={`tip-${kind}`} d="M0 0.5 8 4 0 7.5Z" />
              </marker>
            ))}
          </defs>
          <Cobweb seats={seats} />
          {pairs.map(([a, b]) => (
            <g key={`${a}-${b}`} className="thread" data-kind="friend" data-from={a} data-to={b}>
              <path d={threadPath(seats[a]!, seats[b]!, 0)} />
              <path d={threadPath(seats[a]!, seats[b]!, 0)} />
            </g>
          ))}
          {/* The strongest are drawn last, on top. */}
          {[...shown].reverse().map((tie) => {
            const { kind, strength } = feelingOf(tie)!
            return (
              <path
                key={`${tie.from}-${tie.to}`}
                className="thread"
                data-kind={kind}
                data-strength={strength}
                data-from={tie.from}
                data-to={tie.to}
                markerEnd={`url(#tip-${kind})`}
                d={threadPath(seats[tie.from]!, seats[tie.to]!, 18)}
              />
            )
          })}
        </svg>
        {players.map(({ id }) => (
          <button
            key={id}
            className="web-face"
            type="button"
            aria-label={`ดูเส้นของ ${name(id)}`}
            aria-pressed={picked === id}
            style={{ left: `${(seats[id]![0] / SIZE) * 100}%`, top: `${(seats[id]![1] / SIZE) * 100}%` }}
            onClick={() => setPicked(picked === id ? null : id)}
          >
            <Avatar id={id} out={departures.has(id)} />
            <span>{name(id)}</span>
          </button>
        ))}
      </div>
      <ul className="web-key" aria-label="ความหมายของเส้น">
        {(['doubt', 'trust', 'friend'] as const).map((kind) => (
          <li key={kind}>
            <svg viewBox="0 0 34 10" aria-hidden="true">
              {kind === 'friend' ? <g className="thread" data-kind="friend"><path d="M1 5h32" /><path d="M1 5h32" /></g> : <path className="thread" data-kind={kind} data-strength="2" d="M1 5h32" />}
            </svg>
            {kind === 'friend' ? 'เพื่อนกัน' : FEELING[kind]}
          </li>
        ))}
        <li>เส้นหนา = รุนแรง</li>
      </ul>
      <div className="web-detail" aria-live="polite">
        {picked === null ? (
          <>
            <h3>แรงที่สุดตอนนี้</h3>
            {shown.length === 0 ? <p>ยังไม่มีใครว่าใคร เส้นจะขึ้นเมื่อเริ่มคุยกัน</p> : <Ties ties={shown.slice(0, TOP)} name={name} />}
            <p>กดหน้าใครก็ได้เพื่อดูเส้นของคนนั้นทั้งหมด</p>
          </>
        ) : (
          <>
            <h3>{name(picked)}</h3>
            <p>{friendOf(picked) === undefined ? 'ไม่ได้สนิทกับใครมาก่อน' : `เพื่อนกับ${name(friendOf(picked)!)}`}</p>
            {shown.length === 0 ? <p>ยังไม่มีเส้นกับใคร</p> : <Ties ties={shown} name={name} />}
          </>
        )}
      </div>
    </section>
  )
}

function Ties({ ties, name }: { ties: readonly Tie[]; name: (id: PlayerId) => string }) {
  return (
    <ul>
      {ties.map((tie) => {
        const { kind, strength } = feelingOf(tie)!
        return (
          <li key={`${tie.from}-${tie.to}`} data-kind={kind}>
            <b>{name(tie.from)}</b> {FEELING[kind]} <b>{name(tie.to)}</b> <small>{STRENGTH[strength]}</small>
          </li>
        )
      })}
    </ul>
  )
}
