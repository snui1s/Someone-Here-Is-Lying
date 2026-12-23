import { describe, expect, it } from 'vitest'
import { createGameWithRoles, publicGame } from '../engine/game.ts'
import type { PublicEvent, PublicGame, Role } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { allAssignments, isPossible, openingsOf, rank, solve } from './solver.ts'

const FULL: Role[] = ['wolf', 'seer', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const PACK: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']

/** A finished public game with the given log. `gone` lists everyone who left. */
function finished(events: PublicEvent[], mode: PublicGame['mode']): PublicGame {
  const base = publicGame(createGameWithRoles(mode, mode === 'easy' ? FULL : PACK))
  const gone = events.flatMap((e) => (e.type === 'dawn' ? [e.died] : e.type === 'vote' ? [e.eliminated] : e.type === 'drag' ? [e.victim] : []))
  return { ...base, players: base.players.map((p) => ({ ...p, alive: !gone.includes(p.id) })), events: [...events, { type: 'gameOver', day: 9 }] }
}
const possible = (game: PublicGame) => allAssignments(game.mode).filter((a) => isPossible(game, a))
const vote = (day: number, eliminated: number | null, wolf = false): PublicEvent => ({ type: 'vote', day, votes: [], eliminated, wolf: eliminated === null ? null : wolf })
const dawn = (day: number, died: number | null): PublicEvent => ({ type: 'dawn', day, died })
const drag = (day: number, by: number, victim: number): PublicEvent => ({ type: 'drag', day, by, victim })
const holders = (all: readonly (readonly Role[])[], role: Role) => new Set(all.map((a) => a.indexOf(role)))

describe('assignments', () => {
  it('enumerates every way to deal the roles, counting twin wolves once', () => {
    const counts = { easy: 336, normal: 15_120, hard: 30_240 } as const
    for (const mode of ['easy', 'normal', 'hard'] as const) {
      const all = allAssignments(mode)
      expect(all).toHaveLength(counts[mode])
      expect(new Set(all.map((a) => a.join())).size).toBe(counts[mode])
    }
  })
})

describe('hard facts', () => {
  it('nobody killed at night is a wolf', () => {
    const left = openingsOf(finished([dawn(1, 4), vote(1, 5, true), dawn(2, 6), vote(2, 7, true)], 'normal'))
    expect(left.map((o) => o.pack)).toEqual([[5, 7]])
  })

  it('an innocent vote that ends the game early took the jester', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5)], 'easy'))
    expect(holders(left, 'jester')).toEqual(new Set([5]))
  })

  it('someone innocent who left while the game went on is not the jester', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5), dawn(2, 6), vote(2, 7, true)], 'easy'))
    expect(left.length).toBeGreaterThan(0)
    expect(holders(left, 'jester').has(5)).toBe(false)
    expect(holders(left, 'wolf')).toEqual(new Set([7]))
  })

  it('the cub is whoever took someone along', () => {
    const left = openingsOf(finished([dawn(1, 4), vote(1, 5, true), drag(1, 5, 6), dawn(2, 7), vote(2, 8, true)], 'hard'))
    expect(left.map((o) => o.pack)).toEqual([[8, 5]])
  })

  it('a wolf voted out without taking anyone along was no cub', () => {
    const left = openingsOf(finished([dawn(1, 4), vote(1, 5, true), dawn(2, 6), vote(2, 7, true), drag(2, 7, 8)], 'hard'))
    expect(left.map((o) => o.pack)).toEqual([[5, 7]])
  })

  it('the wolves win only once they match the rest', () => {
    const events = [dawn(1, 2), vote(1, 3), dawn(2, 4), vote(2, 5), dawn(3, 6), vote(3, 7)]
    const packs = openingsOf(finished(events, 'normal')).map((o) => o.pack)
    // Four are left, so both wolves must be among them.
    expect(packs.length).toBeGreaterThan(0)
    for (const pack of packs) for (const id of pack) expect([0, 1, 8, 9]).toContain(id)
  })

  it('a night without a death means the bodyguard was alive that night', () => {
    const left = openingsOf(finished([dawn(1, 4), vote(1, 5), dawn(2, null), vote(2, 6, true), dawn(3, 7), vote(3, 8, true)], 'normal'))
    expect(left.length).toBeGreaterThan(0)
    for (const { guards } of left) for (const id of [4, 5]) expect(guards).not.toContain(id)
  })

  it('never rules out the truth in real games', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      for (let i = 0; i < 100; i++) {
        const { state } = playGame(`h${i}`, difficulty)
        expect(isPossible(publicGame(state), state.players.map((p) => p.role))).toBe(true)
      }
    }
  })
})

describe('solve', () => {
  it('finds the best few without listing every possibility', () => {
    const game = publicGame(playGame('rank', 'easy').state)
    const all = rank(game, 1000)
    expect(all).toHaveLength(possible(game).length)
    expect(all.every((r, i) => i === 0 || all[i - 1]!.score >= r.score)).toBe(true)
    expect(rank(game, 2)).toEqual(all.slice(0, 2))
    expect(solve(game)).toEqual({ best: all[0]!.roles, gap: all[0]!.score - all[1]!.score })
  })

  it('reads nothing but the public game', () => {
    const { state } = playGame('secret', 'normal')
    const game = publicGame(state)
    // Extra fields that would leak the truth must make no difference.
    const poisoned = { ...game, winner: 'nobody', players: game.players.map((p) => ({ ...p, role: 'wolf' })) }
    expect(solve(poisoned)).toEqual(solve(game))
  })

  it('finds the exact truth far more often than chance, on games it never trained on', () => {
    // Fails if the characters change and scripts/fit-solver.ts was not run again.
    let right = 0
    for (let i = 0; i < 200; i++) {
      const { state } = playGame(`held-out-${i}`, 'normal')
      if (solve(publicGame(state)).best.every((r, id) => r === state.players[id]!.role)) right++
    }
    expect(right).toBeGreaterThan(30)
  })

  it('refuses an unfinished game', () => {
    expect(() => solve(publicGame(createGameWithRoles('easy', FULL)))).toThrow()
  })
})
