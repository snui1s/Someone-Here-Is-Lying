import { describe, expect, it } from 'vitest'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, resolveNight, resolveVote, say } from '../engine/game.ts'
import type { Difficulty, PublicEvent, Role } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 400 }, (_, i) => playGame(`a${i}`, level))
  cache.set(level, known)
  return known
}
/** Everything said, apart from a gasp or a joke here and there: nobody takes those up. */
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
const average = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / list.length

describe('voting out loud', () => {
  it('everyone declares one vote with a reason, and the count follows the last word of each', () => {
    for (const g of games('normal')) {
      for (const result of g.state.events) {
        if (result.type !== 'vote') continue
        const said = speeches(g).filter((s) => s.day === result.day)
        const declared = said.filter((s) => s.round === 'ballot' && s.intent.type !== 'snap')
        expect(declared.map((s) => s.speaker).sort()).toEqual(result.votes.map((v) => v.voter).sort())
        const last = new Map(said.flatMap((s) => (s.intent.type === 'vote' ? [[s.speaker, s.intent.target] as const] : [])))
        for (const v of result.votes) expect(last.get(v.voter)).toBe(v.target)
      }
    }
  })

  it('lets each player change at most once, to someone else, and it does happen', () => {
    let moved = 0
    let days = 0
    for (const g of games('normal')) {
      days += g.state.events.filter((e) => e.type === 'vote').length
      const seen = new Set<string>()
      for (const s of speeches(g)) {
        // An outburst can break into any round.
        if (s.round !== 'recount' || s.intent.type === 'snap') continue
        if (s.intent.type !== 'vote') throw new Error('only votes belong to the recount')
        expect(s.intent.from).not.toBeNull()
        expect(s.intent.from).not.toBe(s.intent.target)
        expect(seen.has(`${s.day}:${s.speaker}`)).toBe(false)
        seen.add(`${s.day}:${s.speaker}`)
        moved++
      }
    }
    expect(moved / days).toBeGreaterThan(0.4)
    expect(moved / days).toBeLessThan(2.5)
  })

  it('is enforced by the engine', () => {
    const roles: Role[] = ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager']
    const day = resolveNight(endIntro(createGameWithRoles('normal', roles)), { kill: 7, guard: 6, inspect: 0 })
    const vote = (target: number, from: number | null = null) => ({ type: 'vote', target, reason: { kind: 'gut' }, from }) as const
    expect(() => say(day, 1, 'ballot', vote(2))).toThrow()
    const open = endDiscussion(day)
    expect(() => say(open, 1, 'ballot', vote(1))).toThrow()
    expect(() => say(open, 1, 'ballot', vote(7))).toThrow()
    expect(() => say(open, 1, 'recount', vote(2, 3))).toThrow()
    const once = say(open, 1, 'ballot', vote(2))
    expect(() => say(once, 1, 'ballot', vote(3))).toThrow()
    const twice = say(once, 1, 'recount', vote(3, 2))
    expect(() => say(twice, 1, 'recount', vote(2, 3))).toThrow()
    expect(() => resolveVote(twice, [0, 1, 2, 3, 4, 5, 6].map((voter) => ({ voter, target: voter === 0 ? 1 : 0 })))).toThrow()
  })
})

