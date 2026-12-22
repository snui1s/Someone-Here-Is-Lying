import { describe, expect, it } from 'vitest'
import { createGameWithRoles, publicGame } from '../engine/game.ts'
import type { PublicEvent, PublicGame, Role } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { allAssignments, isPossible, solve } from './solver.ts'

const FULL: Role[] = ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager']

/** A finished public game with the given log. `gone` lists everyone who left. */
function finished(events: PublicEvent[], gone: number[], mode: PublicGame['mode'] = 'full'): PublicGame {
  const base = publicGame(createGameWithRoles('full', FULL))
  return { ...base, mode, players: base.players.map((p) => ({ ...p, alive: !gone.includes(p.id) })), events: [...events, { type: 'gameOver', day: 9 }] }
}
const possible = (game: PublicGame) => allAssignments(game.mode).filter((a) => isPossible(game, a))
const vote = (day: number, eliminated: number | null): PublicEvent => ({ type: 'vote', day, votes: [], eliminated })
const dawn = (day: number, died: number | null): PublicEvent => ({ type: 'dawn', day, died })

describe('assignments', () => {
  it('enumerates every way to deal the roles', () => {
    expect(allAssignments('full')).toHaveLength(1680)
    expect(allAssignments('easy')).toHaveLength(336)
    expect(new Set(allAssignments('full').map((a) => a.join())).size).toBe(1680)
  })
})

describe('hard facts', () => {
  it('a night victim is not the wolf', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5)], [4, 5]))
    expect(left.some((a) => a[4] === 'wolf')).toBe(false)
  })

  it('someone voted out while the game went on is neither wolf nor jester', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5), dawn(2, 6), vote(2, 7)], [4, 5, 6, 7]))
    expect(left.some((a) => a[5] === 'wolf' || a[5] === 'jester')).toBe(false)
  })

  it('a vote that ends the game with three or more left took the wolf or the jester', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5)], [4, 5]))
    expect(new Set(left.map((a) => a[5]))).toEqual(new Set(['wolf', 'jester']))
  })

  it('in easy mode such a vote took the wolf or the jester too', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5)], [4, 5], 'easy'))
    expect(new Set(left.map((a) => a[5]))).toEqual(new Set(['wolf', 'jester']))
  })

  it('a night that ends the game leaves the wolf among the survivors', () => {
    const events = [dawn(1, 2), vote(1, 3), dawn(2, 4), vote(2, 5), dawn(3, 6), vote(3, null), dawn(4, 7)]
    const left = possible(finished(events, [2, 3, 4, 5, 6, 7]))
    expect(left.length).toBeGreaterThan(0)
    expect(left.every((a) => a[0] === 'wolf' || a[1] === 'wolf')).toBe(true)
  })

  it('a vote that leaves two means the wolf left or survived', () => {
    const events = [dawn(1, 2), vote(1, 3), dawn(2, 4), vote(2, 5), dawn(3, 6), vote(3, 7)]
    const wolves = new Set(possible(finished(events, [2, 3, 4, 5, 6, 7])).map((a) => a.indexOf('wolf')))
    expect(wolves).toEqual(new Set([0, 1, 7]))
  })

  it('a night without a death means the bodyguard was alive that night', () => {
    const left = possible(finished([dawn(1, 4), vote(1, 5), dawn(2, null), vote(2, 6)], [4, 5, 6]))
    expect(left.some((a) => a[4] === 'bodyguard' || a[5] === 'bodyguard')).toBe(false)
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
  it('ranks every possible assignment, best first', () => {
    const game = publicGame(playGame('rank', 'normal').state)
    const { ranking } = solve(game)
    expect(ranking).toHaveLength(possible(game).length)
    expect(ranking.every((r, i) => i === 0 || ranking[i - 1]!.score >= r.score)).toBe(true)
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
      if (solve(publicGame(state)).ranking[0]!.roles.every((r, id) => r === state.players[id]!.role)) right++
    }
    expect(right).toBeGreaterThan(30)
  })

  it('refuses an unfinished game', () => {
    expect(() => solve(publicGame(createGameWithRoles('full', FULL)))).toThrow()
  })
})
