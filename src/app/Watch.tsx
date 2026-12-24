import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from 'react'
import type { PlayerId, Role } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Dialog.tsx'
import { Feed } from './Feed.tsx'
import { DIFFICULTY_LABEL, ROLE_LABEL, ROLE_ORDER } from './labels.ts'
import { Notebook, withGuess, type Notes } from './Notebook.tsx'
import { RoleList } from './RoleList.tsx'
import { saveGame, type SavedGame } from './saved.ts'
import { countRoles, type FeedItem, type Session } from './session.ts'
import { StatsCard, useStatsCard } from './Stats.tsx'
import { Web } from './Web.tsx'

const SPEEDS = [
  { label: 'ช้า', factor: 1.7 },
  { label: 'ปกติ', factor: 1 },
  { label: 'เร็ว', factor: 0.4 },
] as const

/** Long enough to read the item that was just shown. */
function readingTime(item: FeedItem): number {
  if (item.kind === 'speech') return 900 + item.text.length * 28
  if (item.kind === 'whisper') return 1100 + lengthOf(item.words) * 28
  const lastWords = 'lastWords' in item && item.lastWords ? 1500 + lengthOf(item.lastWords) * 28 : 0
  return (item.kind === 'vote' ? 4000 : 1800) + lastWords
}
/** A name behind a bar counts as six letters. */
const lengthOf = (words: readonly (string | null)[]) => words.reduce((sum, word) => sum + (word?.length ?? 6), 0)

/** Which night or day it is, and how many are left to see the next one. */
function momentOf(item: FeedItem, living: number): string {
  if (item.kind === 'over') return `จบแล้ว เหลือ ${living} คน`
  if (item.kind === 'meeting' || item.day === 0) return 'ก่อนเริ่มเกม'
  return `${item.kind === 'whisper' ? 'คืนที่' : 'วันที่'} ${item.day} เหลือ ${living} คน`
}

/** How each player left, counting only what has been shown. */
function departures(shown: readonly FeedItem[]): Map<PlayerId, string> {
  const out = new Map<PlayerId, string>()
  for (const item of shown) {
    if (item.kind === 'dawn' && item.died !== null) out.set(item.died, `ตายคืนที่ ${item.day}`)
    if (item.kind === 'vote' && item.eliminated !== null) out.set(item.eliminated, `โดนโหวตออกวันที่ ${item.day} ${item.guilty ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'}`)
    if (item.kind === 'drag') out.set(item.victim, `โดนลากไปวันที่ ${item.day}`)
  }
  return out
}

function complaintAbout(guesses: Notes['guesses'], roleCounts: Session['roleCounts']): string | null {
  const missing = guesses.filter((guess) => guess === null).length
  if (missing > 0) return `ยังไม่ได้แปะบทอีก ${missing} คน`
  const placed = countRoles(guesses)
  const wrong = ROLE_ORDER.filter((role) => placed[role] !== roleCounts[role]).map((role) => {
    const extra = placed[role] - roleCounts[role]
    return `${ROLE_LABEL[role]} ${extra > 0 ? 'เกิน' : 'ขาด'} ${Math.abs(extra)}`
  })
  return wrong.length > 0 ? `จำนวนบทยังไม่ตรง: ${wrong.join(', ')}` : null
}

/** What is open: the chat, or something beside it on a wide screen and over it on a small one. */
type View = 'chat' | 'notebook' | 'web'
const VIEWS: readonly { readonly id: View; readonly label: string }[] = [
  { id: 'chat', label: 'แชท' },
  { id: 'notebook', label: 'สมุดจด' },
  { id: 'web', label: 'สายใย' },
]

/** How long the three dots show before a message lands, in milliseconds. */
const TYPING_FOR = 700

/** Where the notebook has room beside the chat. The same width is written out in app.css. */
const WIDE = '(min-width: 60rem)'
const onWidth = (changed: () => void) => {
  const query = window.matchMedia?.(WIDE)
  query?.addEventListener('change', changed)
  return () => query?.removeEventListener('change', changed)
}
const useWide = () => useSyncExternalStore(onWidth, () => window.matchMedia?.(WIDE).matches ?? false)

/** Starts the chat where it was before it grew and lets the stylesheet bring it to rest, so the new message pushes the old ones up. */
function rollIn(list: HTMLElement, moved: number) {
  const stillToGo = new DOMMatrixReadOnly(getComputedStyle(list).transform).f
  list.style.transition = 'none'
  list.style.transform = `translateY(${moved + stillToGo}px)`
  // Reading the layout makes the browser take this in as the start.
  list.getBoundingClientRect()
  list.style.transition = ''
  list.style.transform = ''
}

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>
  session: Session
  /** Set when the viewer returns to a game they had open. */
  saved: SavedGame | null
  onLeave: () => void
  onSubmit: (guess: readonly Role[]) => void
}

