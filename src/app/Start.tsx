import { useState, type RefObject } from 'react'
import { NAMES, ROLE_SETS } from '../engine/game.ts'
import type { Difficulty } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { Speech } from './Feed.tsx'
import { DIFFICULTY_LABEL, DIFFICULTY_NOTE } from './labels.ts'
import { RoleList } from './RoleList.tsx'
import { roleCountsFor } from './session.ts'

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
        <h1 ref={headingRef} tabIndex={-1}>ใครคือหมาป่า</h1>
        <p>คุณแอบอยู่ในแชทกลุ่มของเพื่อน {cast.length} คน พวกเขาไม่รู้ว่าคุณอ่านอยู่ อ่านให้ทัน แล้วบอกให้ถูกว่าใครเป็นใคร</p>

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
              ลองแล้ว {failedAfter} เกม ยังไม่เจอเกมที่มีเบาะแสพอให้ทาย ลองใหม่โดยเว้นรหัสว่างไว้ หรือใช้รหัสอื่น
            </p>
          )}
          <button className="button primary" type="submit" aria-disabled={searching}>
            {searching ? 'กำลังหาเกมที่ทายได้…' : failedAfter !== null ? 'หาเกมใหม่' : 'เข้ากลุ่มเงียบๆ'}
          </button>

          <details className="fold">
            <summary>เล่นเกมเดียวกับเพื่อน</summary>
            <label className="field">
              <span>รหัสเกม</span>
              <input
                type="text"
                value={seed}
                maxLength={40}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => setSeed(event.target.value)}
              />
              <small>รหัสและความยากเดียวกันได้เกมเดียวกัน ไม่ใส่ก็เล่นได้</small>
            </label>
          </details>
        </form>

        <details className="fold">
          <summary>บทในเกมนี้</summary>
          <RoleList counts={roleCountsFor(difficulty)} />
        </details>

        <details className="fold rules">
          <summary>กติกาย่อ</summary>
          <ol>
            <li>เริ่มด้วยเช้าที่ทุกคนแนะนำตัว ยังไม่มีใครตายและยังไม่โหวต</li>
            <li>บางคนเป็นเพื่อนกันมาก่อน สุ่มแยกจากบท เพื่อนจึงเป็นหมาป่าได้</li>
            <li>กลางคืนแต่ละบทใช้พลัง ตอนเช้าประกาศแค่ว่าใครตาย</li>
            <li>คุณแอบอ่านแชทหมาป่าตอนกลางคืนได้ แต่ชื่อโดนปิดและไม่รู้ว่าใครพิมพ์</li>
            <li>กลางวันคุยและเถียงกัน แล้วประกาศโหวตทีละคน เปลี่ยนโหวตได้คนละ 1 ครั้ง เสมอกันไม่มีใครออก</li>
            <li>คนที่โดนโหวตออกจะประกาศแค่ว่าเป็นหมาป่าหรือไม่ ส่วนบทของคนตายไม่มีการเปิด</li>
            <li>ใครอ้างว่าเป็นบทอะไรก็ได้ และทุกคนโกหกได้ อย่าเพิ่งเชื่อ</li>
            <li>กดที่หน้าตัวละครดูนิสัยและทายบทได้ คนฉลาดน้อยโดนกดดันแล้วหลุดปากง่าย แต่หลุดได้ทุกบท ไม่ใช่แค่หมาป่า</li>
            <li>คนที่ออกจากเกมได้พูดทิ้งท้าย แต่ไม่ใช่เบาะแส เพราะสุ่มโดยไม่ดูบทหรือคนฆ่า</li>
            <li>เกมจบแล้วส่งคำตอบได้ครั้งเดียว ต้องถูกครบทุกคนจึงชนะ</li>
          </ol>
        </details>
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
