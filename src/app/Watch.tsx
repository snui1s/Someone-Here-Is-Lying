import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from 'react'
import type { PlayerId, Role, Vote } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Dialog.tsx'
import { Feed } from './Feed.tsx'
import { DIFFICULTY_LABEL, ROLE_LABEL, ROLE_ORDER, ROUND_LABEL } from './labels.ts'
import { MemberDialog } from './MemberDialog.tsx'
import { Members } from './Members.tsx'
import { withGuess, withText, type Notes } from './notes.ts'
import { Poll } from './Poll.tsx'
import { saveGame, type SavedGame } from './saved.ts'
import { countRoles, type FeedItem, type Session } from './session.ts'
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

/** Which night or day it is, and what the group is doing. */
function momentOf(item: FeedItem): string {
  switch (item.kind) {
    case 'meeting':
      return 'ก่อนเริ่มเกม'
    case 'whisper':
      return `คืนที่ ${item.day}`
    case 'dawn':
      return `เช้าวันที่ ${item.day}`
    case 'speech':
      return item.day === 0 ? ROUND_LABEL[item.round] : `วันที่ ${item.day} ${ROUND_LABEL[item.round]}`
    case 'vote':
    case 'drag':
      return `วันที่ ${item.day} ผลโหวต`
    case 'over':
      return 'เกมจบแล้ว'
  }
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

/** The last thing everyone has said on the day of the latest item. */
function lastLinesOf(shown: readonly FeedItem[]): Map<PlayerId, string> {
  const lines = new Map<PlayerId, string>()
  const now = shown.at(-1)!
  const today = 'day' in now ? now.day : 0
  for (const item of shown) if (item.kind === 'speech' && item.day === today) lines.set(item.speaker, item.text)
  return lines
}

/** Votes declared so far in a poll that is still open. */
function openVotes(shown: readonly FeedItem[]): Vote[] {
  const votes = new Map<PlayerId, PlayerId>()
  for (const item of shown) {
    if (item.kind === 'vote') votes.clear()
    if (item.kind === 'speech' && item.vote !== null) votes.set(item.speaker, item.vote)
  }
  return [...votes].map(([voter, target]) => ({ voter, target }))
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

/** How long the three dots show before a message lands, in milliseconds. */
const TYPING_FOR = 700

/** Where the web of ties has room beside the chat. The same width is written out in app.css. */
const WIDE = '(min-width: 67.5rem)'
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
  /** The web of ties. It lies beside the chat on a wide screen, and over it on a small one. */
  const [webOpen, setWebOpen] = useState(false)
  const webButton = useRef<HTMLButtonElement>(null)
  const [notes, setNotes] = useState<Notes>(
    saved?.notes ?? { guesses: players.map(() => null), texts: players.map(() => '') },
  )
  const [dialog, setDialog] = useState<'submit' | 'leave' | null>(null)
  const [opened, setOpened] = useState<PlayerId | null>(null)
  const [complaint, setComplaint] = useState<string | null>(null)

  const shown = feed.slice(0, count)
  const over = count === feed.length
  const out = departures(shown)
  const now = shown.at(-1)!
  const votes = openVotes(shown)
  // A dialog covers the chat, so the game waits.
  const running = playing && !over && dialog === null && opened === null

  const wait = readingTime(now) * SPEEDS[speed]!.factor
  // At high speed the dots would only flicker.
  const next = running && wait > 2 * TYPING_FOR ? feed[count]! : null
  const typing = next?.kind === 'speech' ? next.speaker : null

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
  /** At night only the wolves are writing, so the chat turns into theirs, unless the viewer is reading back. */
  const night = now.kind === 'whisper' && readTo === null
  const tonight = night ? feed.findIndex((item) => item.kind === 'whisper' && item.day === now.day) : 0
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
  }, [count, webOpen, night])

  // The playback buttons disappear at the end. Catch the focus they held, but never take it from anything else.
  const closing = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (over && document.activeElement === document.body) closing.current?.focus()
  }, [over])

  const changeNotes = (next: Notes) => {
    setNotes(next)
    setComplaint(null)
  }

  const toggleWeb = () => {
    // On a small screen it covers the chat, so the game waits.
    if (!webOpen && !wide) setPlaying(false)
    setWebOpen(!webOpen)
  }
  const closeWebOnEscape = ({ key }: KeyboardEvent) => {
    if (key !== 'Escape' || !webOpen) return
    setWebOpen(false)
    webButton.current!.focus()
  }

  const trySubmit = () => {
    const problem = complaintAbout(notes.guesses, roleCounts)
    setComplaint(problem)
    if (!problem) setDialog('submit')
  }

  // On small screens the web hides the chat, so moving the game on also brings it back into view.
  const backToGame = () => {
    if (!wide) setWebOpen(false)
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
  const stepBack = () => {
    backToGame()
    follow()
    setPlaying(false)
    setCount((n) => Math.max(n - 1, 1))
  }
  const placed = countRoles(notes.guesses)

  return (
    <main className="watch-frame">
      <div className="watch" data-night={night || undefined} data-web={webOpen || undefined}>
        <header className="watch-head">
          <div className="stack" aria-hidden="true">
            {players.slice(-3).map(({ id }) => (
              <Avatar key={id} id={id} />
            ))}
          </div>
          <div className="room">
            <h1 ref={headingRef} tabIndex={-1}>{night ? 'กลุ่มลับ' : `แก๊งหมู่บ้าน (${players.length - out.size})`}</h1>
            <p>
              <span className="when">{momentOf(now)}</span> {night ? <span>ชื่อถูกปิดไว้ คุณไม่รู้ว่าใครพิมพ์</span> : <span className="code">รหัส {session.seed}</span>}
            </p>
          </div>
          <button ref={webButton} className="button" type="button" aria-pressed={webOpen} onClick={toggleWeb} onKeyDown={closeWebOnEscape}>
            สายใย
          </button>
          <button className="button" type="button" onClick={() => setDialog('leave')}>
            เลิกดู
          </button>
        </header>

        <Members
          players={players}
          departures={out}
          lastLines={lastLinesOf(shown)}
          speaker={now.kind === 'speech' ? now.speaker : null}
          notes={notes}
          onOpen={setOpened}
        />

        <div
          className="wall"
          ref={scroller}
          tabIndex={0}
          aria-label="แชท"
          role="region"
          onScroll={(event) => {
            const box = event.currentTarget
            // A hidden wall has no height, so its position says nothing. A night is short and always followed.
            if (box.clientHeight === 0 || night) return
            following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
            setReadTo((old) => (following.current ? null : (old ?? count)))
          }}
        >
          <div className="talk">
            <div className="talk-roll" ref={roll}>
              <Feed items={shown} from={tonight} players={players} friends={friends} onOpen={setOpened} />
              {typing !== null && (
                <p key={count} className="typing" aria-hidden="true" style={{ animationDelay: `${wait - TYPING_FOR}ms` }}>
                  <i />
                  <i />
                  <i />
                  {players[typing]!.name}กำลังพิมพ์
                </p>
              )}
            </div>
          </div>
        </div>
        {votes.length > 0 && (
          <section className="pin" aria-label="โหวตตอนนี้">
            <Poll votes={votes} players={players} />
          </section>
        )}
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

        <aside className="side" onKeyDown={closeWebOnEscape}>
          {webOpen ? (
            <Web players={players} friends={friends} departures={out} ties={session.ties(count)} />
          ) : (
            <>
              <section>
                <h2>โหวตเชิญออก</h2>
                {votes.length > 0 ? <Poll votes={votes} players={players} /> : <p>ยังไม่เปิดโหวต</p>}
              </section>
              <section>
                <h2>บทที่ยังไม่ได้ทาย</h2>
                <dl className="left">
                  {ROLE_ORDER.filter((role) => roleCounts[role] > 0).map((role) => (
                    <div key={role}>
                      <dt>{ROLE_LABEL[role]}</dt>
                      <dd>{placed[role] > roleCounts[role] ? `เกิน ${placed[role] - roleCounts[role]}` : roleCounts[role] - placed[role]}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </>
          )}
        </aside>

        <footer className="controls">
          {over ? (
            <>
              {complaint ? (
                <p className="complaint" role="alert">
                  {complaint}
                </p>
              ) : (
                <p ref={closing} tabIndex={-1}>
                  เกมจบแล้ว แตะชื่อเพื่อทายบท
                </p>
              )}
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
              <button className="button" type="button" aria-label="ย้อนหนึ่งข้อความ" onClick={stepBack}>
                ย้อน
              </button>
              <button className="button" type="button" onClick={showNext}>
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
        {opened !== null && (
          <MemberDialog
            player={players[opened]!}
            stress={session.stress[count - 1]![opened]!}
            friend={friends.find((pair) => pair.includes(opened))?.flatMap((id) => (id === opened ? [] : [players[id]!.name]))[0]}
            departure={out.get(opened)}
            roleCounts={roleCounts}
            notes={notes}
            onGuess={(role) => changeNotes(withGuess(notes, opened, role))}
            onNote={(text) => changeNotes(withText(notes, opened, text))}
            onClose={() => setOpened(null)}
          />
        )}
        {dialog === 'leave' && (
          <Dialog title="เลิกดูเกมนี้ใช่ไหม" onClose={() => setDialog(null)}>
            <p>
              โน้ตและบทที่แปะไว้จะหายไป เกมนี้ระดับ{DIFFICULTY_LABEL[session.difficulty]} รหัส {session.seed}
            </p>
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
