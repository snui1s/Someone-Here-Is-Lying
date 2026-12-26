import { describe, expect, it } from 'vitest'
import { attackedBy, strikes } from '../brain/facts.ts'
import { stressOf } from '../brain/stress.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { Difficulty, PublicEvent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`snap${i}`, level))
  cache.set(level, known)
  return known
}
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const isSnap = (e: PublicEvent | undefined): e is Speech => e?.type === 'speech' && e.intent.type === 'snap'
/** Every breakdown, with where it happened in the log. */
const snaps = (level: Difficulty) =>
  games(level).flatMap((g) => g.state.events.flatMap((e, at) => (isSnap(e) ? [{ g, at, id: e.speaker, day: e.day, intent: e.intent as Extract<Speech['intent'], { type: 'snap' }> }] : [])))
const stressAt = (g: PlayedGame, events: number, id: number) =>
  stressOf({ ...publicGame(g.state), events: g.state.events.slice(0, events) }, id, g.personalities[id]!)

describe('breaking down', () => {
  it('happens at once, and only when stress has reached 100 percent', () => {
    for (const g of games('normal').slice(0, 60)) {
      const done = new Set<string>()
      g.state.events.forEach((e, at) => {
        if (e.type !== 'speech') return
        if (isSnap(e)) {
          expect(stressAt(g, at, e.speaker)).toBe(1)
          done.add(`${e.day}:${e.speaker}`)
        }
        const target = attackedBy(e.intent)
        if (target === null || stressAt(g, at + 1, target) < 1 || done.has(`${e.day}:${target}`)) return
        // Others may go first when one outburst sets off another.
        const next = g.state.events.slice(at + 1, at + 4)
        expect(isSnap(next[0])).toBe(true)
        expect(next.some((n) => isSnap(n) && n.speaker === target)).toBe(true)
      })
    }
  })

  it.each(LEVELS)('is something to look out for, not an everyday thing, in %s', (level) => {
    const rate = share(games(level).map((g) => g.state.events.some(isSnap)))
    // A point rests once two people have made it, so fewer are hounded until they break.
    expect(rate).toBeGreaterThan(level === 'easy' ? 0.1 : 0.28)
    expect(rate).toBeLessThan(0.8)
  })

  it('comes at most once a day, lasts until night, and leaves them half as tense the next morning', () => {
    for (const { g, at, id, day } of snaps('hard')) {
      const rest = g.state.events.slice(at + 1)
      expect(rest.some((e) => isSnap(e) && e.speaker === id && e.day === day)).toBe(false)
      const night = rest.findIndex((e) => e.type === 'dawn' || e.type === 'gameOver')
      expect(stressAt(g, at + 1 + night, id)).toBe(1)
      const morning = rest[night]
      if (morning?.type === 'dawn' && morning.died !== id) expect(stressAt(g, at + 2 + night, id)).toBeLessThan(0.8)
    }
  })

  it('may make anyone shout that they are the wolf, so it proves nothing', () => {
    const shouted = snaps('hard').filter((s) => s.intent.blurt === 'wolf').map(({ g, id }) => isWolf(g.state.players[id]!.role))
    expect(shouted.length).toBeGreaterThan(20)
    expect(share(shouted)).toBeGreaterThan(0.08)
    expect(share(shouted)).toBeLessThan(0.6)
  })

  it('turns the vote into revenge, and nobody talks them out of it', () => {
    const revenge: boolean[] = []
    for (const level of ['normal', 'hard'] as const) for (const { g, at, id, day } of snaps(level)) {
      const today = g.state.events.filter((e): e is Speech => e.type === 'speech' && e.day === day)
      const after = g.state.events.slice(at + 1).filter((e): e is Speech => e.type === 'speech' && e.day === day && e.speaker === id && e.intent.type === 'vote')
      for (const { intent } of after) {
        if (intent.type !== 'vote') continue
        expect(intent.from).toBeNull()
        revenge.push(today.some((s) => s.speaker === intent.target && attackedBy(s.intent) === id))
      }
    }
    expect(revenge.length).toBeGreaterThan(30)
    expect(share(revenge)).toBeGreaterThan(0.6)
  })

  it('names someone, or comes from someone who was pushed for all to see', () => {
    for (const level of LEVELS) for (const { g, at, id, day, intent } of snaps(level)) {
      if (intent.blurt === null) continue
      expect(g.state.events.slice(0, at).some((e) => e.type === 'speech' && e.day === day && e.speaker === intent.target && strikes(e.intent, id))).toBe(true)
    }
  })

  it('is answered with something about it, not with an old story', () => {
    const ABOUT = ['snapped', 'blurted_wolf', 'claimed_cub', 'same_role', 'late_claim', 'fake_seer', 'changed_story', 'retracted', 'seer_said']
    let answers = 0
    for (const level of LEVELS) for (const { g, at, id, day, intent } of snaps(level)) {
      const next = g.state.events.slice(at + 1, at + 3).find((e): e is Speech => e.type === 'speech' && e.day === day && e.speaker === intent.target)
      if (next?.intent.type !== 'accuse' || next.intent.target !== id) continue
      // Whoever has fallen apart themself hits out at anyone.
      if (g.state.events.some((e) => isSnap(e) && e.day === day && e.speaker === next.speaker)) continue
      answers++
      expect(ABOUT).toContain(next.intent.reason.kind)
    }
    expect(answers).toBeGreaterThan(20)
  })

  it('stops the table in its tracks', () => {
    const noticed = snaps('normal').flatMap(({ g, at, id, day }) => {
      const next = g.state.events.slice(at + 1).filter((e): e is Speech => e.type === 'speech' && e.day === day && e.intent.type !== 'vote').slice(0, 3)
      if (next.length < 3) return []
      return [next.some(({ intent }) => ('target' in intent && intent.target === id) || (intent.type === 'deny' && (intent.accuser === id || intent.also?.includes(id))) || (intent.type === 'side' && (intent.with === id || intent.against === id)))]
    })
    expect(noticed.length).toBeGreaterThan(20)
    expect(share(noticed)).toBeGreaterThan(0.75)
  })
})
