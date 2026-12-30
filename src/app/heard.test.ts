import { describe, expect, it } from 'vitest'
import { heardWith } from './heard.ts'
import type { FeedItem } from './session.ts'

const speech = { kind: 'speech', day: 1, round: 1, speaker: 0, text: '', answers: null, vote: null, rise: 0, snapped: false, doubts: null, twist: null } satisfies FeedItem

describe('what is heard with a message', () => {
  it('tells a vote from other talk, and lets the question marks follow', () => {
    expect(heardWith(speech)).toEqual([['message', 0]])
    expect(heardWith({ ...speech, vote: 3 })).toEqual([['vote', 0]])
    const [line, marks] = heardWith({ ...speech, doubts: { target: 3, level: 2 } })
    expect(line).toEqual(['message', 0])
    expect(marks![0]).toBe('doubt')
    expect(marks![1]).toBeGreaterThan(0)
  })

  it('rings only for somebody who is gone', () => {
    expect(heardWith({ kind: 'dawn', day: 1, died: null, lastWords: null })).toEqual([])
    expect(heardWith({ kind: 'dawn', day: 1, died: 2, lastWords: null })).toEqual([['gone', 0]])
    expect(heardWith({ kind: 'vote', day: 1, votes: [], eliminated: null, guilty: null, lastWords: null })).toEqual([])
    expect(heardWith({ kind: 'over' })).toEqual([])
  })
})
