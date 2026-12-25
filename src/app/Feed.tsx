import { Fragment, type ReactNode } from 'react'
import type { FriendPair, PlayerId } from '../engine/types.ts'
import { Avatar } from './Avatar.tsx'
import { ROUND_LABEL } from './labels.ts'
import { Poll } from './Poll.tsx'
import { Redacted } from './Redacted.tsx'
import type { FeedItem, Session } from './session.ts'

/** Smaller rises are left out of the chat. The member's own page has the exact level at any time. */
const SHARP_RISE = 10

/** Speech runs names into the sentence, as Thai does, so they are set apart to stay easy to spot. */
export function Speech({ text, players }: { text: string; players: readonly { readonly name: string }[] }) {
  const names = players.map((p) => p.name)
  return (
    <p>
      {text.split(new RegExp(`(${names.join('|')})`)).map((part, index) => (names.includes(part) ? <strong key={index}>{part}</strong> : part))}
    </p>
  )
}

interface FallenProps {
  words: readonly (string | null)[] | null
  /** Said at night, where nobody at the table could hear. */
  alone?: boolean
  /** Who left, and how. */
  children: ReactNode
}

/** Someone leaves the group, and what they say as they do. */
const Fallen = ({ words, alone = false, children }: FallenProps) => (
  <div className="notice fallen">
    <p>{children}</p>
    {words && (
      <div className="last-words">
        <p>
          <Redacted words={words} />
        </p>
        <small>{alone ? 'คำพูดสุดท้าย มีแค่คุณที่ได้ยิน' : 'คำพูดสุดท้าย'}</small>
      </div>
    )}
  </div>
)

interface Props {
  items: readonly FeedItem[]
  /** Items before this one are left out. */
  from: number
  players: Session['players']
  friends: readonly FriendPair[]
  onOpen: (id: PlayerId) => void
}

export function Feed({ items, from, players, friends, onOpen }: Props) {
  const name = (id: number) => players[id]!.name
  return (
    <ol className="feed" aria-live="polite">
      {items.map((item, index) => {
        if (index < from) return null
        switch (item.kind) {
          case 'meeting':
            return (
              <li key={index} className="moment">
                <h2>สร้างกลุ่มแล้ว</h2>
                <div className="notice">
                  <p>
                    เพื่อนกันมาก่อน{' '}
                    {friends.map(([a, b]) => (
                      <Fragment key={a}>
                        <span className="pair">
                          {name(a)}กับ{name(b)}
                        </span>{' '}
                      </Fragment>
                    ))}
                  </p>
                  <small>สุ่มแยกจากบท เพื่อนจึงเป็นหมาป่าได้</small>
                </div>
                <p className="hint">แตะหน้าใครก็ได้ เพื่อดูนิสัย ทายบท และจดพิรุธ</p>
              </li>
            )
          case 'whisper': {
            const opens = items[index - 1]?.kind !== 'whisper'
            return (
              <li key={index} className="whisper">
                {opens && <h2>คืนที่ {item.day}</h2>}
                {opens && <p className="night-note">{item.alone ? 'หมาป่านั่งคิดอยู่ตัวเดียว' : 'หมาป่าแอบคุยกัน'}</p>}
                <p>
                  <Redacted words={item.words} />
                </p>
              </li>
            )
          }
          case 'dawn':
            return (
              <li key={index} className="moment">
                <h2>เช้าวันที่ {item.day}</h2>
                {item.died === null ? (
                  <p className="notice">เมื่อคืนไม่มีใครตาย ทุกคนยังอยู่ในกลุ่ม</p>
                ) : (
                  <Fallen words={item.lastWords} alone>
                    <strong>{name(item.died)}</strong> ตายเมื่อคืน และออกจากกลุ่ม
                  </Fallen>
                )}
              </li>
            )
          case 'speech': {
            const before = items[index - 1]
            const opens = before?.kind !== 'speech' || before.round !== item.round
            return (
              <li key={index} className="speech" data-snapped={item.snapped || undefined} data-vote={item.vote !== null || undefined}>
                {opens && <h3>{ROUND_LABEL[item.round]}</h3>}
                <button className="face" type="button" aria-label={`ดูและทายบทของ ${name(item.speaker)}`} onClick={() => onOpen(item.speaker)}>
                  <Avatar id={item.speaker} />
                </button>
                <div>
                  <div className="by">
                    <b>{name(item.speaker)}</b>
                    {item.vote !== null && <small className="ballot">โหวต {name(item.vote)}</small>}
                    {item.snapped && <small className="burst">สติแตก!</small>}
                    {item.rise >= SHARP_RISE && <small className="rise">เครียดขึ้น {item.rise}</small>}
                  </div>
                  <div className="bubble">
                    {item.answers && (
                      <blockquote>
                        {name(item.answers.speaker)}: {item.answers.text}
                      </blockquote>
                    )}
                    <Speech text={item.text} players={players} />
                  </div>
                </div>
              </li>
            )
          }
          case 'vote':
            return (
              <li key={index} className="moment">
                <h2>ผลโหวตวันที่ {item.day}</h2>
                <div className="result">
                  <Poll votes={item.votes} players={players} named />
                </div>
                {item.eliminated === null ? (
                  <p className="notice">คะแนนเสมอ ไม่มีใครถูกเชิญออก</p>
                ) : (
                  <Fallen words={item.lastWords}>
                    <strong>{name(item.eliminated)}</strong> ถูกเชิญออกจากกลุ่ม และ{item.guilty ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'}
                  </Fallen>
                )}
              </li>
            )
          case 'drag':
            return (
              <li key={index} className="moment">
                <Fallen words={item.lastWords}>
                  {name(item.by)} เป็นลูกหมาป่า และลาก <strong>{name(item.victim)}</strong> ตายไปด้วย
                </Fallen>
              </li>
            )
          case 'over':
            return (
              <li key={index} className="moment">
                <h2>เกมจบแล้ว</h2>
              </li>
            )
        }
      })}
    </ol>
  )
}
