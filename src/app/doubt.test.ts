import { describe, expect, it } from 'vitest'
import type { PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { doubtsOf } from './doubt.ts'

const TARGET = 9
const quiet: Reason = { kind: 'quiet' }
const says = (speaker: number, intent: SpeechIntent, day = 1): PublicEvent => ({ type: 'speech', day, round: 1, speaker, intent })
const accuse = (target = TARGET): SpeechIntent => ({ type: 'accuse', target, reason: quiet })
const press = (target = TARGET): SpeechIntent => ({ type: 'press', target, reason: quiet })
const inspection = (isWolf: boolean, rival?: number): SpeechIntent => ({ type: 'claim_result', night: 1, target: TARGET, isWolf, ...(rival === undefined ? {} : { rival }) })
const levels = (...events: PublicEvent[]) => doubtsOf(events).map((doubt) => doubt?.level ?? null)

describe('which lines carry a mark', () => {
  it.each<SpeechIntent>([
    accuse(),
    { type: 'accuse', target: TARGET, reason: { kind: 'gut' } },
    press(),
    { type: 'dispute', target: TARGET, role: 'seer' },
    { type: 'contest', target: TARGET, role: 'seer' },
    { type: 'snap', target: TARGET, blurt: null },
    { type: 'threaten', target: TARGET },
    { type: 'side', with: 1, against: TARGET },
    { type: 'question', target: TARGET, reason: quiet },
    inspection(true),
    inspection(false, TARGET),
  ])('$type casts doubt', (intent) => {
    expect(doubtsOf([says(0, intent)])[0]?.target).toBe(TARGET)
  })

  it.each<SpeechIntent>([
    { type: 'question', target: TARGET, reason: { kind: 'gut' } },
    { type: 'question', target: TARGET, reason: { kind: 'friend' } },
    { type: 'vote', target: TARGET, reason: quiet, from: null },
    { type: 'defend', target: TARGET, reason: quiet },
    { type: 'deny', accuser: TARGET },
    { type: 'plead', target: TARGET },
    { type: 'refuse', target: TARGET },
    { type: 'remark' },
    inspection(false),
  ])('$type does not, and does not count towards a later mark', (intent) => {
    expect(levels(says(0, intent), says(1, accuse()))).toEqual([null, 1])
  })

  it('leaves out kinds of lines it has never heard of', () => {
    expect(doubtsOf([says(0, { type: 'whistle', target: TARGET } as unknown as SpeechIntent)])).toEqual([null])
  })

  it('has a place for every event, and marks nothing but speech', () => {
    expect(levels({ type: 'dawn', day: 1, died: null }, says(0, accuse()), { type: 'gameOver', day: 1 })).toEqual([null, 1, null])
  })

  it('never marks people who doubt themselves', () => {
    expect(doubtsOf([says(TARGET, accuse())])).toEqual([null])
    expect(levels(says(TARGET, accuse()), says(0, accuse()))).toEqual([null, 1])
  })
})

describe('the level', () => {
  it('grows with every new person, up to three', () => {
    expect(levels(says(0, accuse()), says(1, press()), says(2, accuse()), says(3, accuse()))).toEqual([1, 2, 2, 3])
  })

  it('does not grow when the same person goes on', () => {
    expect(levels(says(0, accuse()), says(0, press()), says(0, accuse()))).toEqual([1, 1, 1])
  })

  it('is counted for each target apart', () => {
    expect(levels(says(0, accuse(5)), says(1, accuse(6)), says(2, accuse(5)))).toEqual([1, 1, 2])
  })

  it('starts over the next day, with or without a dawn in between', () => {
    expect(levels(says(0, accuse()), says(1, accuse()), says(2, accuse(), 2))).toEqual([1, 2, 1])
    expect(levels(says(0, inspection(true)), { type: 'dawn', day: 2, died: null }, says(2, accuse(), 2))).toEqual([2, null, 1])
  })

  it('counts double for an inspection, and does not fall again that day', () => {
    expect(levels(says(0, inspection(true)), says(0, press()), says(1, accuse()), says(2, accuse()))).toEqual([2, 2, 2, 2])
    expect(levels(says(0, accuse()), says(1, accuse()), says(2, inspection(true)))).toEqual([1, 2, 2])
  })
})

describe('a line that doubts two people', () => {
  it('marks the one said to be a wolf, and still counts against the other', () => {
    expect(doubtsOf([says(0, inspection(true, 4)), says(1, accuse(4))])).toEqual([
      { target: TARGET, level: 2 },
      { target: 4, level: 2 },
    ])
  })

  it('goes to the rival when the inspection found no wolf, at the usual weight', () => {
    expect(doubtsOf([says(0, inspection(false, 4))])).toEqual([{ target: 4, level: 1 }])
  })
})

describe('in whole games', () => {
  const games = Array.from({ length: 6 }, (_, i) => playGame(`doubt${i}`, 'normal').state.events)

  it('is settled by what was said up to that line, so an old mark never changes', () => {
    for (const events of games) {
      const all = doubtsOf(events)
      for (let heard = 0; heard <= events.length; heard++) expect(doubtsOf(events.slice(0, heard))).toEqual(all.slice(0, heard))
    }
  })

  it('reaches every level, and says nothing but whom and how much', () => {
    const marks = games.flatMap(doubtsOf).filter((doubt) => doubt !== null)
    expect(new Set(marks.map((m) => m.level))).toEqual(new Set([1, 2, 3]))
    for (const mark of marks) expect(Object.keys(mark).sort()).toEqual(['level', 'target'])
  })
})
