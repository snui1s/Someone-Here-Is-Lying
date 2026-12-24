import { describe, expect, it } from 'vitest'
import { speaksFor } from '../brain/facts.ts'
import { isWolf } from '../engine/game.ts'
import type { Difficulty, PublicEvent, Role } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 500 }, (_, i) => playGame(`pack${i}`, level))
  cache.set(level, known)
  return known
}
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech')
const roleOf = (g: PlayedGame, id: number) => g.state.players[id]!.role
const pack = (g: PlayedGame) => g.state.players.filter((p) => isWolf(p.role)).map((p) => p.id)

describe('lying with a purpose', () => {
  it.each(['normal', 'hard'] as const)('no longer throws the game away in %s', (level) => {
    const posed = games(level).filter((g) => speeches(g).some((s) => pack(g).includes(s.speaker) && s.intent.type === 'claim_result'))
    const won = posed.filter((g) => g.state.winner === 'wolf').length / posed.length
    expect(posed.length).toBeGreaterThan(50)
    expect(won).toBeGreaterThan(0.2)
  })

  it('never names a friend as a wolf when posing as the seer', () => {
    for (const g of games('normal')) for (const { speaker, intent } of speeches(g)) {
      if (intent.type === 'claim_result' && intent.isWolf && pack(g).includes(speaker)) expect(pack(g)).not.toContain(intent.target)
    }
  })

  it('sometimes sacrifices a friend, and sometimes stands up for one', () => {
    let voted = 0
    let defended = 0
    for (const g of games('normal')) for (const { speaker, intent } of speeches(g)) {
      if (!pack(g).includes(speaker) || !('target' in intent) || !pack(g).includes(intent.target)) continue
      if (intent.type === 'vote') voted++
      if (intent.type === 'defend') defended++
    }
    expect(voted).toBeGreaterThan(20)
    expect(defended).toBeGreaterThan(20)
  })
})

describe('a wolf’s vote', () => {
  /** Every vote a wolf declares, with what was said that day before it. Someone who has just fallen apart votes in anger. */
  const ballots = () =>
    (['normal', 'hard'] as const).flatMap((level) =>
      games(level).slice(0, 250).flatMap((g) =>
        speeches(g).flatMap((s, i) => {
          if (s.round !== 'ballot' || s.intent.type !== 'vote' || !pack(g).includes(s.speaker)) return []
          const today = speeches(g).slice(0, i).filter((e) => e.day === s.day)
          return today.some((e) => e.speaker === s.speaker && e.intent.type === 'snap') ? [] : [{ g, by: s.speaker, target: s.intent.target, today }]
        }),
      ),
    )

  it('gives up its partner only while nobody else is further ahead', () => {
    const given = ballots().filter(({ g, target }) => pack(g).includes(target))
    expect(given.length).toBeGreaterThan(100)
    for (const { g, target, today } of given) {
      const votes = (id: number) => today.filter((e) => e.intent.type === 'vote' && e.intent.target === id).length
      const others = g.state.players.filter((p) => !pack(g).includes(p.id)).map((p) => votes(p.id))
      expect(votes(target)).toBeGreaterThanOrEqual(Math.max(...others))
    }
  })

  it('does not go to someone it spoke up for last, unless something big has come out', () => {
    const turned = ballots().map(({ by, target, today }) => {
      const at = today.findLastIndex(({ speaker, intent }) => speaker === by && intent.type !== 'vote' && intent.type !== 'plead' && (('target' in intent && intent.target === target) || (intent.type === 'side' && (intent.with === target || intent.against === target))))
      if (at < 0 || !speaksFor(today[at]!.intent, target)) return false
      return !today.slice(at + 1).some(({ speaker, intent }) => (intent.type === 'claim_result' && intent.target === target) || (speaker === target && ['snap', 'claim_role', 'claim_result', 'claim_guard', 'contest'].includes(intent.type)))
    })
    expect(turned.length).toBeGreaterThan(1000)
    expect(turned.filter(Boolean).length / turned.length).toBeLessThan(0.015)
  })
})

