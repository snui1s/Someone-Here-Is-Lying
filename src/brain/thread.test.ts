import { describe, expect, it } from 'vitest'
import type { SpeechIntent } from '../engine/types.ts'
import { isNews, linkOf, peopleIn, putTo } from './thread.ts'

const GUT = { kind: 'gut' } as const
const line = (speaker: number, intent: SpeechIntent) => ({ speaker, intent })

describe('how one line follows another', () => {
  const accusation = line(1, { type: 'accuse', target: 2, reason: GUT })

  it.each<[string, ReturnType<typeof line>, ReturnType<typeof linkOf>]>([
    ['the accused answers', line(2, { type: 'deny', accuser: 1 }), 'reply'],
    ['the accused turns on someone else', line(2, { type: 'accuse', target: 3, reason: GUT }), 'same'],
    ['another joins in against the same one', line(3, { type: 'accuse', target: 2, reason: GUT }), 'same'],
    ['another goes after the accuser', line(3, { type: 'question', target: 1, reason: GUT }), 'reply'],
    ['another brings up someone else', line(3, { type: 'accuse', target: 4, reason: GUT }), 'jump'],
    ['another says nothing about anyone', line(3, { type: 'remark' }), 'jump'],
  ])('%s', (_, next, link) => expect(linkOf(accusation, next)).toBe(link))

  it('takes naming a suspect for a reply to whoever asked for one', () => {
    const asked = line(1, { type: 'question', target: 2, reason: GUT })
    expect(linkOf(asked, line(2, { type: 'accuse', target: 5, reason: GUT, answers: 1 }))).toBe('reply')
  })

  it('counts those only mentioned in a reason', () => {
    expect(peopleIn({ type: 'accuse', target: 2, reason: { kind: 'same_role', role: 'seer', with: 4 } })).toEqual([2, 4])
    expect(peopleIn({ type: 'accuse', target: 2, reason: { kind: 'seer_said', by: 5 } })).toEqual([2, 5])
  })
})

it('has only questions wait for one particular person', () => {
  for (const type of ['question', 'press'] as const) expect(putTo({ type, target: 3, reason: GUT })).toBe(3)
  expect(putTo({ type: 'plead', target: 3 })).toBe(3)
  expect(putTo({ type: 'accuse', target: 3, reason: GUT })).toBeNull()
})

it('takes a role, an inspection, a slip or an outburst for news, and a plain answer for none', () => {
  const news: SpeechIntent[] = [
    { type: 'claim_role', role: 'bodyguard' }, { type: 'claim_result', night: 1, target: 2, isWolf: false }, { type: 'claim_guard', night: 1, target: 2 },
    { type: 'snap', target: 2, blurt: null }, { type: 'threaten', target: 2 }, { type: 'deny', accuser: 2, slip: 'plan' },
  ]
  for (const intent of news) expect(isNews(intent), intent.type).toBe(true)
  expect(isNews({ type: 'deny', accuser: 2 })).toBe(false)
})