export function Watch({ headingRef, session, saved, onLeave, onSubmit }: Props) {
  const { feed, players, friends, roleCounts } = session
  const [count, setCount] = useState(saved ? Math.min(saved.count, feed.length) : 1)
  const [playing, setPlaying] = useState(saved === null)
  const [speed, setSpeed] = useState(1)
  const wide = useWide()
  const [view, setView] = useState<View>(wide ? 'notebook' : 'chat')
  const [notes, setNotes] = useState<Notes>(
    saved?.notes ?? { guesses: players.map(() => null), texts: players.map(() => '') },
  )
  const [dialog, setDialog] = useState<'submit' | 'leave' | 'roles' | null>(null)
  const [complaint, setComplaint] = useState<string | null>(null)

  const shown = feed.slice(0, count)
  const over = count === feed.length
  const out = departures(shown)
  const now = shown.at(-1)!
  const { opened, controls: stats } = useStatsCard()
  const running = playing && !over && dialog === null

  const wait = readingTime(now) * SPEEDS[speed]!.factor
  // At high speed the dots would only flicker.
  const typing = running && feed[count]!.kind === 'speech' && wait > 2 * TYPING_FOR

  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => setCount((n) => n + 1), wait)
    return () => clearTimeout(timer)
  }, [running, count, wait])

  useEffect(() => {
    saveGame({ seed: session.seed, difficulty: session.difficulty, count, notes })
  }, [session, count, notes])

  // Follow new messages unless the viewer has scrolled up to reread.
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  /** How much had been shown when the viewer scrolled up. Null while following. */
  const [readTo, setReadTo] = useState<number | null>(null)
  const unread = readTo === null ? 0 : count - readTo
  const follow = () => {
    following.current = true
    setReadTo(null)
  }
  const roll = useRef<HTMLDivElement>(null)
  const rolledTo = useRef(count)
  useLayoutEffect(() => {
    const box = scroller.current!
    if (!following.current) return
    const from = box.scrollTop
    box.scrollTop = box.scrollHeight
    const moved = box.scrollTop - from
    // Only a new message rolls in. Opening the chat again lands at the end at once.
    if (rolledTo.current !== count && moved > 0 && moved < box.clientHeight) rollIn(roll.current!, moved)
    rolledTo.current = count
  }, [count, view])

  // The playback buttons disappear at the end. Catch the focus they held, but never take it from the notebook.
  const closing = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (over && document.activeElement === document.body) closing.current?.focus()
  }, [over])

  const changeNotes = (next: Notes) => {
    setNotes(next)
    setComplaint(null)
  }

  const viewButtons = useRef<HTMLDivElement>(null)
  /** Choosing what is already open closes it. */
  const choose = (next: View) => {
    // On a small screen it covers the chat, so the game waits.
    if (!wide && next !== 'chat') setPlaying(false)
    setView(view === next ? 'chat' : next)
  }
  const closeWebOnEscape = ({ key }: KeyboardEvent) => {
    if (key !== 'Escape' || view !== 'web') return
    setView('chat')
    viewButtons.current!.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.focus()
  }

  const trySubmit = () => {
    const problem = complaintAbout(notes.guesses, roleCounts)
    setComplaint(problem)
    if (problem) setView('notebook')
    else setDialog('submit')
  }

  // On small screens the notebook and the web hide the chat, so moving the game on also brings it back into view.
  const backToGame = () => {
    if (!wide) setView('chat')
  }
  const togglePlaying = () => {
    if (!playing) backToGame()
    setPlaying(!playing)
  }
  const showNext = () => {
    backToGame()
    follow()
    setCount((n) => Math.min(n + 1, feed.length))
  }

  return (
    <main className="watch-frame">
      <div className="watch" data-view={view}>
        <header className="watch-head">
          <h1 ref={headingRef} tabIndex={-1}>ใครคือหมาป่า</h1>
          <p className="case-id">
            <b>{momentOf(now, players.length - out.size)}</b> <span className="level-tag">{DIFFICULTY_LABEL[session.difficulty]}</span> <span>รหัส {session.seed}</span>
          </p>
          <div className="views" ref={viewButtons} role="group" aria-label="เลือกหน้าที่จะดู" onKeyDown={closeWebOnEscape}>
            {VIEWS.map(({ id, label }) => (
              <button key={id} type="button" data-view={id} aria-pressed={view === id} onClick={() => choose(id)}>
                {label}
              </button>
            ))}
          </div>
          <button className="button quiet" type="button" onClick={() => setDialog('leave')}>
            เลิกดู
          </button>
        </header>
        {view === 'web' && (
          <div className="web-pane" onKeyDown={closeWebOnEscape}>
            <Web players={players} friends={friends} departures={out} ties={session.ties(count)} />
          </div>
        )}

        <div
          className="feed-pane"
          ref={scroller}
          tabIndex={0}
          aria-label="เหตุการณ์ในเกม"
          role="region"
          onScroll={(event) => {
            const box = event.currentTarget
            // A hidden pane has no height, so its position says nothing.
            if (box.clientHeight === 0) return
            following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
            setReadTo((old) => (following.current ? null : (old ?? count)))
          }}
        >
          <div className="talk">
            <div className="talk-roll" ref={roll}>
              <Feed items={shown} players={players} friends={friends} stats={stats} />
              {typing && (
                <p key={count} className="typing" aria-hidden="true" style={{ animationDelay: `${wait - TYPING_FOR}ms` }}>
                  <i />
                  <i />
                  <i />
                </p>
              )}
            </div>
          </div>
        </div>
        {unread > 0 && (
          <button
            className="button unread"
            type="button"
            onClick={() => {
              const box = scroller.current!
              follow()
              box.scrollTop = box.scrollHeight
              box.focus({ preventScroll: true })
            }}
          >
            ข้อความใหม่ {unread}
          </button>
        )}

        <div className="notebook-pane">
          <Notebook
            players={players}
            roleCounts={roleCounts}
            departures={out}
            notes={notes}
            complaint={complaint}
            onChange={changeNotes}
            onShowRoles={() => setDialog('roles')}
            stats={stats}
          />
        </div>

        <footer className="controls">
          <div className="controls-row">
            {over ? (
              <>
                <p ref={closing} tabIndex={-1}>
                  เกมจบแล้ว ย้อนอ่านได้ทั้งหมด แปะบทให้ครบ {players.length} คนแล้วส่งคำตอบ
                </p>
                {/* The key stops React from turning the focused "next" button into this one. */}
                <button key="submit" className="button primary" type="button" onClick={trySubmit}>
                  ส่งคำตอบ
                </button>
              </>
            ) : (
              <>
                <button className="button primary" type="button" onClick={togglePlaying}>
                  {playing ? 'หยุด' : 'เล่นต่อ'}
                </button>
                <button className="button quiet" type="button" onClick={showNext}>
                  ถัดไป
                </button>
                <fieldset className="speeds">
                  <legend className="unseen">ความเร็ว</legend>
                  {SPEEDS.map(({ label }, index) => (
                    <label key={label}>
                      <input type="radio" name="speed" checked={speed === index} onChange={() => setSpeed(index)} />
                      <span>{label}</span>
                    </label>
                  ))}
                </fieldset>
              </>
            )}
          </div>
        </footer>

        {dialog === 'submit' && (
          <Dialog title="ส่งคำตอบนี้ใช่ไหม" onClose={() => setDialog(null)}>
            <p>ส่งได้ครั้งเดียว ส่งแล้วจะเห็นเฉลยทันที</p>
            <ul className="answer-list">
              {players.map(({ id, name }) => (
                <li key={id}>
                  <Avatar id={id} /> {name} <strong>{ROLE_LABEL[notes.guesses[id]!]}</strong>
                </li>
              ))}
            </ul>
            <div className="dialog-actions">
              <button className="button" type="button" onClick={() => setDialog(null)}>
                กลับไปแก้
              </button>
              <button className="button primary" type="button" onClick={() => onSubmit(notes.guesses.map((g) => g!))}>
                ส่งคำตอบ
              </button>
            </div>
          </Dialog>
        )}
        {opened && (
          <StatsCard
            key={opened.id}
            anchor={opened.anchor}
            controls={stats}
            player={players[opened.id]!}
            stress={session.stress[count - 1]![opened.id]!}
            friend={friends.find((pair) => pair.includes(opened.id))?.flatMap((id) => (id === opened.id ? [] : [players[id]!.name]))[0]}
            departure={out.get(opened.id)}
            roleCounts={roleCounts}
            guesses={notes.guesses}
            onGuess={(id, role) => changeNotes(withGuess(notes, id, role))}
          />
        )}
        {dialog === 'roles' && (
          <Dialog title="พลังของแต่ละบท" onClose={() => setDialog(null)}>
            <RoleList counts={roleCounts} />
            <div className="dialog-actions">
              <button className="button primary" type="button" onClick={() => setDialog(null)}>
                กลับไปดูเกม
              </button>
            </div>
          </Dialog>
        )}
        {dialog === 'leave' && (
          <Dialog title="เลิกดูเกมนี้ใช่ไหม" onClose={() => setDialog(null)}>
            <p>โน้ตและบทที่แปะไว้จะหายไป</p>
            <div className="dialog-actions">
              <button className="button" type="button" onClick={() => setDialog(null)}>
                ดูต่อ
              </button>
              <button className="button danger" type="button" onClick={onLeave}>
                เลิกดู
              </button>
            </div>
          </Dialog>
        )}
      </div>
    </main>
  )
}
