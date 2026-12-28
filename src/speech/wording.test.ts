import { describe, expect, it } from 'vitest'
import { NAMES } from '../engine/game.ts'
import { EVENINGS } from './moods.ts'
import * as say from './phrases.ts'
import { reactionsOf } from './reactions.ts'
import { voiceOf } from './voices.ts'

/* Faults that made lines hard to follow once, looked for in every phrase there is. */

const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [])
const everyone = NAMES.map((_, id) => id)
const evenings = Object.entries(EVENINGS)
const EVERYTHING = [...leaves(say), ...leaves(EVENINGS), ...everyone.flatMap((id) => [...leaves(voiceOf(id)), ...leaves(reactionsOf(id))])]
const VOTES = [say.VOTE, say.VOTE_SAME, say.VOTE_AS_SAID, say.VOTE_ECHO, say.VOTE_INSTEAD, say.VOTE_MOVE, say.VOTE_MOVE_JESTER, ...evenings.map(([, { vote }]) => vote)].flat()
const bare = (phrase: string) => phrase.replace(/[?.]$/, '')

describe('a question', () => {
  it('still is one when the mark is gone, which nobody gets to see', () => {
    const asks = /ไหม|เหรอ|หรือ|ล่ะ|ใคร|อะไร|ทำไม|ไหน|ไหง|ไง|เมื่อไหร่|กี่|เนี่ยนะ|(พอใจ|ได้ยิน)ยัง$|(จริงอะ|ว่าไรนะ|ดิ)$/
    expect(EVERYTHING.filter((phrase) => phrase.endsWith('?') && !asks.test(bare(phrase)))).toEqual([])
  })

  it('has its mark at the end and nowhere else, where it would be printed', () => {
    expect(EVERYTHING.filter((phrase) => bare(phrase).includes('?'))).toEqual([])
  })
})

describe('who or what a phrase is about', () => {
  it('names whoever it stands up for, or nobody could tell later that it did', () => {
    expect([...say.SIDE, ...say.SIDE_BRIEF].filter((phrase) => !phrase.includes('{w}'))).toEqual([])
  })

  it('has whoever fights for a role say that it is theirs', () => {
    expect(say.CONTEST.filter((phrase) => !/คือ\{me\}|\{me\}นี่แหละ/.test(phrase))).toEqual([])
  })

  it('is told that somebody claims to be something, not that they told it to someone', () => {
    expect(EVERYTHING.filter((phrase) => /บอก\{(role|was|now)\}/.test(phrase))).toEqual([])
  })

  it('has the voter join in, not the one who is voted for', () => {
    expect(VOTES.filter((phrase) => /\{T\}(ด้วย|อีกคน|เหมือนกัน)/.test(phrase))).toEqual([])
  })

  it('has the voter go along with somebody, where the name just before is the one they vote for', () => {
    expect(say.VOTE_ALLY.filter((phrase) => /^[^{]*\{ally\}$/.test(phrase))).toEqual([])
  })

  it('never sounds like support when it is a vote against someone', () => {
    expect(VOTES.filter((phrase) => /(เสียง\{me\}|^เท|^ยก)ให้\{T\}|ไปทาง\{T\}/.test(phrase))).toEqual([])
  })

  it('leaves two people who are called with nothing to do in the sentence', () => {
    expect([...say.CALL_TWO, ...say.HEY_TWO].filter((phrase) => /น่ะ$|เดี๋ยวนะ$|\{who\}ด้วย/.test(phrase))).toEqual([])
  })

  it('says "me" in a topic only for whoever brought it up', () => {
    const personal = ['accused_me', 'voted_me', 'betrayed_me']
    expect(Object.entries(say.TOPIC).filter(([kind, phrases]) => !personal.includes(kind) && phrases.some((phrase) => phrase.includes('{me}')))).toEqual([])
  })

  it('can always be put so that "they" comes before any other name', () => {
    const early = (phrases: say.Phrases) => phrases.filter((phrase) => !/\{[xy]\}.*\{t\}/.test(phrase.slice(0, phrase.indexOf('{t}') + 3)))
    const spoken = ['cleared', 'no_death', 'friend']
    for (const bank of [say.NOTICED, say.POINT]) for (const [kind, phrases] of Object.entries(bank)) if (!spoken.includes(kind)) expect(early(phrases).length, kind).toBeGreaterThan(1)
  })
})

describe('the order of words', () => {
  it('never leaves the day hanging at the end', () => {
    expect(EVERYTHING.filter((phrase) => bare(phrase).endsWith('{on}'))).toEqual([])
  })

  it('has someone die after pointing at a player, not in spite of it', () => {
    expect(say.NOTICED.victim_suspected.filter((phrase) => phrase.includes('ทั้งที่'))).toEqual([])
  })
})

describe('a retort', () => {
  it.each(evenings)('is a whole reply by itself, and there are enough of them (%s)', (_, { quarrel: { reply } }) => {
    expect(reply.length).toBeGreaterThanOrEqual(8)
    // It answers anyone, over anything, and says nothing about what came before.
    for (const phrase of reply) expect(phrase).not.toMatch(/\{(?!me\}|you\})|ไปแล้ว|กี่รอบ/)
    for (const id of everyone) expect(reply.filter((phrase) => say.suits(phrase, id)).length, NAMES[id]).toBeGreaterThanOrEqual(3)
  })

  it('is there for everyone who has just been accused', () => {
    for (const id of everyone) expect(say.RETORT_ACCUSED.filter((phrase) => say.suits(phrase, id)).length, NAMES[id]).toBeGreaterThanOrEqual(3)
  })
})

it('gives no phrase a second home, which would take the place of the first', () => {
  const [phrase] = say.VOTE
  const home = everyone.filter((id) => say.suits(phrase!, id))
  expect(() => say.saidBy(everyone, [phrase!])).toThrow()
  expect(everyone.filter((id) => say.suits(phrase!, id))).toEqual(home)
})
