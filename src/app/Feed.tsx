import { Avatar } from './Avatar.tsx'
import type { Round } from '../engine/types.ts'
import type { FeedItem, Session } from './session.ts'

const ROUND_LABEL: Readonly<Record<Round, string>> = {
  1: 'คุยกันรอบที่ 1',
  2: 'คุยกันรอบที่ 2',
  clash: 'เถียงกัน',
  ballot: 'ประกาศโหวต',
  rebuttal: 'เถียงก่อนนับคะแนน',
  recount: 'เปลี่ยนใจ ย้ายโหวต',
}

export function Feed({ items, players }: { items: readonly FeedItem[]; players: Session['players'] }) {
  const name = (id: number) => players[id]!.name
  return (
    <ol className="feed" aria-live="polite">
      {items.map((item, index) => {
        switch (item.kind) {
          case 'dawn':
            return (
              <li key={index} className="dawn">
                <h2>เช้าวันที่ {item.day}</h2>
                <p>{item.died === null ? 'เมื่อคืนไม่มีใครตาย' : <><strong>{name(item.died)}</strong> ตายเมื่อคืน</>}</p>
              </li>
            )
          case 'speech': {
            const before = items[index - 1]
            const opens = before?.kind !== 'speech' || before.round !== item.round
            return (
              <li key={index} className="speech">
                {opens && <h3>{ROUND_LABEL[item.round]}</h3>}
                <Avatar id={item.speaker} />
                <div>
                  <b>{name(item.speaker)}</b>
                  {item.vote !== null && <small className="ballot">โหวต {name(item.vote)}</small>}
                  <p>{item.text}</p>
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
                      <tr key={target}>
                        <th scope="row">{name(target)}</th>
                        <td>{voters.length}</td>
                        <td>{voters.map(name).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>{item.eliminated === null ? 'คะแนนเสมอ ไม่มีใครออก' : <><strong>{name(item.eliminated)}</strong> โดนโหวตออก</>}</p>
              </li>
            )
          }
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
