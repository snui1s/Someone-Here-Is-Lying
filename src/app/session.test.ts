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
    for (const word of ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'winner', 'thought', 'suspicion', 'intent']) {
      expect(visible).not.toContain(word)
    }
    for (const t of truthOf('one').thoughts) expect(visible).not.toContain(t.text)
    expect(roleCounts).toEqual({ wolf: 2, seer: 1, cub: 0, bodyguard: 1, jester: 1, villager: 5 })
  })

  it('the feed ends by saying only that the game is over', () => {
    expect(open('one').feed.at(-1)).toEqual({ kind: 'over' })
  })

  it('reports a search that found nothing', () => {
    expect(openCase('one', 'normal', 0)).toEqual({ found: false, attempts: 0 })
  })
})

describe('stats', () => {
  const pressure = (seed: string) => {
    const { feed, stress } = open(seed)
    const last = new Map<number, number>()
    return feed.flatMap((item, index) => {
      if (item.kind !== 'speech') return []
      const now = stress[index]![item.speaker]!
      const before = last.get(item.speaker) ?? 0
      last.set(item.speaker, now)
      return [{ rise: item.rise, now, before }]
    })
  }

  it('gives every player a stress level in percent at every step', () => {
    const { feed, stress } = open('one')
    expect(stress).toHaveLength(feed.length)
    for (const row of stress) {
      expect(row).toHaveLength(10)
      for (const level of row) expect(Number.isInteger(level) && level >= 0 && level <= 100).toBe(true)
    }
    expect(stress[0]).toEqual(Array(10).fill(0))
  })

  it('marks a line with how much the speaker’s stress rose since they last spoke, and never with a fall', () => {
    const all = ['one', 'two', 'three'].flatMap(pressure)
    for (const { rise, now, before } of all) expect(rise).toBe(Math.max(0, now - before))
    expect(all.some((l) => l.rise > 0)).toBe(true)
    expect(all.some((l) => l.rise === 0)).toBe(true)
  })

  it('shows the same stress the reveal reports later', () => {
    const { feed, stress, submit } = open('one')
    const spoken = feed.flatMap((item, index) => (item.kind === 'speech' ? [stress[index]![item.speaker]] : []))
    const revealed = submit(truthOf('one').roles).timeline.flatMap((t) => (t.text !== null ? [Math.round(t.stress! * 100)] : []))
    expect(spoken).toEqual(revealed)
  })

  it('stops moving once a player has left', () => {
    const { feed, stress } = open('one')
    feed.forEach((item, index) => {
      const gone = item.kind === 'dawn' ? item.died : item.kind === 'vote' ? item.eliminated : item.kind === 'drag' ? item.victim : null
      if (gone !== null) for (const row of stress.slice(index)) expect(row[gone]).toBe(stress[index - 1]![gone])
    })
  })

  it('gives each player four traits in percent', () => {
    for (const { traits } of open('one').players) {
      expect(Object.keys(traits).sort()).toEqual(['boldness', 'deceit', 'paranoia', 'talkative'])
      for (const level of Object.values(traits)) expect(Number.isInteger(level) && level >= 0 && level <= 100).toBe(true)
    }
  })
})

describe('answering', () => {
  it('a perfect answer wins', () => {
    const { roles } = truthOf('one')
    expect(open('one').submit(roles)).toMatchObject({ correct: 10, won: true, roles })
  })

  it('swapping two roles loses with six right', () => {
    const roles = [...truthOf('one').roles]
    const [a, b] = [roles.indexOf('wolf'), roles.indexOf('seer')]
    roles[a] = 'seer'
    roles[b] = 'wolf'
    expect(open('one').submit(roles)).toMatchObject({ correct: 8, won: false })
  })

  it('rejects an answer with the wrong number of roles and lets the player fix it', () => {
    const session = open('one')
    expect(() => session.submit(Array<Role>(10).fill('villager'))).toThrow()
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

describe('the pack in the reveal', () => {
  it('reads the final headcount as a wolf win only when the wolves won', () => {
    let seen = 0
    for (let i = 0; i < 40; i++) {
      const { roles } = truthOf(`end-${i}`, 'normal')
      const { clues, winner } = open(`end-${i}`, 'normal').submit(roles)
      if (!clues.some((c) => c.text.startsWith('เกมจบตอนเหลือ'))) continue
      seen++
      expect(winner).toBe('wolf')
    }
    expect(seen).toBeGreaterThan(3)
  })

  it('names the drag, the friendships and the verdicts as clues', () => {
    const texts = Array.from({ length: 30 }, (_, i) => `pack-${i}`).flatMap((seed) => {
      const { roles } = truthOf(seed, 'hard')
      const { clues, timeline } = open(seed, 'hard').submit(roles)
      // Every clue must hold for the player it is about.
      for (const { player, text } of clues) if (/มีแค่ลูกหมาป่าที่ทำได้/.test(text)) expect(roles[player]).toBe('cub')
      expect(timeline.filter((t) => t.kind === 'drag').every((t) => t.thought !== null && t.target !== null)).toBe(true)
      return clues.map((c) => c.text)
    })
    for (const kind of [/มีแค่ลูกหมาป่าที่ทำได้/, /หมาป่าด้วยกัน/, /ประกาศว่าเป็นหมาป่า/]) expect(texts.some((t) => kind.test(t))).toBe(true)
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