describe('arguing', () => {
  it.each(LEVELS)('fills the first day, longer with ten players, in %s', (level) => {
    const first = games(level).map((g) => speeches(g).filter((s) => s.day === 1).length)
    const [least, most] = level === 'easy' ? [30, 36] : [40, 48]
    expect(average(first)).toBeGreaterThanOrEqual(least)
    expect(average(first)).toBeLessThanOrEqual(most)
  })

  it('never lets anyone speak twice in a row within an argument', () => {
    for (const g of games('normal')) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const before = all[i - 1]
        if ((s.round === 'clash' || s.round === 'rebuttal') && before?.round === s.round && before.day === s.day) {
          expect(s.speaker).not.toBe(before.speaker)
        }
      })
    }
  })

  it('is mostly people answering each other, not remarks into the air', () => {
    const talk = games('normal').flatMap(speeches).filter((s) => s.round === 'clash' || s.round === 'rebuttal')
    const share = (types: readonly string[]) => talk.filter((s) => types.includes(s.intent.type)).length / talk.length
    // Now and then someone has nothing to add once a point has been made twice.
    expect(share(['remark'])).toBeLessThan(0.04)
    expect(share(['deny', 'press', 'side', 'dispute', 'accept', 'accuse'])).toBeGreaterThan(0.75)
    for (const type of ['deny', 'press', 'side', 'dispute', 'accuse']) expect(share([type]), type).toBeGreaterThan(0.01)
    // Rarer, since nobody lets go of whoever has their vote.
    expect(share(['accept'])).toBeGreaterThan(0.004)
  })

  it('reacts only to things that were really said that day', () => {
    for (const g of games('normal')) {
      const all = speeches(g)
      all.forEach(({ intent, speaker, day }, index) => {
        const today = all.slice(0, index).filter((s) => s.day === day)
        const attacked = (by: number, on: number) =>
          today.some(({ speaker: who, intent: i }) =>
            who === by &&
            (((i.type === 'accuse' || i.type === 'question' || i.type === 'press' || i.type === 'vote' || i.type === 'dispute' || i.type === 'contest' || i.type === 'snap' || i.type === 'float' || i.type === 'bequeath' || i.type === 'spring' || i.type === 'unmask' || (i.type === 'claim_result' && i.isWolf)) && i.target === on) ||
              (i.type === 'claim_result' && i.rival === on) ||
              (i.type === 'side' && i.against === on)))
        // A friend who would not help is told what one thinks of that.
        const turnedDown = today.some((s) => 'accuser' in intent && s.speaker === intent.accuser && s.intent.type === 'refuse' && s.intent.target === speaker)
        if (intent.type === 'deny' && intent.accuser !== null) {
          // A false inspection from an earlier day still hangs over its target.
          const exposed = all.slice(0, index).some((s) => s.speaker === intent.accuser && s.intent.type === 'claim_result' && s.intent.isWolf && s.intent.target === speaker)
          expect(attacked(intent.accuser, speaker) || exposed || turnedDown).toBe(true)
        }
        if (intent.type === 'press') expect(attacked(speaker, intent.target)).toBe(true)
        if (intent.type === 'accept') expect(today.some((s) => s.speaker === intent.target && ((s.intent.type === 'deny' && (s.intent.accuser === speaker || s.intent.also?.includes(speaker))) || (s.intent.type === 'accuse' && s.intent.answers === speaker)))).toBe(true)
        if (intent.type === 'side') {
          expect(new Set([speaker, intent.with, intent.against]).size).toBe(3)
          expect(attacked(intent.with, intent.against) || attacked(intent.against, intent.with)).toBe(true)
        }
        if (intent.type === 'dispute') {
          expect(all.slice(0, index).some((s) => s.speaker === intent.target &&
            ((intent.role === 'seer' && s.intent.type === 'claim_result') || (intent.role === 'bodyguard' && s.intent.type === 'claim_guard') || ((s.intent.type === 'claim_role' || s.intent.type === 'introduce' || s.intent.type === 'contest') && s.intent.role === intent.role) || (s.intent.type === 'snap' && s.intent.blurt === intent.role)))).toBe(true)
        }
      })
    }
  })
})

describe('pretending', () => {
  const claimers = (level: Difficulty, test: (s: Speech) => boolean) =>
    games(level).flatMap((g) => [...new Set(speeches(g).filter(test).map((s) => s.speaker))].map((id) => g.state.players[id]!.role))
  const share = (roles: readonly Role[], role: Role) => roles.filter((r) => r === role).length / roles.length

  it.each(LEVELS)('the wolf, the jester and sometimes a villager pose as the seer in %s', (level) => {
    const roles = claimers(level, (s) => s.intent.type === 'claim_result')
    expect(new Set(roles)).toEqual(new Set(level === 'easy' ? ['wolf', 'seer', 'jester', 'villager'] : [...new Set(roles)]))
    expect(share(roles, 'seer')).toBeGreaterThan(0.35)
    expect(share(roles, 'seer')).toBeLessThan(0.85)
    // The cub is as much a wolf as the other one.
    const wolves = roles.filter(isWolf).length / roles.length
    expect(wolves).toBeGreaterThan(0.08)
    expect(share(roles, 'villager')).toBeGreaterThan(0.02)
    expect(share(roles, 'villager')).toBeLessThan(wolves)
  })

  it.each(LEVELS)('a cornered wolf may pose as the jester in %s, but the claim alone proves nothing', (level) => {
    const roles = claimers(level, (s) => s.intent.type === 'claim_role' && s.intent.role === 'jester')
    expect(roles.length).toBeGreaterThan(10)
    const wolves = roles.filter(isWolf).length / roles.length
    expect(wolves).toBeGreaterThan(0.25)
    expect(wolves).toBeLessThan(0.9)
  })

  it('nobody poses as a role that is not in the game', () => {
    for (const g of games('easy')) {
      expect(speeches(g).some((s) => s.intent.type === 'claim_guard' || (s.intent.type === 'claim_role' && s.intent.role === 'bodyguard'))).toBe(false)
    }
  })

  it('a pretender keeps the story going instead of stopping after one result', () => {
    let kept = 0
    for (const level of LEVELS) for (const g of games(level)) {
      const count = new Map<number, number>()
      for (const s of speeches(g)) if (s.intent.type === 'claim_result') count.set(s.speaker, (count.get(s.speaker) ?? 0) + 1)
      for (const [id, n] of count) if (n > 1 && g.state.players[id]!.role !== 'seer') kept++
    }
    expect(kept).toBeGreaterThan(10)
  })

  it('no one reports two results for the same night or the same player', () => {
    for (const level of LEVELS) for (const g of games(level)) {
      const nights = new Set<string>()
      const targets = new Set<string>()
      for (const { speaker, intent } of speeches(g)) {
        if (intent.type !== 'claim_result') continue
        expect(nights.has(`${speaker}:${intent.night}`)).toBe(false)
        expect(targets.has(`${speaker}:${intent.target}`)).toBe(false)
        nights.add(`${speaker}:${intent.night}`)
        targets.add(`${speaker}:${intent.target}`)
      }
    }
  })
})
