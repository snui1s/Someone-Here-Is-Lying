import { describe, expect, it } from 'vitest'
import { NAMES, publicGame } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PlayerId, PublicEvent, PublicGame, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { FAREWELLS, lastWordsOf, type LastWords } from './lastWords.ts'

const GUT: Reason = { kind: 'gut' }
const says = (speaker: PlayerId, intent: SpeechIntent, day = 1): PublicEvent => ({ type: 'speech', day, round: 1, speaker, intent })
const dawn = (died: PlayerId | null, day = 1): PublicEvent => ({ type: 'dawn', day, died })
const verdict = (eliminated: PlayerId | null, wolf: boolean | null, day = 1): PublicEvent => ({ type: 'vote', day, votes: [], eliminated, wolf })

const gameOf = (events: PublicEvent[]): PublicGame => ({ mode: 'hard', friends: [], events, players: NAMES.map((name, id) => ({ id, name, alive: true })) })
/** Everything that may be said after these events, over many seeds. */
function heardAfter(events: PublicEvent[]): Set<string> {
  const all = new Set<string>()
  for (let i = 0; i < 60; i++) all.add(written(lastWordsOf(gameOf(events), createRng(`s${i}`, 'last-words')).at(-1)!))
  return all
}
const written = ({ words }: LastWords) => words.map((word) => word ?? '{K}').join('')
const everyone = NAMES.map((_, id) => id)

describe('last words', () => {
  it('belong to everyone who leaves, and to nobody else', () => {
    const events = [dawn(1), says(0, { type: 'remark' }), verdict(null, null), dawn(null, 2), verdict(3, true, 2), { type: 'drag', day: 2, by: 3, victim: 5 } as const]
    const spoken = lastWordsOf(gameOf(events), createRng('x', 'last-words'))
    expect(spoken.map(({ event, speaker }) => [event, speaker])).toEqual([[0, 1], [4, 3], [5, 5]])
  })

  it('come from what everyone at the table could see, and a stream of their own', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const { state, lastWords } = playGame('words', level)
      expect(lastWords).toEqual(lastWordsOf(publicGame(state), createRng('words', 'last-words')))
      expect(lastWords.length).toBeGreaterThan(0)
    }
  })

  it.each(everyone)('%i is surprised by the killer only without having suspected anyone who is still there', (id) => {
    const other = (id + 1) % 10
    const third = (id + 2) % 10
    const { night, surprised } = FAREWELLS[id]!
    const unsuspecting = [
      [dawn(id)],
      // Asking what someone thinks is not suspecting them.
      [says(id, { type: 'question', target: other, reason: GUT }), dawn(id)],
      // Whoever was suspected is gone, so it cannot have been them.
      [says(id, { type: 'accuse', target: other, reason: GUT }), verdict(other, false), dawn(id, 2)],
      [says(id, { type: 'vote', target: other, reason: GUT, from: null }), dawn(other), dawn(id, 2)],
      [says(third, { type: 'accuse', target: other, reason: GUT }), dawn(id)],
    ]
    for (const events of unsuspecting) expect([...heardAfter(events)].sort()).toEqual([...surprised].sort())
    const suspecting: SpeechIntent[] = [
      // A question that holds something against them is.
      { type: 'question', target: other, reason: { kind: 'hid_role' } },
      { type: 'accuse', target: other, reason: GUT },
      { type: 'vote', target: other, reason: GUT, from: null },
      { type: 'claim_result', night: 1, target: other, isWolf: true },
      { type: 'side', with: third, against: other },
    ]
    for (const intent of suspecting) expect([...heardAfter([says(id, intent), dawn(id, 2)])].sort()).toEqual([...night].sort())
  })

  it.each(everyone)('%i says "I told you so" only after having denied it, and never after claiming to be a wolf', (id) => {
    const { innocent, toldYou } = FAREWELLS[id]!
    const deny = says(id, { type: 'deny', accuser: 0 })
    const all = [...innocent, ...toldYou].sort()
    expect([...heardAfter([verdict(id, false)])].sort()).toEqual([...innocent].sort())
    expect([...heardAfter([deny, verdict(id, false)])].sort()).toEqual(all)
    for (const boast of [{ type: 'threaten', target: 0 }, { type: 'snap', target: 0, blurt: 'wolf' }] as const) {
      expect([...heardAfter([deny, says(id, boast), verdict(id, false)])].sort()).toEqual([...innocent].sort())
    }
  })

  it.each(everyone)('%i, caught as a wolf, speaks of having hidden it only when they had', (id) => {
    const { wolf, hidden } = FAREWELLS[id]!
    expect([...heardAfter([verdict(id, true)])].sort()).toEqual([...wolf, ...hidden].sort())
    expect([...heardAfter([says(id, { type: 'threaten', target: 0 }), verdict(id, true)])].sort()).toEqual([...wolf].sort())
  })

  it('have words of their own for being dragged along', () => {
    expect([...heardAfter([verdict(3, true), { type: 'drag', day: 1, by: 3, victim: 5 }])].sort()).toEqual([...FAREWELLS[5]!.dragged].sort())
  })
})

describe('what last words give away', () => {
  const pools = FAREWELLS.flatMap((own, id) => Object.entries(own).map(([kind, lines]) => ({ id, kind, lines: lines as readonly string[] })))

  it('is nothing about roles, friends or how it all ends', () => {
    for (const { lines } of pools) {
      for (const line of lines) {
        expect(line).not.toMatch(/ผู้หยั่งรู้|บอดี้การ์ด|ตัวตลก|ชาวบ้าน|ลูกหมาป่า|เพื่อน|ชนะ|แพ้|ในใจ|บทจริง/)
        for (const name of NAMES) expect(line).not.toContain(name)
      }
    }
  })

  it('is no name: a gap stands for the killer, and only for the killer', () => {
    for (const { kind, lines } of pools) expect(lines.some((line) => line.includes('{K}'))).toBe(kind === 'surprised')
  })

  it('is not that the killer is older or younger, for the one who speaks to elders differently', () => {
    const { night, surprised } = FAREWELLS[1]!
    for (const line of [...night, ...surprised]) expect(line).not.toMatch(/พี่|ป้า|น้อง/)
  })

  it('has several ways of saying everything, and no line used twice', () => {
    for (const { lines } of pools) expect(lines.length).toBeGreaterThanOrEqual(2)
    const all = pools.flatMap(({ lines }) => lines)
    expect(new Set(all).size).toBe(all.length)
  })
})