describe('threats', () => {
  const threats = () => games('hard').flatMap((g) => speeches(g).flatMap((s, i) => (s.intent.type === 'threaten' ? [{ g, s, i, target: s.intent.target }] : [])))

  it('come mostly from a real cub, but never prove it', () => {
    const roles = threats().map(({ g, s }) => roleOf(g, s.speaker))
    const cubs = roles.filter((r) => r === 'cub').length / roles.length
    expect(roles.length).toBeGreaterThan(80)
    expect(cubs).toBeGreaterThan(0.4)
    expect(cubs).toBeLessThan(0.85)
    expect(new Set<Role>(roles).size).toBeGreaterThanOrEqual(3)
  })

  it('exist only where there can be a cub', () => {
    for (const level of ['easy', 'normal'] as const) for (const g of games(level)) expect(speeches(g).some((s) => s.intent.type === 'threaten')).toBe(false)
  })

  it('are made once, by someone in trouble, and never against a friend', () => {
    const seen = new Set<string>()
    for (const { g, s, i, target } of threats()) {
      const key = `${games('hard').indexOf(g)}:${s.speaker}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
      if (isWolf(roleOf(g, s.speaker))) expect(pack(g)).not.toContain(target)
      const before = speeches(g).slice(0, i)
      const named = before.some((e) => e.intent.type === 'claim_result' && e.intent.isWolf && e.intent.target === s.speaker)
      const against = new Set(before.filter((e) => e.day === s.day && (('target' in e.intent && e.intent.target === s.speaker) || (e.intent.type === 'claim_result' && e.intent.rival === s.speaker))).map((e) => e.speaker))
      const sided = before.filter((e) => e.day === s.day && e.intent.type === 'side' && e.intent.against === s.speaker).length
      // A jester who knows the game puts on the act sooner.
      expect(named || against.size + sided >= (roleOf(g, s.speaker) === 'jester' ? 2 : 3)).toBe(true)
    }
  })

  it('raise the stress of whoever is named', () => {
    const rises = threats().flatMap(({ g, s, i, target }) => {
      const later = speeches(g).findIndex((e, k) => k > i && e.speaker === target && e.day === s.day)
      const earlier = speeches(g).findLastIndex((e, k) => k < i && e.speaker === target)
      if (later < 0 || earlier < 0) return []
      const spoken = g.thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
      return [spoken[later]!.stress - spoken[earlier]!.stress]
    })
    expect(rises.reduce((a, b) => a + b, 0) / rises.length).toBeGreaterThan(0.1)
  })
})

describe('the drag', () => {
  it('follows every cub voted out, often takes whoever exposed it, and is explained', () => {
    let exposers = 0
    let named = 0
    for (const g of games('hard')) {
      g.state.events.forEach((e, i) => {
        const next = g.state.events[i + 1]
        if (e.type === 'vote') expect(next?.type === 'drag').toBe(e.eliminated !== null && roleOf(g, e.eliminated) === 'cub')
        if (e.type !== 'drag') return
        expect(isWolf(roleOf(g, e.victim))).toBe(false)
        expect(g.thoughts.filter((t) => t.kind === 'drag' && t.player === e.by && t.target === e.victim)).toHaveLength(1)
        const by = speeches(g).filter((s) => s.intent.type === 'claim_result' && s.intent.isWolf && s.intent.target === e.by).map((s) => s.speaker)
        const living = by.filter((id) => !g.state.events.slice(0, i).some((x) => (x.type === 'dawn' && x.died === id) || (x.type === 'vote' && x.eliminated === id)))
        if (living.length === 0) return
        named++
        if (living.includes(e.victim)) exposers++
      })
    }
    expect(exposers / named).toBeGreaterThan(0.7)
  })
})
