import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PlayerId, Role } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { RolePicker } from './RolePicker.tsx'
import type { Session, Traits } from './session.ts'

const TRAIT_LABEL: Readonly<Record<keyof Traits, string>> = {
  boldness: 'ความกล้า',
  paranoia: 'ความระแวง',
  talkative: 'ความช่างพูด',
  deceit: 'ความเจ้าเล่ห์',
  wit: 'ความฉลาด',
}
const TRAITS = Object.keys(TRAIT_LABEL) as (keyof Traits)[]

/** Long enough that passing over a picture shows nothing. */
const SHOW_AFTER = 200
/** Long enough to cross from the picture to the card. */
const HIDE_AFTER = 200
/** Space around the card, in pixels. */
const GAP = 8

export const moodOf = (stress: number) => (stress < 35 ? 'นิ่ง' : stress < 65 ? 'กดดัน' : stress < 100 ? 'เครียดจัด' : 'สติแตก')

interface Opened {
  readonly id: PlayerId
  readonly anchor: HTMLElement
  /** Clicked open, so it stays until a click elsewhere. */
  readonly pinned: boolean
}

export interface StatsControls {
  /** Hovering a picture, or the card itself when `id` is left out. */
  enter(id?: PlayerId, anchor?: HTMLElement): void
  leave(): void
  toggle(id: PlayerId, anchor: HTMLElement): void
}

/** One stats card at a time: shown on hover, kept open by a click. */
export function useStatsCard(): { opened: Opened | null; controls: StatsControls } {
  const [opened, setOpened] = useState<Opened | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const later = useCallback((change: (old: Opened | null) => Opened | null, delay: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpened(change), delay)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  const isOpen = opened !== null
  useEffect(() => {
    if (!isOpen) return
    const close = () => {
      clearTimeout(timer.current)
      setOpened(null)
    }
    const onPointerDown = ({ target }: PointerEvent) => {
      // A picture handles its own click.
      if (!(target instanceof Element && target.closest('.stats-card, .profile'))) close()
    }
    const onKeyDown = ({ key }: KeyboardEvent) => {
      if (key === 'Escape') close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', close)
    }
  }, [isOpen])

  return {
    opened,
    controls: {
      enter(id, anchor) {
        if (id === undefined || !anchor) clearTimeout(timer.current)
        else later((old) => (old?.pinned ? old : { id, anchor, pinned: false }), SHOW_AFTER)
      },
      leave: () => later((old) => (old?.pinned ? old : null), HIDE_AFTER),
      toggle(id, anchor) {
        clearTimeout(timer.current)
        setOpened((old) => (old?.pinned && old.anchor === anchor ? null : { id, anchor, pinned: true }))
      },
    },
  }
}

/** An avatar that shows the player's stats. */
export function ProfileButton({ id, name, out, controls }: { id: PlayerId; name: string; out?: boolean; controls: StatsControls }) {
  return (
    <button
      className="profile"
      type="button"
      aria-label={`ดูสเตตัสของ ${name}`}
      aria-haspopup="dialog"
      onClick={(event) => controls.toggle(id, event.currentTarget)}
      onPointerEnter={(event) => event.pointerType === 'mouse' && controls.enter(id, event.currentTarget)}
      onPointerLeave={(event) => event.pointerType === 'mouse' && controls.leave()}
    >
      <Avatar id={id} out={out} />
    </button>
  )
}

function Meter({ label, level, note, stress = false }: { label: string; level: number; note?: string; stress?: boolean }) {
  return (
    <li className="meter" data-stress={stress || undefined}>
      <span>{label}</span>
      <span>{note ? `${level}% ${note}` : `${level}%`}</span>
      <span className="meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={level}>
        <span style={{ width: `${level}%` }} />
      </span>
    </li>
  )
}

interface CardProps {
  anchor: HTMLElement
  controls: StatsControls
  player: Session['players'][number]
  /** In percent, as of what has been shown. */
  stress: number
  /** The name of their friend, if they came with one. */
  friend: string | undefined
  /** How the player left, if they did. */
  departure: string | undefined
  roleCounts: Session['roleCounts']
  guesses: readonly (Role | null)[]
  onGuess: (id: PlayerId, role: Role | null) => void
}

export function StatsCard({ anchor, controls, player: { id, name, traits }, stress, friend, departure, roleCounts, guesses, onGuess }: CardProps) {
  const ref = useRef<HTMLDivElement>(null)
  // Placed once when it opens. New messages move the picture, but the card stays put to be read.
  useLayoutEffect(() => {
    const card = ref.current!
    const from = anchor.getBoundingClientRect()
    const below = from.bottom + GAP
    const top = below + card.offsetHeight + GAP <= window.innerHeight ? below : from.top - card.offsetHeight - GAP
    // It grows out of the picture, above or below.
    card.style.transformOrigin = top === below ? 'top left' : 'bottom left'
    const furthest = (room: number, size: number) => Math.max(GAP, room - size - GAP)
    card.style.top = `${Math.min(Math.max(GAP, top), furthest(window.innerHeight, card.offsetHeight))}px`
    card.style.left = `${Math.min(Math.max(GAP, from.left), furthest(document.documentElement.clientWidth, card.offsetWidth))}px`
  }, [anchor])

  return (
    <div
      ref={ref}
      className="stats-card"
      role="dialog"
      aria-label={name}
      onPointerEnter={(event) => event.pointerType === 'mouse' && controls.enter()}
      onPointerLeave={(event) => event.pointerType === 'mouse' && controls.leave()}
    >
      <header>
        <Avatar id={id} out={departure !== undefined} />
        <div>
          <b>{name}</b>
          <small>{departure ?? 'ยังอยู่'}</small>
          {friend && <small>เพื่อนกับ{friend}</small>}
        </div>
      </header>
      <RolePicker
        label={`เดาบทของ ${name}`}
        value={guesses[id] ?? null}
        guesses={guesses}
        roleCounts={roleCounts}
        onChange={(role) => onGuess(id, role)}
      />
      <ul>
        <Meter label="ความเครียด" level={stress} note={moodOf(stress)} stress />
        {TRAITS.map((trait) => (
          <Meter key={trait} label={TRAIT_LABEL[trait]} level={traits[trait]} />
        ))}
      </ul>
    </div>
  )
}
