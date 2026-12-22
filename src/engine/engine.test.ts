import { describe, expect, it } from 'vitest'
import {
  createGame,
  createGameWithRoles,
  endDiscussion,
  endIntro,
  playerView,
  publicGame,
  resolveNight,
  resolveVote,
  speakingOrder,
} from './game.ts'
import { createRng, pick } from './rng.ts'
import type { GameState, NightActions, PlayerId, Role, Vote } from './types.ts'

// 0 wolf, 1 seer, 2 bodyguard, 3 jester, 4-7 villagers
const FULL: Role[] = ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager']

const start = () => endIntro(createGameWithRoles('full', FULL))
const night = (s: GameState, a: NightActions) => resolveNight(s, a)
const alive = (s: GameState) => s.players.filter((p) => p.alive).map((p) => p.id)

/** Every living player votes `target`; `target` votes `fallback`. */
function allVote(s: GameState, target: PlayerId, fallback: PlayerId): Vote[] {
  return alive(s).map((voter) => ({ voter, target: voter === target ? fallback : target }))
}
const vote = (s: GameState, target: PlayerId, fallback: PlayerId) =>
  resolveVote(endDiscussion(s), allVote(s, target, fallback))
/** Two-way tie: nobody leaves. Needs an even number of living players. */
function tie(s: GameState): GameState {
  const ids = alive(s)
  const [a, b] = ids as [PlayerId, PlayerId]
  const votes = ids.map((voter, i) => {
    if (voter === a) return { voter, target: b }
    if (voter === b) return { voter, target: a }
    return { voter, target: i % 2 === 0 ? a : b }
  })
  return resolveVote(endDiscussion(s), votes)
}
const withDead = (s: GameState, ...dead: PlayerId[]): GameState => ({
  ...s,
  players: s.players.map((p) => (dead.includes(p.id) ? { ...p, alive: false } : p)),
})
const dawn = (s: GameState) => s.events.filter((e) => e.type === 'dawn').at(-1)

describe('setup', () => {
  const count = (s: GameState, r: Role) => s.players.filter((p) => p.role === r).length

  it.each(['normal', 'hard'] as const)('deals the full role set on %s', (difficulty) => {
    const s = createGame('a', difficulty)
    expect(s.players).toHaveLength(8)
    expect(['wolf', 'seer', 'bodyguard', 'jester', 'villager'].map((r) => count(s, r as Role))).toEqual([1, 1, 1, 1, 4])
  })

  it('deals wolf, seer, jester and five villagers on easy', () => {
    const s = createGame('a', 'easy')
    expect([count(s, 'wolf'), count(s, 'seer'), count(s, 'jester'), count(s, 'villager')]).toEqual([1, 1, 1, 5])
  })

  it('same seed and difficulty give the same game', () => {
    expect(createGame('seed-7', 'hard')).toEqual(createGame('seed-7', 'hard'))
  })

  it('seeds spread the wolf over every seat', () => {
    const seats = new Set(
      Array.from({ length: 200 }, (_, i) => createGame(`s${i}`, 'normal').players.findIndex((p) => p.role === 'wolf')),
    )
    expect(seats.size).toBe(8)
  })

  it('starts at night 1', () => {
    expect(start()).toMatchObject({ day: 1, phase: 'night', winner: null, events: [] })
  })
})

