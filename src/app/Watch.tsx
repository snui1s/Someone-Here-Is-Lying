import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import type { PlayerId, Role, Vote } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Dialog } from './Dialog.tsx'
import { Feed, wolfName } from './Feed.tsx'
import { DIFFICULTY_LABEL, KEY_ROLES, ROLE_LABEL } from './labels.ts'
import { MemberDialog } from './MemberDialog.tsx'
import { Members } from './Members.tsx'
import { withGuess, withText, type Notes } from './notes.ts'
import { Poll } from './Poll.tsx'
import { RoleList } from './RoleList.tsx'
import { saveGame, type SavedGame } from './saved.ts'
import { countRoles, type FeedItem, type Session } from './session.ts'
import { Sky } from './Sky.tsx'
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

/** How each player left, counting only what has been shown. */
function departures(shown: readonly FeedItem[]): Map<PlayerId, string> {
  const out = new Map<PlayerId, string>()
  for (const item of shown) {
    if (item.kind === 'dawn' && item.died !== null) out.set(item.died, `ตายคืนที่ ${item.day}`)
    if (item.kind === 'vote' && item.eliminated !== null) out.set(item.eliminated, `${item.guilty ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'} โหวตออกวันที่ ${item.day}`)
    if (item.kind === 'drag') out.set(item.victim, `โดนลากไปวันที่ ${item.day}`)
  }
  return out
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
  const placed = countRoles(guesses)
  const wrong = KEY_ROLES.filter((role) => placed[role] !== roleCounts[role]).map((role) => {
    const extra = placed[role] - roleCounts[role]
    return `${ROLE_LABEL[role]} ${extra > 0 ? 'เกิน' : 'ขาด'} ${Math.abs(extra)}`
  })
  return wrong.length > 0 ? `จำนวนบทยังไม่ตรง: ${wrong.join(', ')}` : null
}

/** How long the three dots show before a message lands, in milliseconds. */
const TYPING_FOR = 700

