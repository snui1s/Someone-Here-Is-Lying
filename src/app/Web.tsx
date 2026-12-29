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
/** A thread begins at the edge of one face and stops short of the other, so its head is never lost against either. */
const FACE = { from: 21, to: 24 }
/** How far a thread swings out, so that there and back run apart. */
const BEND = 30
/** The head grows with the line behind it, or a thick line would swallow it. */
const HEAD = { 1: { long: 10, wide: 9 }, 2: { long: 13, wide: 12 }, 3: { long: 16, wide: 16 } } as const
/** Heads around one face keep at least this far apart, as an angle. */
const APART = 0.5
/** And this far from the name above or below the face. */
const CLEAR = 0.75
const TURN = 2 * Math.PI
/** Which side of a face the name is on: away from the middle, where the threads run. */
const isAbove = ([, y]: Point) => y < MIDDLE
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

const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
/** The point so far from `a` on the way to `b`. */
const along = (a: Point, b: Point, far: number): Point => toward(a, b, far / distance(a, b))

/** The two strands of a friendship run straight from face to face. */
const strandPath = (a: Point, b: Point) => `M${at(along(a, b, FACE.from))} L${at(along(b, a, FACE.from))}`

/** Where a thread from one face to another turns, bent to its own right. */
function bendOf(a: Point, b: Point): Point {
  const half = toward(a, b, 0.5)
  const [dx, dy] = [(b[0] - a[0]) / distance(a, b), (b[1] - a[1]) / distance(a, b)]
  return [half[0] - dy * BEND, half[1] + dx * BEND]
}

/** The angle at which each thread reaches the face it points at, with those around one face spread out enough to be told apart. */
function arrivals(ties: readonly Tie[], seats: readonly Point[]): ReadonlyMap<Tie, number> {
  const angles = new Map<Tie, number>()
  for (const to of new Set(ties.map((tie) => tie.to))) {
    const seat = seats[to]!
    // Counted from the name, where no thread may end, so that the order never wraps round.
    const label = isAbove(seat) ? -Math.PI / 2 : Math.PI / 2
    const turned = (tie: Tie) => {
      const bend = bendOf(seats[tie.from]!, seat)
      const angle = (Math.atan2(bend[1] - seat[1], bend[0] - seat[0]) - label + 2 * TURN) % TURN
      return Math.min(TURN - CLEAR, Math.max(CLEAR, angle))
    }
    const around = ties.filter((tie) => tie.to === to).map((tie) => ({ tie, angle: turned(tie) })).sort((x, y) => x.angle - y.angle)
    const placed = around.map(({ angle }) => angle)
    for (let i = 1; i < placed.length; i++) placed[i] = Math.max(placed[i]!, placed[i - 1]! + APART)
    // What they were pushed along by, on average, is taken back from all of them, as far as the name allows.
    const drift = placed.reduce((sum, angle, i) => sum + angle - around[i]!.angle, 0) / placed.length
    const back = Math.min(placed[0]! - CLEAR, Math.max(drift, placed.at(-1)! - (TURN - CLEAR)))
    around.forEach(({ tie }, i) => angles.set(tie, placed[i]! - back + label))
  }
  return angles
}

/** From one face to another, with a head that points at whoever it is about. */
function arrow(a: Point, b: Point, strength: 1 | 2 | 3, angle: number): { readonly line: string; readonly head: string } {
  const { long, wide } = HEAD[strength]
  const out = (far: number, aside = 0): Point => [b[0] + Math.cos(angle) * far - Math.sin(angle) * aside, b[1] + Math.sin(angle) * far + Math.cos(angle) * aside]
  const neck = FACE.to + long
  const bend = bendOf(a, b)
  return {
    // The line goes a little way into the head, so that no gap shows between them.
    line: `M${at(along(a, bend, FACE.from))} C${at(toward(a, bend, 0.8))} ${at(out(neck + distance(a, b) * 0.25))} ${at(out(neck - long * 0.2))}`,
    head: `M${at(out(FACE.to))} L${at(out(neck, wide / 2))} L${at(out(neck, -wide / 2))}Z`,
  }
}

export function Web({ players, friends, departures, ties }: Props) {
  const [picked, setPicked] = useState<PlayerId | null>(null)
  const name = (id: PlayerId) => players[id]!.name
  const seats = players.map(({ id }) => seatOf(id, players.length))
  const living = players.flatMap(({ id }) => (departures.has(id) ? [] : [id]))
  // Someone who has left still has a story, but only when asked for.
  const all = visibleTies(ties, picked === null || !departures.has(picked) ? living : [...living, picked])
  const shown = picked === null ? strongest(ties, living) : all.filter((t) => t.from === picked || t.to === picked)
  const angles = arrivals(shown, seats)
  const pairs = friends.filter((pair) => picked === null || pair.includes(picked))
  const friendOf = (id: PlayerId) => friends.find((pair) => pair.includes(id))?.find((other) => other !== id)

  return (
    <section className="web">
      <h2>สายใยความสัมพันธ์</h2>
      <p className="web-note">มาจากคำพูดและโหวตที่ทุกคนได้ยิน ไม่ใช่ความคิดจริงของใคร</p>
      <div className="web-board">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          {pairs.map(([a, b]) => (
            <g key={`${a}-${b}`} className="thread" data-kind="friend" data-from={a} data-to={b}>
              <path d={strandPath(seats[a]!, seats[b]!)} />
              <path d={strandPath(seats[a]!, seats[b]!)} />
            </g>
          ))}
          {/* The strongest are drawn last, on top. */}
          {[...shown].reverse().map((tie) => {
            const { kind, strength } = feelingOf(tie)!
            const { line, head } = arrow(seats[tie.from]!, seats[tie.to]!, strength, angles.get(tie)!)
            return (
              <g key={`${tie.from}-${tie.to}`} className="thread" data-kind={kind} data-strength={strength} data-from={tie.from} data-to={tie.to}>
                <path d={line} />
                <path className="tip" d={head} />
              </g>
            )
          })}
        </svg>
        {players.map(({ id }) => (
          <button
            key={id}
            className="web-face"
            type="button"
            data-name={isAbove(seats[id]!) ? 'above' : 'below'}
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
              {kind === 'friend' ? <g className="thread" data-kind="friend"><path d="M1 5h32" /><path d="M1 5h32" /></g> : <g className="thread" data-kind={kind} data-strength="2"><path d="M1 5h24" /><path className="tip" d="M33 5 23 0v10Z" /></g>}
            </svg>
            {kind === 'friend' ? 'เพื่อนกัน' : FEELING[kind]}
          </li>
        ))}
        <li>ลูกศรชี้ไปที่คนที่ถูกพูดถึง</li>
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
