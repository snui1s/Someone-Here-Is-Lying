import type { Round } from '../engine/types.ts'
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

/** Speech runs names into the sentence, as Thai does, so they are set in bold to stay easy to spot. */
function Speech({ text, players }: { text: string; players: Session['players'] }) {
  const names = players.map((p) => p.name)
  return (
    <p>
      {text.split(new RegExp(`(${names.join('|')})`)).map((part, index) => (names.includes(part) ? <strong key={index}>{part}</strong> : part))}
    </p>
  )
}

interface Props {
  items: readonly FeedItem[]
  players: Session['players']
  stats: StatsControls
}

export function Feed({ items, players, stats }: Props) {
  const name = (id: number) => players[id]!.name
  return (
    <ol className="feed" aria-live="polite">
      {items.map((item, index) => {
        switch (item.kind) {
          case 'meeting':
            return (
              <li key={index} className="dawn">
                <h2>เช้าก่อนเริ่มเกม</h2>
                <p>ทั้ง {players.length} คนเพิ่งเจอกัน ยังไม่มีใครตาย</p>
              </li>
            )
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
                <ProfileButton id={item.speaker} name={name(item.speaker)} controls={stats} />
                <div>
                  <b>{name(item.speaker)}</b>
                  {item.vote !== null && <small className="ballot">โหวต {name(item.vote)}</small>}
                  <div className="line">
                    <Speech text={item.text} players={players} />
                    {item.rise > 0 && <small className="rise">+{item.rise} ความเครียด</small>}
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
                      <tr key={target}>
                        <th scope="row">{name(target)}</th>
                        <td>{voters.length}</td>
                        <td>{voters.map(name).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>{item.eliminated === null ? 'คะแนนเสมอ ไม่มีใครออก' : <><strong>{name(item.eliminated)}</strong> โดนโหวตออก และ{item.guilty ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'}</>}</p>
              </li>
            )
          }
          case 'drag':
            return (
              <li key={index} className="vote">
                <p>
                  {name(item.by)} เป็นลูกหมาป่า และลาก <strong>{name(item.victim)}</strong> ตายไปด้วย
                </p>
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
