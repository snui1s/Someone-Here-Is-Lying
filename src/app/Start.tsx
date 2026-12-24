import { useState, type RefObject } from 'react'
import { NAMES, ROLE_SETS } from '../engine/game.ts'
import type { Difficulty } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { DIFFICULTY_LABEL, DIFFICULTY_NOTE } from './labels.ts'
import { RoleList } from './RoleList.tsx'
import { roleCountsFor } from './session.ts'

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

  return (
    <main className="start">
      <header className="start-head">
        <svg className="moon" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="56" />
          <path d="M22 118V58l18 16h40l18-16v60Z" />
          <path className="moon-eyes" d="m42 90 11 4-9 4Zm36 0-11 4 9 4Z" />
        </svg>
        <h1 ref={headingRef} tabIndex={-1}>ใครคือหมาป่า</h1>
        <p>ตัวละครเล่นเกมหมาป่ากันเองจนจบ คุณเป็นนักสืบที่ได้แต่นั่งดู จับพิรุธ แล้วทายบทให้ถูกครบทุกคน</p>
      </header>

      <form
        className="start-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!searching) onStart(seed)
        }}
      >
        <fieldset className="levels">
          <legend>ความยาก</legend>
          {(['easy', 'normal', 'hard'] as const).map((level) => (
            <label key={level} className="level">
              <input type="radio" name="difficulty" checked={difficulty === level} onChange={() => onDifficulty(level)} />
              <span className="level-name">{DIFFICULTY_LABEL[level]}</span>
              <span className="level-note">{DIFFICULTY_NOTE[level]}</span>
            </label>
          ))}
        </fieldset>

        <label className="field">
          <span>รหัสเกม (ไม่ใส่ก็ได้)</span>
          <input
            type="text"
            value={seed}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => setSeed(event.target.value)}
          />
          <small>รหัสและความยากเดียวกันได้เกมเดียวกัน ส่งให้เพื่อนแข่งกันทายได้</small>
        </label>

        {failedAfter !== null && (
          <p className="alert" role="alert">
            ลองแล้ว {failedAfter} เกม ยังไม่เจอเกมที่มีเบาะแสพอให้ทาย ลองใหม่โดยเว้นรหัสว่างไว้ หรือใช้รหัสอื่น
          </p>
        )}
        <button className="button primary" type="submit" aria-disabled={searching}>
          {searching ? 'กำลังหาเกมที่ทายได้…' : failedAfter !== null ? 'หาเกมใหม่' : 'เริ่มดูเกม'}
        </button>
      </form>

      <ul className="cast" aria-label="ตัวละคร">
        {ROLE_SETS[difficulty].map((_, id) => (
          <li key={id}>
            <Avatar id={id} />
            {NAMES[id]}
          </li>
        ))}
      </ul>

      <section className="roles">
        <h2>บทในเกมนี้</h2>
        <RoleList counts={roleCountsFor(difficulty)} />
      </section>

      <section className="rules">
        <h2>กติกาย่อ</h2>
        <ol>
          <li>เริ่มด้วยเช้าที่ทุกคนแนะนำตัว ยังไม่มีใครตายและยังไม่โหวต</li>
          <li>บางคนเป็นเพื่อนกันมาก่อน สุ่มแยกจากบท เพื่อนจึงเป็นหมาป่าได้</li>
          <li>กลางคืนแต่ละบทใช้พลัง ตอนเช้าประกาศแค่ว่าใครตาย</li>
          <li>คุณแอบอ่านแชทหมาป่าตอนกลางคืนได้ แต่ชื่อโดนปิดและไม่รู้ว่าใครพิมพ์</li>
          <li>กลางวันคุยและเถียงกัน แล้วประกาศโหวตทีละคน เปลี่ยนโหวตได้คนละ 1 ครั้ง เสมอกันไม่มีใครออก</li>
          <li>คนที่โดนโหวตออกจะประกาศแค่ว่าเป็นหมาป่าหรือไม่ ส่วนบทของคนตายไม่มีการเปิด</li>
          <li>ใครอ้างว่าเป็นบทอะไรก็ได้ และทุกคนโกหกได้ อย่าเพิ่งเชื่อ</li>
          <li>กดที่หน้าตัวละครดูนิสัยได้ คนฉลาดน้อยโดนกดดันแล้วหลุดปากง่าย แต่หลุดได้ทุกบท ไม่ใช่แค่หมาป่า</li>
          <li>คนที่ออกจากเกมได้พูดทิ้งท้าย แต่ไม่ใช่เบาะแส เพราะสุ่มโดยไม่ดูบทหรือคนฆ่า</li>
          <li>เกมจบแล้วส่งคำตอบได้ครั้งเดียว ต้องถูกครบทุกคนจึงชนะ</li>
        </ol>
      </section>
    </main>
  )
}
