import { useEffect, useState, type RefObject } from 'react'
import { Avatar } from './Avatar.tsx'
import { WHOLE_CURSE } from './curse.ts'
import type { Beat, Duel, Feud } from './duel.ts'
import { DIFFICULTY_LABEL, moodOf, ROLE_LABEL, ROLE_ORDER, WINNER_LABEL } from './labels.ts'
import { canMove } from './movement.ts'
import type { Reveal as RevealData, Session, TimelineEntry } from './session.ts'
import { play } from './sound.ts'
import { Truth } from './Truth.tsx'

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>
  session: Session
  reveal: RevealData
  onRestart: () => void
}

/** From this score on, no more than one role was missing. */
const ALMOST = 70

export function Reveal({ headingRef, session, reveal, onRestart }: Props) {
  const { players } = session
  const [copyStatus, setCopyStatus] = useState('')
  const [isPlayed, setPlayed] = useState(canMove)
  useEffect(() => {
    if (reveal.won && !isPlayed) play('solved')
  }, [reveal.won, isPlayed])
  const copySeed = async () => {
    try {
      await navigator.clipboard.writeText(session.seed)
      setCopyStatus(`คัดลอกแล้ว บอกเพื่อนให้เลือกระดับ${DIFFICULTY_LABEL[session.difficulty]}ด้วย`)
    } catch {
      setCopyStatus('คัดลอกไม่ได้ เลือกรหัสด้านบนแล้วคัดลอกเอง')
    }
  }
  const name = (id: number) => players[id]!.name
  const days = [...new Set(reveal.timeline.map((t) => t.day))]
  const suspects = players
    .filter(({ id }) => reveal.roles[id] !== 'villager')
    .sort((a, b) => ROLE_ORDER.indexOf(reveal.roles[a.id]!) - ROLE_ORDER.indexOf(reveal.roles[b.id]!))

  const found = suspects.filter(({ id }) => reveal.guess[id] === reveal.roles[id]).length

  return (
    <main className="reveal" data-curse={reveal.won ? undefined : WHOLE_CURSE}>
      {isPlayed && <Truth names={players.map((p) => p.name)} roles={reveal.roles} guess={reveal.guess} points={reveal.points} onEnd={() => setPlayed(false)} />}
      <header>
        <div className="reveal-head">
          <p className="score">
            {reveal.score}<span> จาก 100 คะแนน</span>
          </p>
          <h1 ref={headingRef} tabIndex={-1}>{reveal.won ? 'ไขคดีสำเร็จ' : reveal.score >= ALMOST ? 'เกือบไขคดีได้แล้ว' : 'ยังจับไม่หมด'}</h1>
          <p>
            หาถูก {found} จาก {suspects.length} คนที่ไม่ใช่ชาวบ้าน
          </p>
          <p>
            ในเกมนี้ <strong>{WINNER_LABEL[reveal.winner]}ชนะ</strong> · ระดับ{DIFFICULTY_LABEL[session.difficulty]} · รหัส {session.seed}
          </p>
          <div className="reveal-actions">
            <button className="button primary" type="button" onClick={onRestart}>
              เล่นเกมใหม่
            </button>
            <button className="button" type="button" onClick={copySeed}>
              คัดลอกรหัส
            </button>
          </div>
          <p role="status">{copyStatus}</p>
        </div>
      </header>

      <section>
        <h2>บทจริง</h2>
        <table className="answers">
          <thead>
            <tr>
              <th scope="col">ชื่อ</th>
              <th scope="col">บทจริง</th>
              <th scope="col">คุณทาย</th>
            </tr>
          </thead>
          <tbody>
            {players.map(({ id }) => {
              const right = reveal.roles[id] === reveal.guess[id]
              return (
                <tr key={id} data-right={right}>
                  <th scope="row">
                    <Avatar id={id} /> {name(id)}
                  </th>
                  <td>{ROLE_LABEL[reveal.roles[id]!]}</td>
                  <td>
                    {right ? '✓ ถูก' : `✗ ${ROLE_LABEL[reveal.guess[id]!]}`}
                    {reveal.points[id]! > 0 && <span className="points"> +{reveal.points[id]}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      {(reveal.duels.length > 0 || reveal.feud) && (
        <section>
          <h2>ศึกอ่านใจ</h2>
          <p>ใครวางกับดัก ใครอ่านออก และใครหลุด</p>
          <div className="clues">
            {reveal.feud && <Rivals feud={reveal.feud} name={name} role={(id) => ROLE_LABEL[reveal.roles[id]!]} />}
            {reveal.duels.map((duel, index) => (
              <article key={index} className="duel">
                <h3>
                  <small>วันที่ {duel.day}</small> {titleOf(duel, name)}
                </h3>
                <ol>
                  {duel.beats.map((beat, at) => (
                    <li key={at}>
                      <Avatar id={beat.player} />
                      <div>
                        {beat.when && <small>{beat.when.atNight ? 'คืนที่' : 'วันที่'} {beat.when.day} </small>}
                        <b>{name(beat.player)}</b> <small>{ROLE_LABEL[reveal.roles[beat.player]!]}</small> <span className="move" data-move={beat.move}>{MOVE_LABEL[beat.move]}</span>
                        <p className="said">{beat.text}</p>
                        <p className="thought">
                          <span>ในใจ</span> {beat.thought}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="ending">{endingOf(duel, name, (id) => ROLE_LABEL[reveal.roles[id]!])}</p>
              </article>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2>เบาะแสสำคัญ</h2>
        <div className="clues">
          {suspects.map(({ id }) => (
            <article key={id}>
              <h3>
                <Avatar id={id} /> {name(id)} คือ{ROLE_LABEL[reveal.roles[id]!]}
              </h3>
              <ul>
                {reveal.clues
                  .filter((clue) => clue.player === id)
                  .map((clue) => (
                    <li key={clue.text}>{clue.text}</li>
                  ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section>
        <h2>คำพูดเทียบกับความคิดในใจ</h2>
        {days.map((day) => (
          <details key={day} className="fold" open={day === 0}>
            <summary>{day === 0 ? 'เช้าก่อนเริ่มเกม' : `คืนและวันที่ ${day}`}</summary>
            {reveal.chat.some((line) => line.day === day) && (
              <div className="den">
                <h3>แชทของหมาป่าคืนนั้น</h3>
                <ul>
                  {reveal.chat
                    .filter((line) => line.day === day)
                    .map((line, index) => (
                      <li key={index}>
                        <b>{name(line.by)}</b> {line.text}
                      </li>
                    ))}
                </ul>
              </div>
            )}
            <ol className="timeline">
              {reveal.timeline
                .filter((t) => t.day === day)
                .map((entry, index) => (
                  <Entry key={index} entry={entry} name={name} />
                ))}
            </ol>
          </details>
        ))}
      </section>
    </main>
  )
}

const MOVE_LABEL: Readonly<Record<Beat['move'], string>> = { set: 'วางหมาก', smell: 'อ่านออก', bite: 'หลุด', spring: 'เฉลย', press: 'ตำรวจร้าย', spark: 'ต้นเรื่อง', push: 'โยนความผิด', follow: 'เชื่อตาม', collect: 'ทวงคำพูด', counter: 'ย้อนถาม', parry: 'ตั้งรับ', pick: 'เลือก', answer: 'ตอบ', turn: 'ดันคนอื่น', see: 'จับทางได้' }

function titleOf({ kind, by, about, beats, ending }: Duel, name: (id: number) => string): string {
  switch (kind) {
    case 'withheld':
      return `${name(by)} บอกว่ารู้แล้ว แต่ไม่ยอมบอกชื่อ`
    case 'floated':
      return `${name(by)} โยนชื่อ ${name(about!)} ดูว่าใครจะรีบตาม`
    case 'saved':
      return `${name(by)} จงใจบอกชื่อคนที่กันไว้ผิด`
    case 'cops':
      return `${name(beats[0]!.player)} บี้ ${name(about!)} ส่วน ${name(by)} แกล้งเข้าช่วย`
    case 'framed':
      return `หมาป่าฆ่า ${ending.how === 'blamed' ? name(ending.victim) : ''} เพื่อให้ทุกคนหันไปมอง ${name(about!)}`
    case 'quote':
      return `${name(by)} แต่งคำพูดใส่ปาก ${name(about!)} ดูว่าจะแย้งไหม`
    case 'sounding':
      return `${name(by)} หยั่งเสียง ถาม ${name(about!)} ว่าคิดยังไงกับอีกคน`
    case 'thief':
      return `${name(about!)} อ้างผลงานของ ${name(by)} แต่เจ้าตัวแกล้งชม`
    case 'choice':
      return `${name(by)} บังคับให้ ${name(about!)} เลือกหนึ่งในสองคน`
    case 'word':
      return `${name(by)} ฝากไว้ว่า ถ้าตายคืนนี้ให้ดู ${name(about!)}`
  }
}

function endingOf({ day, by, about, beats, ending }: Duel, name: (id: number) => string, role: (id: number) => string): string {
  switch (ending.how) {
    case 'sprung': {
      const fate = ending.out ? 'และโดนโหวตออกวันนั้นเลย' : 'แต่วงยังไม่โหวตออก'
      const verdict = ending.wolf ? `${name(by)} จับถูกตัว ${name(ending.target)} เป็น${role(ending.target)}จริง ${fate}` : `ผิดตัว ${name(ending.target)} เป็น${role(ending.target)} ${fate}`
      return ending.pushedBy === null ? verdict : `${verdict} คนที่ดันให้หลุดคือ ${name(ending.pushedBy)} ที่เป็น${role(ending.pushedBy)}`
    }
    case 'turned': {
      const fate = ending.out ? 'และโดนโหวตออกวันนั้นเลย' : 'แต่วงยังไม่โหวตออก'
      return `${name(by)} ปล่อย ${name(ending.spared)} แล้วหันไปหาคนที่ดัน ${ending.wolf ? 'อ่านถูก' : 'แต่ผิดตัว'} ${name(ending.target)} เป็น${role(ending.target)} ${fate}`
    }
    case 'read': {
      const fate = ending.out ? 'และโดนโหวตออกวันนั้นเลย' : 'แต่วงยังไม่โหวตออก'
      return `ไม่มีใครหลุด ${name(by)} เลยหันไปหาคนที่รู้ทัน ${ending.wolf ? 'อ่านถูก' : 'แต่ผิดตัว'} ${name(ending.target)} เป็น${role(ending.target)} ${fate}`
    }
    case 'quoted': {
      const truth = `${name(about!)} เป็น${role(about!)}`
      if (ending.answer === null) return `${name(about!)} ไม่ทันได้ตอบ ${truth}`
      if (ending.answer === 'corrected') return `${name(about!)} แย้งทันทีว่าไม่เคยเข้าข้าง ${name(ending.about)} ${truth}`
      return `${name(about!)} รับคำที่ไม่เคยพูด ${ending.wolf ? 'และ' : 'แต่'}${truth} ${ending.out ? 'โดนโหวตออกวันนั้นเลย' : 'วงยังไม่โหวตออก'}`
    }
    case 'sounded': {
      const said = ending.answer === 'for' ? `ปกป้อง ${name(ending.about)}` : ending.answer === 'against' ? `ว่า ${name(ending.about)}` : ending.answer === 'nothing' ? 'ตอบกลางๆ' : 'ไม่ทันได้ตอบ'
      const what = `${name(ending.about)} เป็น${role(ending.about)} ส่วน ${name(about!)} เป็น${role(about!)}`
      return `${name(about!)} ${said} ${ending.knew ? `ทั้งที่ ${name(by)} ตรวจรู้ผลอยู่ก่อนแล้ว ` : ''}${what}`
    }
    case 'robbed':
      return `${ending.told ? `${name(by)} เปิดตัวทีหลังในวันเดียวกัน` : `${name(by)} ไม่ทันได้เปิดตัว`} ${name(about!)} เป็น${role(about!)} ${ending.out ? 'โดนโหวตออกวันนั้นเลย' : 'และวันนั้นยังไม่โดนโหวตออก'}`
    case 'chosen': {
      const [a, b] = ending.names
      const what = `${name(a)} เป็น${role(a)} ส่วน ${name(b)} เป็น${role(b)}`
      if (ending.pick === null) return `${name(about!)} ไม่ยอมเลือก ${what}`
      const isRight = ending.wolves.includes(ending.pick)
      const verdict = ending.wolves.length === 0 ? 'ไม่มีใครเป็นหมาป่าเลย' : isRight ? 'เลือกถูกตัว' : 'เลือกผิดตัว'
      return `${name(about!)} ตอบ ${name(ending.pick)} ${verdict} ${what}${ending.wolf ? ` และ ${name(about!)} เองก็เป็น${role(about!)}` : ''}`
    }
    case 'missed':
      return 'มีคนหลุดแล้ว แต่ไม่ได้เฉลยให้วงรู้'
    case 'nobody': {
      const reader = beats.find((b) => b.move === 'smell')
      return reader ? `ไม่มีใครหลุด ${name(reader.player)} อ่านออกก่อน` : 'ไม่มีใครหลุด'
    }
    case 'owned':
      return ending.day === day ? `ไม่มีใครงับ ${name(by)} เลยเฉลยเองว่าพูดชื่อผิดไว้` : `ไม่มีใครงับ ${name(by)} มาเฉลยเองวันที่ ${ending.day}`
    case 'rescued':
      return ending.out ? `วันนั้น ${name(about!)} ก็ยังโดนโหวตออก` : `วันนั้น ${name(about!)} รอดจากการโหวต`
    case 'blamed':
      if (ending.out) return `แผนสำเร็จ ${name(about!)} โดนโหวตออกวันนั้น ทั้งที่เป็น${role(about!)}`
      return ending.caught === null ? `วันนั้น ${name(about!)} รอดจากการโหวต แผนไม่สำเร็จ` : `แผนย้อนเข้าตัว คนที่โดนโหวตออกกลับเป็น ${name(ending.caught)}`
    case 'heeded': {
      const truth = ending.wolf ? `${name(about!)} เป็น${role(about!)}จริง` : `${name(about!)} ไม่ใช่หมาป่า แต่เป็น${role(about!)}`
      if (ending.died === null) return `คำพูดนี้ไม่ทันได้ใช้ ${truth}`
      const fate = ending.out === null ? 'เกมจบก่อนโหวตวันต่อมา' : ending.out ? 'และโดนโหวตออกวันต่อมา' : 'แต่ไม่ได้โดนโหวตออกวันต่อมา'
      return `${name(by)} ${ending.died ? 'ตายจริงในคืนนั้น' : 'รอดมาได้'} ${truth} ${fate}`
    }
  }
}

function Rivals({ feud, name, role }: { feud: Feud; name: (id: number) => string; role: (id: number) => string }) {
  const [a, b] = feud.pair
  const days = [...new Set(feud.clashes.map((clash) => clash.day))]
  return (
    <article className="duel">
      <h3>
        <small>คู่ปรับประจำเกม</small> {name(a)} ({role(a)}) กับ {name(b)} ({role(b)})
      </h3>
      <ol>
        {days.map((day) => (
          <li key={day}>
            <small>วันที่ {day}</small> <span>{dayOf(feud, day, name)}</span>
          </li>
        ))}
      </ol>
    </article>
  )
}

/** Everything the two did to each other that day, in one sentence. */
function dayOf({ clashes }: Feud, day: number, name: (id: number) => string): string {
  const today = clashes.filter((clash) => clash.day === day)
  const quarrelledBefore = clashes.some((clash) => clash.day < day && clash.how === 'quarrelled')
  return today
    .map(({ by, on, how }, at) => {
      const [one, other] = [name(by), name(on)]
      switch (how) {
        case 'caught':
          return `${one} จับ ${other} ตกหลุมต่อหน้าทั้งวง`
        case 'seen_through':
          return `${other} หยั่งเชิงวง แต่ ${one} รู้ทัน`
        case 'quarrelled':
          return quarrelledBefore ? `เถียงกันอีกรอบ ${one} เปิดก่อน` : `${one} เปิดก่อน แล้วเถียงกับ ${other} ไม่จบ`
        case 'voted':
          return at > 0 ? 'สุดท้ายก็โหวตใส่กันเอง' : `${one} กับ ${other} โหวตใส่กันเอง`
      }
    })
    .join(' ')
}

function describe(entry: TimelineEntry, name: (id: number) => string): string {
  const target = entry.target === null ? null : name(entry.target)
  switch (entry.kind) {
    case 'speech':
    case 'vote':
      return entry.text!
    case 'kill':
      return `เลือกฆ่า ${target}`
    case 'guard':
      return entry.target === entry.player ? 'เลือกกันตัวเอง' : `เลือกกัน ${target}`
    case 'inspect':
      return `เลือกตรวจ ${target}`
    case 'drag':
      return `ลาก ${target} ตายไปด้วย`
    case 'dawn':
      return target === null ? 'เช้านี้ไม่มีใครตาย' : `เช้านี้ ${target} ตาย`
    case 'result':
      return target === null ? 'คะแนนเสมอ ไม่มีใครออก' : `${target} โดนโหวตออก`
  }
}

function Stress({ level }: { level: number }) {
  const percent = Math.round(level * 100)
  return (
    <p className="stress">
      <span className="stress-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
      ความเครียด {percent}% ({moodOf(percent)})
    </p>
  )
}

const LastWords = ({ words }: { words: string | null }) =>
  words && (
    <p className="last-words">
      <small>คำพูดสุดท้าย</small> {words}
    </p>
  )

function Entry({ entry, name }: { entry: TimelineEntry; name: (id: number) => string }) {
  const mark = entry.clue && <span className="clue-mark">เบาะแส</span>
  if (entry.player === null) {
    return (
      <li className="milestone">
        {describe(entry, name)} {mark}
        <LastWords words={entry.lastWords} />
      </li>
    )
  }
  const night = entry.kind === 'kill' || entry.kind === 'guard' || entry.kind === 'inspect'
  return (
    <li>
      <Avatar id={entry.player} />
      <div>
        <b>{name(entry.player)}</b> {night && <small>กลางคืน</small>} {mark}
        <p className="said">{describe(entry, name)}</p>
        <p className="thought">
          <span>ในใจ</span> {entry.thought}
        </p>
        <LastWords words={entry.lastWords} />
        {entry.stress !== null && <Stress level={entry.stress} />}
      </div>
    </li>
  )
}
