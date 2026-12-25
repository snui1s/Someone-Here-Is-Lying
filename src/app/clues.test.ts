import { describe, expect, it } from 'vitest'
import { claimedIn, speaksFor } from '../brain/facts.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { PublicEvent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { findClues } from './clues.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const all = LEVELS.flatMap((level) =>
  Array.from({ length: 120 }, (_, i) => {
    const { state } = playGame(`clue${i}`, level)
    return { level, state, clues: findClues(publicGame(state), state.players.map((p) => p.role)) }
  }),
)

describe('clues about the pack waiting for the bodyguard', () => {
  const waits = all.flatMap((g) => g.clues.filter((c) => /เปิดตัวแล้วรอดคืนที่/.test(c.text)).map((clue) => ({ ...g, clue })))

  it('turn up, but not where nobody can be guarded', () => {
    expect(waits.length).toBeGreaterThan(5)
    expect(waits.filter((w) => w.level === 'easy')).toHaveLength(0)
  })

  it('are about the first two nights after the seer spoke up, and point at both', () => {
    for (const { state, clue } of waits) {
      const claimed = state.events.find((e): e is Speech => e.type === 'speech' && e.speaker === clue.player && e.intent.type === 'claim_result')!
      const [first, second] = clue.events.map((i) => state.events[i]!)
      expect(first).toMatchObject({ type: 'dawn', day: claimed.day + 1 })
      expect(first?.type === 'dawn' && first.died !== null && first.died !== clue.player).toBe(true)
      expect(second).toMatchObject({ type: 'dawn', day: claimed.day + 2, died: clue.player })
    }
  })
})

describe('clues about a story that does not fit', () => {
  it('name a pretender who had taken the other seer at their word', () => {
    const found = all.flatMap(({ state, clues }) => clues.filter((c) => /ก่อนหน้านั้นเคยเชื่อ/.test(c.text)).map((clue) => ({ state, clue })))
    expect(found.length).toBeGreaterThan(2)
    for (const { state, clue } of found) {
      expect(clue.role).not.toBe('seer')
      const at = clue.events[0]!
      expect(state.events[at]).toMatchObject({ type: 'speech', speaker: clue.player, intent: { type: 'claim_result' } })
      const before = state.events.slice(0, at).filter((e): e is Speech => e.type === 'speech')
      const backed = state.players.find((p) => clue.text.includes(`เคยเชื่อ ${p.name} `))!
      expect(before.some((e) => e.speaker === backed.id && claimedIn(e.intent) === 'seer')).toBe(true)
      expect(before.some((e) => e.speaker === clue.player && (speaksFor(e.intent, backed.id) || JSON.stringify(e.intent).includes(`:${backed.id}`)))).toBe(true)
    }
    expect(found.some(({ clue }) => isWolf(clue.role))).toBe(true)
  })
})
