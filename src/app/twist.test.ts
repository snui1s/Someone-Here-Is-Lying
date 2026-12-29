import { describe, expect, it } from 'vitest'
import type { PublicEvent, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { twistsOf } from './twist.ts'

const [A, B, C, D, E] = [0, 1, 2, 3, 4] as const
const says = (speaker: number, intent: SpeechIntent, day = 1): PublicEvent => ({ type: 'speech', day, round: 1, speaker, intent })
const switched = { kind: 'switched', day: 1, from: C, to: D } as const
const charge = (target: number, type: 'accuse' | 'question' = 'accuse'): SpeechIntent => ({ type, target, reason: switched })
const vote = (target: number, from: number | null = null): SpeechIntent => ({ type: 'vote', target, reason: { kind: 'gut' }, from })
const marks = (...events: PublicEvent[]) => twistsOf(events)

describe('what makes everyone look up', () => {
  it('is a claim, and one that clashes with somebody still at the table', () => {
    const first: SpeechIntent = { type: 'claim_result', night: 1, target: C, isWolf: true }
    expect(marks(says(A, first), says(B, { type: 'claim_result', night: 1, target: D, isWolf: false }))).toEqual(['claim', 'clash'])
    const gone: PublicEvent = { type: 'dawn', day: 2, died: A }
    expect(marks(says(A, first), gone, says(B, { type: 'claim_role', role: 'seer' }, 2))).toEqual(['claim', null, 'claim'])
    // Saying it again is no news.
    expect(marks(says(A, first), says(A, { type: 'claim_result', night: 2, target: D, isWolf: false }, 2))).toEqual(['claim', null])
  })

  it('is the first to notice something, not whoever repeats it', () => {
    expect(marks(says(A, charge(E)), says(B, charge(E)), says(C, charge(D)))).toEqual(['spot', null, 'spot'])
    expect(marks(says(A, { type: 'accuse', target: E, reason: { kind: 'gut' } }))).toEqual([null])
  })

  it('is a slip, and a trap that closes', () => {
    expect(marks(says(A, { type: 'deny', accuser: B, slip: 'we' }), says(A, { type: 'deny', accuser: B, slip: 'we' }), says(A, { type: 'deny', accuser: B }))).toEqual(['slip', null, null])
    expect(marks(says(A, { type: 'spring', target: B, about: null }))).toEqual(['trap'])
  })

  it('is a vote that moves and changes who is ahead, not one that only adds to it', () => {
    const open = [says(A, vote(D)), says(B, vote(D)), says(C, vote(E))]
    expect(marks(...open, says(B, vote(E, D))).at(-1)).toBe('swing')
    expect(marks(...open, says(C, vote(D, E))).at(-1)).toBeNull()
    expect(marks(...open).every((mark) => mark === null)).toBe(true)
  })

  it('is several things joined into one story', () => {
    const story: SpeechIntent = { type: 'accuse', target: E, reason: switched, links: [{ kind: 'mismatch', day: 1, said: C, voted: D }] }
    expect(marks(says(A, story))).toEqual(['story'])
  })

  it('leaves the introductions alone', () => {
    expect(marks(says(A, { type: 'introduce', role: 'seer' }, 0))).toEqual([null])
  })
})

describe('in whole games', () => {
  const games = Array.from({ length: 40 }, (_, i) => playGame(`twist${i}`, 'normal').state.events)

  it('never waits for what comes later, or it would give it away', () => {
    for (const events of games.slice(0, 8)) {
      const all = twistsOf(events)
      for (let n = 1; n < events.length; n += 7) expect(twistsOf(events.slice(0, n))).toEqual(all.slice(0, n))
    }
  })

  it('stays rare enough to mean something', () => {
    const counts = games.map((events) => twistsOf(events).filter((mark) => mark !== null).length)
    const mean = counts.reduce((sum, n) => sum + n, 0) / counts.length
    expect(mean).toBeGreaterThan(4)
    expect(mean).toBeLessThan(11)
  })
})
