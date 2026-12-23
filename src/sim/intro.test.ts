import { describe, expect, it } from 'vitest'
import { createGameWithRoles, endIntro, NAMES, resolveNight, say } from '../engine/game.ts'
import type { Difficulty, PublicEvent, Role } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 400 }, (_, i) => playGame(`i${i}`, level))
  cache.set(level, known)
  return known
}
const opening = (g: PlayedGame) => g.state.events.slice(0, g.state.events.findIndex((e) => e.type === 'dawn')) as Speech[]

describe('the morning before the first night', () => {
  it('lets everyone introduce themselves, then chat, with no death and no vote', () => {
    for (const g of games('normal')) {
      const first = opening(g)
      expect(first.every((e) => e.type === 'speech' && e.day === 0)).toBe(true)
      expect(first.slice(0, 10).every((s) => s.round === 'intro' && s.intent.type === 'introduce')).toBe(true)
      expect(first.slice(0, 10).map((s) => s.speaker).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(first.slice(10).every((s) => s.round === 'chat' && s.intent.type !== 'introduce')).toBe(true)
      expect(first.length - 10).toBeGreaterThanOrEqual(5)
    }
  })

  it('has everyone say their own name', () => {
    for (const g of games('easy').slice(0, 100)) for (const { speaker, round, text } of g.lines) {
      if (round === 'intro') expect(text).toContain(NAMES[speaker])
    }
  })

  it('makes no accusation out of nothing before anything has happened', () => {
    for (const g of games('hard')) {
      const fought = opening(g).some((s) => s.intent.type === 'contest')
      for (const { intent } of opening(g)) {
        // Two people calling themselves the same thing is the one quarrel that needs no night.
        if (intent.type === 'accuse') expect(intent.reason.kind).toBe('same_role')
        else if (intent.type === 'side' || intent.type === 'claim_role') expect(fought).toBe(true)
        else expect(['introduce', 'question', 'deny', 'dispute', 'press', 'accept', 'remark', 'contest']).toContain(intent.type)
      }
    }
  })

  it.each(LEVELS)('never settles a role by what someone calls themself in %s', (level) => {
    const by = new Map<string, Role[]>()
    for (const g of games(level)) for (const { speaker, intent } of opening(g)) {
      if (intent.type !== 'introduce') continue
      const said = String(intent.role)
      by.set(said, [...(by.get(said) ?? []), g.state.players[speaker]!.role])
    }
    const roles = new Set(games(level)[0]!.state.players.map((p) => p.role)).size
    expect(new Set(by.get('villager')).size).toBe(roles)
    expect(new Set(by.get('null')).size).toBe(roles)
    expect(new Set(by.get('seer')).size).toBeGreaterThanOrEqual(3)
    expect(by.get('villager')!.length / (400 * games(level)[0]!.state.players.length)).toBeGreaterThan(0.6)
    expect(by.has('wolf')).toBe(false)
    if (level === 'easy') expect(by.has('bodyguard')).toBe(false)
  })

  it('brings the introduction up later when a story changes', () => {
    let seen = 0
    for (const g of games('normal')) {
      const all = g.state.events.filter((e): e is Speech => e.type === 'speech')
      all.forEach(({ intent }, index) => {
        if (!('reason' in intent) || intent.reason.kind !== 'changed_story' || intent.type === 'press') return
        seen++
        const { was, now } = intent.reason
        const own = all.slice(0, index).filter((s) => s.speaker === intent.target).map((s) => s.intent)
        expect(own.some((i) => i.type === 'introduce' && i.role === was)).toBe(true)
        expect(own.some((i) => ((i.type === 'claim_role' || i.type === 'contest') && i.role === now) || (i.type === 'threaten' && now === 'cub') || (i.type === 'snap' && i.blurt === now) || (i.type === 'claim_result' && now === 'seer') || (i.type === 'claim_guard' && now === 'bodyguard'))).toBe(true)
      })
    }
    expect(seen).toBeGreaterThan(20)
  })

  it('is enforced by the engine', () => {
    const roles: Role[] = ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager']
    const fresh = createGameWithRoles('normal', roles)
    expect(fresh).toMatchObject({ day: 0, phase: 'intro' })
    expect(() => resolveNight(fresh, { kill: 7, guard: 6, inspect: 5 })).toThrow()
    expect(() => say(fresh, 1, 'intro', { type: 'vote', target: 2, reason: { kind: 'gut' }, from: null })).toThrow()
    expect(endIntro(fresh)).toMatchObject({ day: 1, phase: 'night' })
    expect(() => endIntro(endIntro(fresh))).toThrow()
  })
})
