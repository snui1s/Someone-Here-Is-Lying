import { useMemo, useState } from 'react'
import type { FriendPair, PlayerId } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import type { Session } from './session.ts'
import { EDGE, HEAD, isAbove, layThreads, seatOf, SIZE, type Curve, type Point, type Strength, type Thread } from './threads.ts'
import { feelingOf, strongest, visibleTies, type Tie } from './ties.ts'

interface Props {
  players: Session['players']
  friends: readonly FriendPair[]
  departures: ReadonlyMap<PlayerId, string>
  /** As of what has been shown. */
  ties: readonly Tie[]
}

/** How many of the strongest ties are put into words when nobody is picked. */
const TOP = 4

const FEELING = { doubt: 'สงสัย', trust: 'ไว้ใจ' } as const
const STRENGTH = { 1: 'นิดหน่อย', 2: 'พอสมควร', 3: 'หนักมาก' } as const

const at = (point: Point) => point.map((n) => n.toFixed(1)).join(' ')
const pathOf = ({ start, bend, end }: Curve) => `M${at(start)} Q${at(bend)} ${at(end)}`

/** A line with a head that points at whoever it is about. */
function arrow({ start, bend, end }: Curve, seat: Point, strength: Strength): { readonly line: string; readonly head: string } {
  const { long, wide } = HEAD[strength]
  const angle = Math.atan2(bend[1] - seat[1], bend[0] - seat[0])
  const out = (far: number, aside = 0): Point => [seat[0] + Math.cos(angle) * far - Math.sin(angle) * aside, seat[1] + Math.sin(angle) * far + Math.cos(angle) * aside]
  const neck = EDGE.to + long
  return {
    // The line goes a little way into the head, so that no gap shows between them.
    line: `${pathOf({ start, bend, end, points: [] })} L${at(out(neck - long * 0.2))}`,
    head: `M${at(out(EDGE.to))} L${at(out(neck, wide / 2))} L${at(out(neck, -wide / 2))}Z`,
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
  const pairs = friends.filter((pair) => picked === null || pair.includes(picked))
  // Finding every line its way takes a moment, so it is done only when a line has changed.
  const wanted = JSON.stringify([players.length, pairs, shown.map((tie) => ({ from: tie.from, to: tie.to, strength: feelingOf(tie)!.strength }))])
  const laid = useMemo(() => {
    const [count, friendships, threads] = JSON.parse(wanted) as [number, FriendPair[], Thread[]]
    return layThreads(Array.from({ length: count }, (_, id) => seatOf(id, count)), friendships, threads)
  }, [wanted])
  const friendOf = (id: PlayerId) => friends.find((pair) => pair.includes(id))?.find((other) => other !== id)

  return (
    <section className="web">
      <h2>สายใยความสัมพันธ์</h2>
      <p className="web-note">มาจากคำพูดและโหวตที่ทุกคนได้ยิน ไม่ใช่ความคิดจริงของใคร</p>
      <div className="web-board">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          {pairs.map(([a, b], i) => (
            <g key={`${a}-${b}`} className="thread" data-kind="friend" data-from={a} data-to={b}>
              <path d={pathOf(laid.strands[i]!)} />
              <path d={pathOf(laid.strands[i]!)} />
            </g>
          ))}
          {/* The strongest are drawn last, on top. */}
          {shown.map((tie, i) => ({ tie, curve: laid.threads[i]! })).reverse().map(({ tie, curve }) => {
            const { kind, strength } = feelingOf(tie)!
            const { line, head } = arrow(curve, seats[tie.to]!, strength)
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
