import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { PlayerId, Role } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Dialog.tsx'
import { Feed } from './Feed.tsx'
import { DIFFICULTY_LABEL, ROLE_LABEL, ROLE_ORDER } from './labels.ts'
import { Notebook, type Notes } from './Notebook.tsx'
import { RoleList } from './RoleList.tsx'
import { saveGame, type SavedGame } from './saved.ts'
import { countRoles, type FeedItem, type Session } from './session.ts'
import { ProfileButton, StatsCard, useStatsCard } from './Stats.tsx'

const SPEEDS = [
  { label: 'ช้า', factor: 1.7 },
  { label: 'ปกติ', factor: 1 },
  { label: 'เร็ว', factor: 0.4 },
] as const

/** Long enough to read the item that was just shown. */
function readingTime(item: FeedItem): number {
  if (item.kind === 'speech') return 900 + item.text.length * 28
  return item.kind === 'vote' ? 4000 : 1800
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

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>
  session: Session
  /** Set when the viewer returns to a game they had open. */
  saved: SavedGame | null
  onLeave: () => void
  onSubmit: (guess: readonly Role[]) => void
}

export function Watch({ headingRef, session, saved, onLeave, onSubmit }: Props) {
  const { feed, players, roleCounts } = session
  const [count, setCount] = useState(saved ? Math.min(saved.count, feed.length) : 1)
  const [playing, setPlaying] = useState(saved === null)
  const [speed, setSpeed] = useState(1)
  const [tab, setTab] = useState<'feed' | 'notebook'>('feed')
  const [notes, setNotes] = useState<Notes>(
    saved?.notes ?? { guesses: players.map(() => null), texts: players.map(() => '') },
  )
  const [dialog, setDialog] = useState<'submit' | 'leave' | 'roles' | null>(null)
  /** Only wide screens show the notebook beside the game, so only they can fold it. */
  const [notebookOpen, setNotebookOpen] = useState(true)
  const [complaint, setComplaint] = useState<string | null>(null)

  const shown = feed.slice(0, count)
  const over = count === feed.length
  const out = departures(shown)
  const { opened, controls: stats } = useStatsCard()
  const running = playing && !over && dialog === null

  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => setCount((n) => n + 1), readingTime(feed[count - 1]!) * SPEEDS[speed]!.factor)
    return () => clearTimeout(timer)
  }, [running, count, speed, feed])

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
  useLayoutEffect(() => {
    const box = scroller.current
    if (box && following.current) box.scrollTop = box.scrollHeight
  }, [count, tab])

  // The playback buttons disappear at the end. Catch the focus they held, but never take it from the notebook.
  const closing = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (over && document.activeElement === document.body) closing.current?.focus()
  }, [over])

  const trySubmit = () => {
    const problem = complaintAbout(notes.guesses, roleCounts)
    setComplaint(problem)
    if (problem) {
      setTab('notebook')
      setNotebookOpen(true)
    } else setDialog('submit')
  }

  // On small screens the notebook hides the game, so moving it on also brings it back into view.
  const togglePlaying = () => {
    if (!playing) setTab('feed')
    setPlaying(!playing)
  }
  const showNext = () => {
    setTab('feed')
    follow()
    setCount((n) => Math.min(n + 1, feed.length))
  }

  return (
    <main className="watch-frame">
      <div className="watch" data-tab={tab} data-notebook={notebookOpen ? 'open' : 'folded'}>
        <header className="watch-head">
          <h1 ref={headingRef} tabIndex={-1}>ใครคือหมาป่า</h1>
          <p className="case-id">
            {DIFFICULTY_LABEL[session.difficulty]} <span>รหัส {session.seed}</span>
          </p>
          <button className="button quiet" type="button" onClick={() => setDialog('leave')}>
            เลิกดู
          </button>
        </header>

        <ul className="roster" data-size={players.length} aria-label="สถานะผู้เล่น">
          {players.map(({ id, name }) => (
            <li key={id} data-out={out.has(id) || undefined}>
              <ProfileButton id={id} name={name} out={out.has(id)} controls={stats} />
              <span>{name}</span>
              <small>{out.has(id) ? 'ออกแล้ว' : 'ยังอยู่'}</small>
            </li>
          ))}
        </ul>

        <div className="tabs" role="group" aria-label="เลือกหน้าที่จะดู">
          <button type="button" aria-pressed={tab === 'feed'} onClick={() => setTab('feed')}>
            เหตุการณ์
          </button>
          <button
            type="button"
            aria-pressed={tab === 'notebook'}
            onClick={() => {
              setTab('notebook')
              // These tabs exist only on small screens, where the notebook covers the game.
              setPlaying(false)
            }}
          >
            สมุดจด
          </button>
        </div>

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
          <Feed items={shown} players={players} stats={stats} />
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
            ↓ เหตุการณ์ใหม่ {unread} รายการ
          </button>
        )}

        <button
          className="fold"
          type="button"
          aria-label={notebookOpen ? 'ซ่อนสมุดจด' : 'เปิดสมุดจด'}
          aria-expanded={notebookOpen}
          aria-controls="notebook"
          onClick={() => setNotebookOpen(!notebookOpen)}
        >
          <svg viewBox="0 0 12 24" aria-hidden="true">
            <path d="m3 5 6 7-6 7" />
          </svg>
        </button>
        <div className="notebook-pane" id="notebook">
          <Notebook
            players={players}
            roleCounts={roleCounts}
            departures={out}
            notes={notes}
            complaint={complaint}
            onChange={(next) => {
              setNotes(next)
              setComplaint(null)
            }}
            onShowRoles={() => setDialog('roles')}
            stats={stats}
          />
        </div>

        <footer className="controls">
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
              <button className="button" type="button" onClick={showNext}>
                ถัดไป
              </button>
              <fieldset className="speeds">
                <legend>ความเร็ว</legend>
                {SPEEDS.map(({ label }, index) => (
                  <label key={label}>
                    <input type="radio" name="speed" checked={speed === index} onChange={() => setSpeed(index)} />
                    <span>{label}</span>
                  </label>
                ))}
              </fieldset>
            </>
          )}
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
            departure={out.get(opened.id)}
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
