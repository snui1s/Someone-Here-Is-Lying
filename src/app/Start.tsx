import { useState, type RefObject } from 'react'
import { NAMES, ROLE_SETS } from '../engine/game.ts'
import type { Difficulty } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Speech } from './Feed.tsx'
import { DIFFICULTY_LABEL, DIFFICULTY_NOTE } from './labels.ts'

const CAST = NAMES.map((name) => ({ name }))
/** A moment from a real game. */
const SAMPLE: readonly { readonly id: number; readonly text: string; readonly rise?: number; readonly answers?: string }[] = [
  { id: 5, text: 'ตะวัน เธอไม่ยอมบอกบท จับได้แล้ว' },
  { id: 8, text: 'ฟ้าใสไม่ใช่ผู้หยั่งรู้ พี่ต่างหาก เมื่อคืนไปดูน้ำหวานมา เป็นหมาป่า', rise: 24, answers: 'ฟ้าใส: ตะวัน เธอไม่ยอมบอกบท จับได้แล้ว' },
  { id: 6, text: 'น้ำหวานเหรอวะ' },
]

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>
  difficulty: Difficulty
  onDifficulty: (difficulty: Difficulty) => void
  searching: boolean
  failedAfter: number | null
  onStart: (seed: string) => void
}

export function Start({ headingRef, difficulty, onDifficulty, searching, failedAfter, onStart }: Props) {
  const [seed, setSeed] = useState('')
  const cast = ROLE_SETS[difficulty]

  return (
    <main className="start">
      <div className="start-main">
        <h1 ref={headingRef} tabIndex={-1} lang="en">Someone Here Is Lying</h1>
        <p>คุณคือผู้ตัดสิน หาคนที่ไม่ใช่ชาวบ้านให้ครบ ตอบได้ครั้งเดียว</p>

        <form
          className="start-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!searching) onStart(seed)
          }}
        >
          <fieldset className="levels">
            <legend className="unseen">ความยาก</legend>
            {(['easy', 'normal', 'hard'] as const).map((level) => (
              <label key={level}>
                <input type="radio" name="difficulty" checked={difficulty === level} onChange={() => onDifficulty(level)} />
                <b>{DIFFICULTY_LABEL[level]}</b> <span>{DIFFICULTY_NOTE[level]}</span>
              </label>
            ))}
          </fieldset>

          {failedAfter !== null && (
            <p className="alert" role="alert">
              รหัสนี้ไม่มีเกมที่เบาะแสพอให้ตัดสิน ใช้รหัสอื่น หรือเว้นว่างไว้
            </p>
          )}
          <button className="button primary" type="submit" aria-disabled={searching}>
            {searching ? 'กำลังเตรียมเกม…' : failedAfter !== null ? 'ลองใหม่' : 'เริ่ม'}
          </button>

          <div className="code-room">
            <details className="fold">
              <summary>ใส่รหัสเกม</summary>
              <div className="field">
                <label className="unseen" htmlFor="seed">รหัสเกม</label>
                <div className="with-button">
                  <input
                    id="seed"
                    aria-describedby="seed-note"
                    enterKeyHint="go"
                    type="text"
                    value={seed}
                    maxLength={40}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) => setSeed(event.target.value)}
                  />
                  <button className="button" type="submit" aria-disabled={searching || seed.trim() === ''} onClick={(event) => seed.trim() === '' && event.preventDefault()}>
                    เล่น
                  </button>
                </div>
                <small id="seed-note">
                  ระดับ<b>{DIFFICULTY_LABEL[difficulty]}</b> ต้องตรงกับเพื่อนจึงได้เกมเดียวกัน
                </small>
              </div>
            </details>
          </div>
        </form>
      </div>

      <div className="sample">
        <ul className="cast" aria-label="ตัวละคร">
          {cast.map((_, id) => (
            <li key={id}>
              <Avatar id={id} />
              <span className="unseen">{NAMES[id]}</span>
            </li>
          ))}
        </ul>
        <ol className="feed" aria-label="ตัวอย่างแชท">
          {SAMPLE.map(({ id, text, rise, answers }) => (
            <li key={id} className="speech">
              <Avatar id={id} />
              <div>
                <div className="by">
                  <b>{NAMES[id]}</b>
                  {rise && <small className="rise">เครียดขึ้น {rise}</small>}
                </div>
                <div className="bubble">
                  {answers && <blockquote>{answers}</blockquote>}
                  <Speech text={text} players={CAST} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </main>
  )
}
