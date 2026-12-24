import type { ReactNode } from 'react'
import type { FriendPair, PlayerId, Round } from '../engine/types.ts'
import { Redacted } from './Redacted.tsx'
import type { FeedItem, Session } from './session.ts'
import { ProfileButton, type StatsControls } from './Stats.tsx'

const ROUND_LABEL: Readonly<Record<Round, string>> = {
  intro: 'แนะนำตัว',
  chat: 'คุยกันก่อนคืนแรก',
  1: 'คุยกันรอบที่ 1',
  2: 'คุยกันรอบที่ 2',
  clash: 'เถียงกัน',
  ballot: 'ประกาศโหวต',
  rebuttal: 'เถียงก่อนนับคะแนน',
  recount: 'เปลี่ยนใจ ย้ายโหวต',
}

/** From this many points on, a rise in stress stands out. */
const SHARP_RISE = 10

/** Speech runs names into the sentence, as Thai does, so they are set in bold to stay easy to spot. */
function Speech({ text, players }: { text: string; players: Session['players'] }) {
  const names = players.map((p) => p.name)
  return (
    <p>
      {text.split(new RegExp(`(${names.join('|')})`)).map((part, index) => (names.includes(part) ? <strong key={index}>{part}</strong> : part))}
    </p>
  )
}

/** The mask is the same for every writer. */
const Mask = () => (
  <svg className="mask" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 2 9 7.5h6L20.5 2 21 12c-.4 3.6-3.4 5.4-5.6 7.2L12 22l-3.4-2.8C6.4 17.4 3.4 15.6 3 12Z" />
    <path className="mask-eyes" d="m6 11 4.5 2.2-3.6.8Zm12 0-4.5 2.2 3.6.8Z" />
  </svg>
)

interface FallenProps {
  id: PlayerId
  name: string
  words: readonly (string | null)[] | null
  /** Said at night, where nobody at the table could hear. */
  alone?: boolean
  stats: StatsControls
  /** How they left, to go after or around their name. */
  children: ReactNode
}

/** Someone leaves the game, and what they say as they do. */
const Fallen = ({ id, name, words, alone = false, stats, children }: FallenProps) => (
  <div className="fallen" data-alone={alone || undefined}>
    <ProfileButton id={id} name={name} out controls={stats} />
    <p className="fate">{children}</p>
    {words && (
      <div className="last-words">
        <small>{alone ? 'คำพูดสุดท้าย มีแค่คุณที่ได้ยิน' : 'คำพูดสุดท้าย'}</small>
        <p>
          <Redacted words={words} />
        </p>
      </div>
    )}
  </div>
)

interface Props {
  items: readonly FeedItem[]
  players: Session['players']
  friends: readonly FriendPair[]
  stats: StatsControls
}

export function Feed({ items, players, friends, stats }: Props) {
  const name = (id: number) => players[id]!.name
  return (
    <ol className="feed" aria-live="polite">
      {items.map((item, index) => {
        switch (item.kind) {
          case 'meeting':
            return (
              <li key={index} className="dawn">
                <h2>เช้าก่อนเริ่มเกม</h2>
                <p>ทั้ง {players.length} คนมาเจอกัน ยังไม่มีใครตาย</p>
                <p>เพื่อนกันมาก่อน: {friends.map(([a, b]) => `${name(a)}กับ${name(b)}`).join(', ')} (สุ่มแยกจากบท เพื่อนจึงเป็นหมาป่าได้)</p>
              </li>
            )
          case 'whisper': {
            const opens = items[index - 1]?.kind !== 'whisper'
            return (
              <li key={index} className="whisper">
                {opens && <h3>คืนที่ {item.day}</h3>}
                {opens && <p className="night-note">{item.alone ? 'หมาป่านั่งคิดอยู่ตัวเดียว' : 'หมาป่าแอบคุยกัน'} ชื่อทุกชื่อโดนปิดไว้</p>}
                <Mask />
                <p>
                  <Redacted words={item.words} />
                </p>
              </li>
            )
          }
          case 'dawn':
            return (
              <li key={index} className="dawn">
                <h2>เช้าวันที่ {item.day}</h2>
                {item.died === null ? (
                  <p>เมื่อคืนไม่มีใครตาย</p>
                ) : (
                  <Fallen id={item.died} name={name(item.died)} words={item.lastWords} alone stats={stats}>
                    <strong>{name(item.died)}</strong> ตายเมื่อคืน
                  </Fallen>
                )}
              </li>
            )
          case 'speech': {
            const before = items[index - 1]
            const opens = before?.kind !== 'speech' || before.round !== item.round
            return (
              <li key={index} className="speech" data-snapped={item.snapped || undefined}>
                {opens && <h3>{ROUND_LABEL[item.round]}</h3>}
                <ProfileButton id={item.speaker} name={name(item.speaker)} controls={stats} />
                <div>
                  <b>{name(item.speaker)}</b>
                  <div className="line">
                    <Speech text={item.text} players={players} />
                    {item.snapped && <small className="burst">สติแตก!</small>}
                    {item.vote !== null && <small className="ballot">โหวต {name(item.vote)}</small>}
                    {item.rise > 0 && <small className="rise" data-sharp={item.rise >= SHARP_RISE || undefined}>+{item.rise} ความเครียด</small>}
                  </div>
                </div>
              </li>
            )
          }
          case 'vote': {
            const targets = [...new Set(item.votes.map((v) => v.target))]
              .map((target) => ({ target, voters: item.votes.filter((v) => v.target === target).map((v) => v.voter) }))
              .sort((a, b) => b.voters.length - a.voters.length)
            return (
              <li key={index} className="vote">
                <h3>ผลโหวตวันที่ {item.day}</h3>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">โดนโหวต</th>
                      <th scope="col">คะแนน</th>
                      <th scope="col">คนที่โหวต</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targets.map(({ target, voters }) => (
                      <tr key={target} data-out={target === item.eliminated || undefined}>
                        <th scope="row">{name(target)}</th>
                        <td>{voters.length}</td>
                        <td>{voters.map(name).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {item.eliminated === null ? (
                  <p>คะแนนเสมอ ไม่มีใครออก</p>
                ) : (
                  <Fallen id={item.eliminated} name={name(item.eliminated)} words={item.lastWords} stats={stats}>
                    <strong>{name(item.eliminated)}</strong> โดนโหวตออก และ{item.guilty ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'}
                  </Fallen>
                )}
              </li>
            )
          }
          case 'drag':
            return (
              <li key={index}>
                <Fallen id={item.victim} name={name(item.victim)} words={item.lastWords} stats={stats}>
                  {name(item.by)} เป็นลูกหมาป่า และลาก <strong>{name(item.victim)}</strong> ตายไปด้วย
                </Fallen>
              </li>
            )
          case 'over':
            return (
              <li key={index} className="over">
                <h2>เกมจบแล้ว</h2>
              </li>
            )
        }
      })}
    </ol>
  )
}