describe('night', () => {
  it('kills the target and announces only who died', () => {
    const s = night(start(), { kill: 4, guard: 2, inspect: 0 })
    expect(alive(s)).not.toContain(4)
    expect(dawn(s)).toEqual({ type: 'dawn', day: 1, died: 4 })
    expect(s.phase).toBe('discussion')
  })

  it('first successful guard saves and the bodyguard learns it', () => {
    const s = night(start(), { kill: 4, guard: 4, inspect: 0 })
    expect(alive(s)).toHaveLength(8)
    expect(dawn(s)).toEqual({ type: 'dawn', day: 1, died: null })
    expect(playerView(s, 2).bodyguard).toEqual({ lastGuard: 4, save: { day: 1, target: 4 } })
  })

  it('bodyguard may save themself', () => {
    const s = night(start(), { kill: 2, guard: 2, inspect: 0 })
    expect(alive(s)).toHaveLength(8)
  })

  it('after the first save, the bodyguard dies instead of the guarded target', () => {
    let s = tie(night(start(), { kill: 4, guard: 4, inspect: 0 }))
    s = night(s, { kill: 5, guard: 5, inspect: 0 })
    expect(alive(s)).toContain(5)
    expect(alive(s)).not.toContain(2)
    expect(dawn(s)).toEqual({ type: 'dawn', day: 2, died: 2 })
  })

  it('after the first save, a self-guarding bodyguard just dies', () => {
    let s = tie(night(start(), { kill: 4, guard: 4, inspect: 0 }))
    s = night(s, { kill: 2, guard: 2, inspect: 0 })
    expect(dawn(s)).toMatchObject({ died: 2 })
  })

  it('a missed guard does not use up the save', () => {
    let s = tie(withDead(night(start(), { kill: 4, guard: 5, inspect: 0 }), 7))
    s = night(s, { kill: 5, guard: 6, inspect: 0 })
    expect(dawn(s)).toMatchObject({ died: 5 })
    expect(playerView(s, 2).bodyguard?.save).toBeNull()
  })

  it('rejects guarding the same player two nights in a row but allows it after a gap', () => {
    const s1 = tie(withDead(night(start(), { kill: 4, guard: 5, inspect: 0 }), 7))
    expect(() => night(s1, { kill: 6, guard: 5, inspect: 0 })).toThrow()
    const s2 = vote(night(s1, { kill: 6, guard: 1, inspect: 0 }), 1, 2)
    expect(() => night(s2, { kill: 3, guard: 5 })).not.toThrow()
  })

  it.each([
    ['wolf targets itself', { kill: 0, guard: 2, inspect: 0 }],
    ['seer inspects itself', { kill: 4, guard: 2, inspect: 1 }],
    ['bodyguard skips', { kill: 4, inspect: 0 }],
    ['seer skips', { kill: 4, guard: 2 }],
    ['unknown target', { kill: 9, guard: 2, inspect: 0 }],
  ] as [string, NightActions][])('rejects when %s', (_name, actions) => {
    expect(() => night(start(), actions)).toThrow()
  })

  it('rejects a dead target', () => {
    expect(() => night(withDead(start(), 4), { kill: 4, guard: 2, inspect: 0 })).toThrow()
  })

  it('does not ask dead or absent roles to act', () => {
    expect(() => night(withDead(start(), 1, 2), { kill: 4 })).not.toThrow()
    expect(() => night(endIntro(createGameWithRoles('easy', ['wolf', 'seer', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager'])), { kill: 4, inspect: 0 })).not.toThrow()
  })
})

describe('seer', () => {
  it.each([
    [0, true],
    [3, false],
    [4, false],
  ])('inspecting %i reports wolf=%s', (target, isWolf) => {
    const s = night(start(), { kill: 7, guard: 2, inspect: target })
    expect(playerView(s, 1).seerResults).toEqual([{ day: 1, target, isWolf }])
  })

  it('gets nothing when killed that night', () => {
    const s = night(start(), { kill: 1, guard: 2, inspect: 0 })
    expect(playerView(s, 1).seerResults).toEqual([])
  })

  it('gets the result when saved that night', () => {
    const s = night(start(), { kill: 1, guard: 1, inspect: 0 })
    expect(playerView(s, 1).seerResults).toHaveLength(1)
  })
})

describe('vote', () => {
  const morning = () => night(start(), { kill: 7, guard: 2, inspect: 0 })

  it('removes the unique top scorer and records who voted for whom', () => {
    const s = vote(morning(), 4, 5)
    expect(alive(s)).not.toContain(4)
    expect(s.events.at(-1)).toMatchObject({ type: 'vote', day: 1, eliminated: 4, votes: expect.arrayContaining([{ voter: 4, target: 5 }]) })
    expect(s).toMatchObject({ phase: 'night', day: 2 })
  })

  it('removes a plurality winner without a majority', () => {
    const s = endDiscussion(morning())
    const targets: Record<number, number> = { 0: 4, 1: 4, 2: 4, 3: 5, 4: 5, 5: 6, 6: 1 }
    const next = resolveVote(s, alive(s).map((voter) => ({ voter, target: targets[voter]! })))
    expect(next.events.at(-1)).toMatchObject({ eliminated: 4 })
  })

  it('removes nobody on a tie', () => {
    const s = tie(night(start(), { kill: 4, guard: 4, inspect: 0 }))
    expect(alive(s)).toHaveLength(8)
    expect(s.events.at(-1)).toMatchObject({ eliminated: null })
    expect(s.phase).toBe('night')
  })

  it.each([
    ['a self vote', (v: Vote[]) => v.map((x) => (x.voter === 1 ? { voter: 1, target: 1 } : x))],
    ['a missing voter', (v: Vote[]) => v.slice(1)],
    ['a double voter', (v: Vote[]) => [...v.slice(1), v[1]!]],
    ['a dead voter', (v: Vote[]) => [...v, { voter: 7, target: 1 }]],
    ['a dead target', (v: Vote[]) => v.map((x) => (x.voter === 1 ? { voter: 1, target: 7 } : x))],
  ])('rejects %s', (_name, corrupt) => {
    const s = endDiscussion(morning())
    expect(() => resolveVote(s, corrupt(allVote(s, 4, 5)))).toThrow()
  })

  it('cannot vote before discussion ends or act at night during the day', () => {
    expect(() => resolveVote(morning(), allVote(morning(), 4, 5))).toThrow()
    expect(() => night(morning(), { kill: 4, guard: 4, inspect: 0 })).toThrow()
  })
})

describe('game end', () => {
  const morning = () => night(start(), { kill: 7, guard: 2, inspect: 0 })

  it('village wins when the wolf is voted out', () => {
    expect(vote(morning(), 0, 1)).toMatchObject({ phase: 'over', winner: 'village' })
  })

  it('jester wins when voted out', () => {
    expect(vote(morning(), 3, 1)).toMatchObject({ phase: 'over', winner: 'jester' })
  })

  it('wolf wins the collision: jester voted out leaving two with the wolf', () => {
    const s = withDead(morning(), 1, 2, 4, 5)
    expect(vote(s, 3, 6)).toMatchObject({ phase: 'over', winner: 'wolf' })
  })

  it('jester still wins when voted out leaving three', () => {
    const s = withDead(morning(), 1, 2, 4)
    expect(vote(s, 3, 6)).toMatchObject({ winner: 'jester' })
  })

  it('wolf wins when a night kill leaves two', () => {
    const s = night(withDead(start(), 1, 2, 3, 4, 5), { kill: 6 })
    expect(s).toMatchObject({ phase: 'over', winner: 'wolf' })
  })

  it('wolf wins when a vote leaves two', () => {
    const s = withDead(morning(), 1, 2, 3, 4)
    expect(vote(s, 5, 6)).toMatchObject({ phase: 'over', winner: 'wolf' })
  })

  it('announces the end without naming a winner and accepts nothing afterwards', () => {
    const s = vote(morning(), 0, 1)
    expect(s.events.at(-1)).toEqual({ type: 'gameOver', day: 1 })
    expect(() => night(s, { kill: 4, guard: 4, inspect: 0 })).toThrow()
    expect(() => endDiscussion(s)).toThrow()
  })

  it('always ends within seven nights under random legal play', () => {
    for (let game = 0; game < 500; game++) {
      const rng = createRng(`random-${game}`, 'test')
      let s = endIntro(createGame(`random-${game}`, game % 2 ? 'normal' : 'easy'))
      while (s.phase !== 'over') {
        expect(s.day).toBeLessThanOrEqual(7)
        const others = (self: Role) => alive(s).filter((id) => s.players[id]!.role !== self)
        const bg = s.players.find((p) => p.role === 'bodyguard' && p.alive)
        const seer = s.players.find((p) => p.role === 'seer' && p.alive)
        s = night(s, {
          kill: pick(rng, others('wolf')),
          ...(bg && { guard: pick(rng, alive(s).filter((id) => id !== playerView(s, bg.id).bodyguard!.lastGuard)) }),
          ...(seer && { inspect: pick(rng, others('seer')) }),
        })
        if (s.phase === 'discussion') {
          const ids = alive(s)
          s = resolveVote(endDiscussion(s), ids.map((voter) => ({ voter, target: pick(rng, ids.filter((t) => t !== voter)) })))
        }
      }
      expect(s.winner).not.toBeNull()
    }
  })
})

describe('secrecy', () => {
  const played = (roles: Role[]) =>
    night(endIntro(createGameWithRoles('full', roles)), { kill: 7, guard: 6, inspect: 0 })

  it('a view holds only public facts plus own role', () => {
    const view = playerView(played(FULL), 4)
    expect(Object.keys(view).sort()).toEqual(['day', 'events', 'mode', 'phase', 'players', 'role', 'self'])
    expect(view.players.every((p) => Object.keys(p).sort().join() === 'alive,id,name')).toBe(true)
  })

  it('a view does not change when hidden roles are swapped', () => {
    const swapped: Role[] = ['jester', 'bodyguard', 'seer', 'wolf', 'villager', 'villager', 'villager', 'villager']
    const a = night(endIntro(createGameWithRoles('full', FULL)), { kill: 7, guard: 6, inspect: 5 })
    const b = night(endIntro(createGameWithRoles('full', swapped)), { kill: 7, guard: 6, inspect: 5 })
    expect(playerView(a, 4)).toEqual(playerView(b, 4))
    expect(publicGame(a)).toEqual(publicGame(b))
  })

  it('mutating a view cannot touch the game', () => {
    const s = played(FULL)
    ;(playerView(s, 4).events as unknown[]).length = 0
    ;(publicGame(s).events as unknown[]).length = 0
    expect(s.events).toHaveLength(1)
  })

  it('the public game carries no roles or winner', () => {
    expect(Object.keys(publicGame(played(FULL))).sort()).toEqual(['events', 'mode', 'players'])
  })
})

describe('speaking order', () => {
  it('is a shuffle of the living players', () => {
    const s = withDead(start(), 2, 5)
    const order = speakingOrder(s, createRng('x', 'order'))
    expect([...order].sort()).toEqual(alive(s))
  })
})
