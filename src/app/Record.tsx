import { useEffect, useRef } from 'react'
import type { PlayerId } from '../engine/types.ts'
import { Speech } from './Feed.tsx'
import type { FeedItem, Session } from './session.ts'

interface Props {
  id: PlayerId
  /** What has been shown so far, and nothing after it. */
  items: readonly FeedItem[]
  players: Session['players']
  /** Goes to a line in the chat, given by its place there. */
  onFind: (index: number) => void
}

/** Every word and vote of one member, day by day, for whoever wants to check what they really said. It passes no judgement on any of it. */
export function Record({ id, items, players, onFind }: Props) {
  const lines = items.flatMap((item, index) => (item.kind === 'speech' && item.speaker === id ? [{ ...item, index }] : []))
  const list = useRef<HTMLOListElement>(null)
  // The latest is what people come to look up, as in the chat. Only once the dialog is open does the list have a height.
  useEffect(() => {
    list.current!.scrollTop = list.current!.scrollHeight
  }, [])
  return (
    <section className="record">
      <h3 id="record-title">
        คำพูดและโหวต <small className="count">{lines.length}</small>
      </h3>
      <ol ref={list} tabIndex={0} aria-labelledby="record-title">
        {lines.length === 0 && <li className="record-day">ยังไม่ได้พูดอะไร</li>}
        {lines.map(({ index, day, text, vote, answers }, at) => (
          <li key={index}>
            {day !== lines[at - 1]?.day && <h4 className="record-day">{day === 0 ? 'ก่อนคืนแรก' : `วันที่ ${day}`}</h4>}
            <button type="button" aria-label={`ไปที่ข้อความ: ${text}`} onClick={() => onFind(index)}>
              {vote !== null && <small className="ballot">โหวต {players[vote]!.name}</small>}
              {answers && (
                <blockquote>
                  {players[answers.speaker]!.name}: {answers.text}
                </blockquote>
              )}
              <Speech text={text} players={players} />
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
