import { describe, expect, it } from 'vitest'
import { createGame, createGameWithRoles, endDiscussion, endIntro, playerView, publicGame, resolveDrag, resolveNight, resolveVote } from './game.ts'
import type { GameState, PlayerId, Role } from './types.ts'

// 0 wolf, 1 second wolf or cub, 2 seer, 3 bodyguard, 4 jester, 5-9 villagers
const PACK: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const CUB: Role[] = PACK.map((r, i) => (i === 1 ? 'cub' : r))
const night = (s: GameState, kill: PlayerId, inspect = 5) =>
  resolveNight(s, { kill, ...(s.players[3]!.alive && { guard: s.lastGuard === 3 ? 4 : 3 }), ...(s.players[2]!.alive && { inspect }) })
const alive = (s: GameState) => s.players.filter((p) => p.alive).map((p) => p.id)
const vote = (s: GameState, target: PlayerId) =>
  resolveVote(endDiscussion(s), alive(s).map((voter) => ({ voter, target: voter === target ? alive(s).find((id) => id !== target)! : target })))
const start = (roles: Role[], mode: 'normal' | 'hard' = 'hard') => endIntro(createGameWithRoles(mode, roles))
const last = (s: GameState) => s.events.at(-1)

describe('two wolves', () => {
  it('deals ten players on normal and hard, and one cub on hard only', () => {
    const count = (s: GameState, role: Role) => s.players.filter((p) => p.role === role).length
    const normal = createGame('a', 'normal')
    expect([normal.players.length, count(normal, 'wolf'), count(normal, 'cub'), count(normal, 'villager')]).toEqual([10, 2, 0, 5])
    const hard = createGame('a', 'hard')
    expect([hard.players.length, count(hard, 'wolf'), count(hard, 'cub'), count(hard, 'villager')]).toEqual([10, 1, 1, 5])
    expect(createGame('a', 'easy').players).toHaveLength(8)
  })

  it('lets wolves know each other, and nobody else know them', () => {
    const s = start(PACK)
    expect(playerView(s, 0).pack).toEqual([1])
    expect(playerView(s, 1).pack).toEqual([0])
    for (const id of [2, 3, 4, 5]) expect(playerView(s, id)).not.toHaveProperty('pack')
    expect(JSON.stringify(publicGame(s))).not.toMatch(/pack|wolf"/)
  })

  it('shares one kill a night and never spends it on the pack', () => {
    const s = start(PACK)
    expect(() => night(s, 1)).toThrow()
    expect(() => night(s, 0)).toThrow()
    expect(alive(night(s, 5))).toHaveLength(9)
  })

  it('goes on after one wolf is caught, says so, and ends once both are', () => {
    const first = vote(night(start(PACK), 5, 6), 0)
    expect(first).toMatchObject({ phase: 'night', winner: null })
    expect(last(first)).toMatchObject({ type: 'vote', eliminated: 0, wolf: true })
    // The other wolf still kills.
    const second = vote(night(first, 6, 7), 1)
    expect(second).toMatchObject({ phase: 'over', winner: 'village' })
  })

  it('says when the one voted out was no wolf, and says nothing on a tie', () => {
    expect(last(vote(night(start(PACK), 5, 6), 7))).toMatchObject({ eliminated: 7, wolf: false })
    const s = endDiscussion(night(start(PACK), 5, 6))
    const ids = alive(s)
    const tied = resolveVote(s, ids.map((voter, i) => ({ voter, target: ids[(i + 1) % ids.length]! })))
    expect(last(tied)).toMatchObject({ eliminated: null, wolf: null })
  })

  it('is won by the wolves as soon as they match everyone else', () => {
    const s = { ...start(PACK), players: start(PACK).players.map((p) => ({ ...p, alive: [0, 1, 5, 6, 7].includes(p.id) })) }
    expect(resolveNight(s, { kill: 5 })).toMatchObject({ phase: 'over', winner: 'wolf' })
    const six = { ...s, players: s.players.map((p) => ({ ...p, alive: p.alive || p.id === 8 })) }
    expect(resolveNight(six, { kill: 5 })).toMatchObject({ phase: 'discussion', winner: null })
  })

  it('shows the seer a cub as a wolf', () => {
    expect(night(start(CUB), 5, 1).seerResults).toEqual([{ day: 1, target: 1, isWolf: true }])
  })
})

describe('the cub', () => {
  const caught = () => vote(night(start(CUB), 5, 6), 1)

  it('takes someone along when voted out, which the guard cannot stop', () => {
    const s = caught()
    expect(s.phase).toBe('drag')
    expect(last(s)).toMatchObject({ type: 'vote', eliminated: 1, wolf: true })
    // Player 3 was guarded last night.
    const after = resolveDrag(s, 3)
    expect(after).toMatchObject({ phase: 'night', day: 2 })
    expect(last(after)).toEqual({ type: 'drag', day: 1, by: 1, victim: 3 })
    expect(alive(after)).toEqual([0, 2, 4, 6, 7, 8, 9])
  })

  it('cannot take a wolf, the dead or itself', () => {
    for (const id of [0, 1, 5]) expect(() => resolveDrag(caught(), id)).toThrow()
  })

  it('does nothing of the kind when killed by the count, or as an ordinary wolf', () => {
    expect(vote(night(start(CUB), 5, 6), 0).phase).toBe('night')
    expect(() => resolveDrag(vote(night(start(CUB), 5, 6), 0), 6)).toThrow()
  })

  it('still loses if it was the last wolf, even with a victim', () => {
    const s = start(CUB)
    const alone = { ...s, players: s.players.map((p) => (p.id === 0 ? { ...p, alive: false } : p)) }
    const after = resolveDrag(vote(night(alone, 5, 6), 1), 2)
    expect(after).toMatchObject({ phase: 'over', winner: 'village' })
    expect(after.events.at(-2)).toMatchObject({ type: 'drag', victim: 2 })
  })

  it('can win the game for the pack by taking the right person', () => {
    const s = start(CUB)
    const few = { ...s, players: s.players.map((p) => ({ ...p, alive: [0, 1, 5, 6, 7].includes(p.id) })), phase: 'discussion' as const }
    // Two wolves and three others: the cub leaves, takes one, and one wolf faces two.
    expect(resolveDrag(vote(few, 1), 5)).toMatchObject({ phase: 'night' })
    const fewer = { ...few, players: few.players.map((p) => (p.id === 7 ? { ...p, alive: false } : p)) }
    expect(resolveDrag(vote(fewer, 1), 5)).toMatchObject({ phase: 'over', winner: 'wolf' })
  })

  it('does not let a jester win by being taken along', () => {
    expect(resolveDrag(caught(), 4)).toMatchObject({ phase: 'night', winner: null })
  })
})
