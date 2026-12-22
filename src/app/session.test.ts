import { describe, expect, it } from 'vitest'
import type { Difficulty, Role } from '../engine/types.ts'
import { curate } from '../sim/curate.ts'
import { openCase, type Session } from './session.ts'

function open(seed: string, difficulty: Difficulty = 'normal'): Session {
  const result = openCase(seed, difficulty)
  if (!result.found) throw new Error('expected a game')
  return result.session
}
function truthOf(seed: string, difficulty: Difficulty = 'normal') {
  const result = curate(seed, difficulty)
  if (!result.found) throw new Error('expected a game')
  return { roles: result.game.state.players.map((p) => p.role), thoughts: result.game.thoughts }
}

describe('before the answer', () => {
  it('nothing reachable on the session mentions a role, a thought or a winner', () => {
    const session = open('one')
    const { roleCounts, ...rest } = session
    const visible = JSON.stringify(rest)
    for (const word of ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'winner', 'thought', 'suspicion', 'intent', 'personalit']) {
      expect(visible).not.toContain(word)
    }
    for (const t of truthOf('one').thoughts) expect(visible).not.toContain(t.text)
    expect(roleCounts).toEqual({ wolf: 1, seer: 1, bodyguard: 1, jester: 1, villager: 4 })
  })

  it('the feed ends by saying only that the game is over', () => {
    expect(open('one').feed.at(-1)).toEqual({ kind: 'over' })
  })

  it('reports a search that found nothing', () => {
    expect(openCase('one', 'normal', 0)).toEqual({ found: false, attempts: 0 })
  })
})

describe('answering', () => {
  it('a perfect answer wins', () => {
    const { roles } = truthOf('one')
    expect(open('one').submit(roles)).toMatchObject({ correct: 8, won: true, roles })
  })

  it('swapping two roles loses with six right', () => {
    const roles = [...truthOf('one').roles]
    const [a, b] = [roles.indexOf('wolf'), roles.indexOf('seer')]
    roles[a] = 'seer'
    roles[b] = 'wolf'
    expect(open('one').submit(roles)).toMatchObject({ correct: 6, won: false })
  })

  it('rejects an answer with the wrong number of roles and lets the player fix it', () => {
    const session = open('one')
    expect(() => session.submit(Array<Role>(8).fill('villager'))).toThrow()
    expect(session.submit(truthOf('one').roles).won).toBe(true)
  })

  it('accepts only one answer', () => {
    const session = open('one')
    session.submit(truthOf('one').roles)
    expect(() => session.submit(truthOf('one').roles)).toThrow()
  })

  it('pairs every line with the thought recorded when it was said', () => {
    const { timeline } = open('one').submit(truthOf('one').roles)
    const { thoughts } = truthOf('one')
    expect(timeline.filter((t) => t.thought !== null).map((t) => t.thought).sort()).toEqual(thoughts.map((t) => t.text).sort())
    const spoken = open('one').feed.flatMap((f) => (f.kind === 'speech' ? [f.text] : []))
    expect(timeline.flatMap((t) => (t.text !== null ? [t.text] : []))).toEqual(spoken)
  })
})

describe('clues', () => {
  it.each(['easy', 'normal', 'hard'] as const)('explain every special role in %s games and point at marked moments', (difficulty) => {
    for (let i = 0; i < 15; i++) {
      const seed = `clue-${i}`
      const { roles } = truthOf(seed, difficulty)
      const { clues, timeline } = open(seed, difficulty).submit(roles)
      const special = roles.flatMap((role, id) => (role === 'villager' ? [] : [id]))
      expect(new Set(clues.map((c) => c.player))).toEqual(new Set(special))
      expect(timeline.some((t) => t.clue)).toBe(true)
    }
  })
})