/** How long the sun takes to come down and leave as the moon. Those who read fast get it in half the time. */
const TURN_FOR = 2600
/** Without movement, night simply falls. */
const canMove = () => typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Where a panel has room beside the chat. The same width is written out in app.css. */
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
  /** What was opened from the top. It lies beside the chat on a wide screen, and over it on a small one. */
  const [panel, setPanel] = useState<'web' | 'powers' | null>(null)
  const panelButton = useRef<HTMLButtonElement>(null)
  const [notes, setNotes] = useState<Notes>(
    saved?.notes ?? { guesses: players.map(() => null), texts: players.map(() => '') },
  )
  const [dialog, setDialog] = useState<'submit' | 'leave' | null>(null)
  const [opened, setOpened] = useState<PlayerId | null>(null)
  const [complaint, setComplaint] = useState<string | null>(null)

  /** How much had been shown when the viewer scrolled up. Null while following. */
  const [readTo, setReadTo] = useState<number | null>(null)
  const isNight = (n: number) => feed[n - 1]?.kind === 'whisper'
  const turns = count > 1 && isNight(count) !== isNight(count - 1) && canMove()
  const turnTime = TURN_FOR * (SPEEDS[speed]!.factor < 1 ? 0.5 : 1)
  /** How much the chat has caught up with. Between day and night it waits until the sky covers it. */
  const [settled, setSettled] = useState(count)
  const turning = turns && count === settled + 1 && readTo === null
  /** Which message the sky is changing for. */
  const [sky, setSky] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!turning) {
      setSettled(count)
      setSky((old) => (old === count ? old : null))
      return
    }
    setSky(count)
  }, [turning, count])

  const at = turning ? settled : count
  const shown = feed.slice(0, at)
  const over = count === feed.length
  const out = departures(shown)
  const now = shown.at(-1)!
  const votes = openVotes(shown)
  // A dialog covers the chat, so the game waits.
  const running = playing && !over && dialog === null && opened === null

  const wait = readingTime(feed[count - 1]!) * SPEEDS[speed]!.factor + (turns ? turnTime : 0)
  // At high speed the dots would only flicker.
  const next = running && wait > 2 * TYPING_FOR ? feed[count]! : null
  const typing =
    next?.kind === 'speech' ? { name: players[next.speaker]!.name }
    : next?.kind === 'whisper' && now.kind === 'whisper' ? { name: wolfName(next.voice), voice: next.voice ?? undefined }
    : null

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
  const unread = readTo === null ? 0 : count - readTo
  /** The line the viewer went back to from somebody's own page. */
  const [found, setFound] = useState<{ readonly index: number } | null>(null)
  const follow = () => {
    following.current = true
    setReadTo(null)
    setFound(null)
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
    if (rolledTo.current !== at && moved > 0 && moved < box.clientHeight) rollIn(roll.current!, moved)
    rolledTo.current = at
  }, [at, panel, night])

  /** Shows a line where it was said, with the game held so that nothing pushes it away. */
  const find = (index: number) => {
    following.current = false
    setReadTo((old) => old ?? count)
    setPlaying(false)
    setPanel(null)
    setOpened(null)
    setFound({ index })
  }
  useLayoutEffect(() => {
    const line = found && roll.current!.querySelector<HTMLElement>(`[data-line="${found.index}"]`)
    if (!line) return
    const box = scroller.current!
    box.scrollTop = line.offsetTop - box.clientHeight / 3
    line.focus({ preventScroll: true })
  }, [found])

  // A phone colours its own bars after this, and at night they go dark with the rest.
  useEffect(() => {
    const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (!night || !bar) return
    const byDay = bar.content
    bar.content = getComputedStyle(document.documentElement).getPropertyValue('--night').trim()
    return () => void (bar.content = byDay)
  }, [night])

  // The playback buttons disappear at the end. Catch the focus they held, but never take it from anything else.
  const closing = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (over && document.activeElement === document.body) closing.current?.focus()
  }, [over])

  const changeNotes = (next: Notes) => {
    setNotes(next)
    setComplaint(null)
  }

  const toggle = (which: 'web' | 'powers') => ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    panelButton.current = currentTarget
    // On a small screen it covers the chat, so the game waits.
    if (panel !== which && !wide) setPlaying(false)
    setPanel(panel === which ? null : which)
  }
  const closeOnEscape = ({ key }: KeyboardEvent) => {
    if (key !== 'Escape' || panel === null) return
    setPanel(null)
    panelButton.current!.focus()
  }

  const trySubmit = () => {
    const problem = complaintAbout(notes.guesses, roleCounts)
    setComplaint(problem)
    if (!problem) setDialog('submit')
  }

  // On small screens a panel hides the chat, so moving the game on also brings it back into view.
  const backToGame = () => {
    if (!wide) setPanel(null)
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
  /** Whoever was not named is taken for a villager. */
  const answer = notes.guesses.map((guess) => guess ?? 'villager')

  return (
    <main className="watch-frame">
      <div className="watch" data-night={night || undefined} data-panel={panel ?? undefined}>
        <header className="watch-head">
          <div className="stack" aria-hidden="true">
            {players.slice(-3).map(({ id }) => (
              <Avatar key={id} id={id} />
            ))}
          </div>
          <div className="room">
            <h1 ref={headingRef} tabIndex={-1}>{night ? 'กลุ่มลับ' : `แก๊งหมู่บ้าน (${players.length - out.size})`}</h1>{' '}
            <p>รหัส {session.seed}</p>
          </div>
          <button className="button" type="button" aria-label="พลังของแต่ละบท" aria-pressed={panel === 'powers'} onClick={toggle('powers')} onKeyDown={closeOnEscape}>
            พลัง<span className="long">ของแต่ละบท</span>
          </button>
          <button className="button" type="button" aria-pressed={panel === 'web'} onClick={toggle('web')} onKeyDown={closeOnEscape}>
            สายใย
          </button>
          <button className="button" type="button" onClick={() => setDialog('leave')}>
            เลิกดู
          </button>
        </header>

        <Members
          players={players}
          departures={out}
          stress={session.stress[at - 1]!}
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
              <Feed items={shown} from={tonight} players={players} onOpen={setOpened} found={found?.index} />
              {typing !== null && (
                <p key={count} className="typing" data-voice={typing.voice} aria-hidden="true" style={{ animationDelay: `${wait - TYPING_FOR}ms` }}>
                  <i />
                  <i />
                  <i />
                  {typing.name}กำลังพิมพ์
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

        <aside className="side" onKeyDown={closeOnEscape}>
          {panel === 'web' ? (
            <Web players={players} friends={friends} departures={out} ties={session.ties(count)} />
          ) : panel === 'powers' ? (
            <section className="powers">
              <h2>พลังของแต่ละบท</h2>
              <RoleList counts={roleCounts} difficulty={session.difficulty} />
            </section>
          ) : (
            <>
              <section>
                <h2>โหวตเชิญออก</h2>
                {votes.length > 0 ? <Poll votes={votes} players={players} /> : <p>ยังไม่เปิดโหวต</p>}
              </section>
              <section>
                <h2>บทที่ยังไม่ได้ทาย</h2>
                <dl className="left">
                  {KEY_ROLES.filter((role) => roleCounts[role] > 0).map((role) => (
                    <div key={role}>
                      <dt>{ROLE_LABEL[role]}</dt>
                      <dd>{placed[role] > roleCounts[role] ? `เกิน ${placed[role] - roleCounts[role]}` : roleCounts[role] - placed[role]}</dd>
                    </div>
                  ))}
                </dl>
                <p>ที่เหลือนับเป็นชาวบ้าน</p>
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
                  เกมจบแล้ว แตะชื่อคนที่ไม่ใช่ชาวบ้าน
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

        {sky === count && <Sky key={count} to={isNight(count) ? 'night' : 'day'} time={turnTime} onCovered={() => setSettled(count)} onEnd={() => setSky(null)} />}

        {dialog === 'submit' && (
          <Dialog title="ส่งคำตอบนี้ใช่ไหม" onClose={() => setDialog(null)}>
            <p>ส่งได้ครั้งเดียว ส่งแล้วจะเห็นเฉลยทันที</p>
            <ul className="answer-list">
              {players.map(({ id, name }) => (
                <li key={id}>
                  <Avatar id={id} /> {name} <strong>{ROLE_LABEL[answer[id]!]}</strong>
                </li>
              ))}
            </ul>
            <div className="dialog-actions">
              <button className="button" type="button" onClick={() => setDialog(null)}>
                กลับไปแก้
              </button>
              <button className="button primary" type="button" onClick={() => onSubmit(answer)}>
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
            items={shown}
            players={players}
            onFind={find}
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
