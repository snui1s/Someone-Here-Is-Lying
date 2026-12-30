import { describe, expect, it, vi } from 'vitest'
import type { Difficulty, Role } from '../engine/types.ts'
import { curate, type Curated } from '../sim/curate.ts'
import { doubtsOf } from './doubt.ts'
import { openCase, type Session } from './session.ts'
import { tiesOf } from './ties.ts'

/** Finding a game takes many tries and always ends at the same one, so each is looked for only once. */
vi.mock('../sim/curate.ts', async (original) => {
  const real = await original<typeof import('../sim/curate.ts')>()
  const known = new Map<string, Curated>()
  const curate: typeof real.curate = (seed, difficulty, maxAttempts = real.MAX_ATTEMPTS) => {
    const key = JSON.stringify([seed, difficulty, maxAttempts])
    const found = known.get(key) ?? real.curate(seed, difficulty, maxAttempts)
    known.set(key, found)
    return found
  }
  return { ...real, curate }
})

function open(seed: string, difficulty: Difficulty = 'normal'): Session {
  const result = openCase(seed, difficulty)
  if (!result.found) throw new Error('expected a game')
  return result.session
}
function truthOf(seed: string, difficulty: Difficulty = 'normal') {
  const result = curate(seed, difficulty)
  if (!result.found) throw new Error('expected a game')
  return { roles: result.game.state.players.map((p) => p.role), thoughts: result.game.thoughts, whispers: result.game.whispers, state: result.game.state }
}

function curateOf(seed: string, difficulty: Difficulty) {
  const result = curate(seed, difficulty)
  if (!result.found) throw new Error('expected a game')
  return result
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

describe('a line that answers an earlier one', () => {
  it('quotes what that person said shortly before on the same day, and only when others spoke in between', () => {
    const quoted = ['one', 'two', 'three'].flatMap((seed) => {
      const { feed } = open(seed)
      return feed.flatMap((item, index) => (item.kind === 'speech' && item.answers ? [{ item, answers: item.answers, before: feed.slice(0, index) }] : []))
    })
    expect(quoted.length).toBeGreaterThan(0)
    for (const { item, answers, before } of quoted) {
      expect(answers.speaker).not.toBe(item.speaker)
      expect(before.at(-1)).not.toMatchObject({ speaker: answers.speaker })
      expect(before.slice(-6)).toContainEqual(expect.objectContaining({ kind: 'speech', day: item.day, speaker: answers.speaker, text: answers.text }))
    }
  })
})

describe('the mark on a line that casts doubt', () => {
  it('is what everyone has heard so far, and gives away nothing but whom and how much', () => {
    for (const seed of ['one', 'two', 'three']) {
      const lines = open(seed).feed.flatMap((item) => (item.kind === 'speech' ? [item] : []))
      const { events } = truthOf(seed).state
      const expected = doubtsOf(events).filter((_, index) => events[index]!.type === 'speech')
      expect(lines.map((line) => line.doubts)).toEqual(expected)
      expect(lines.some((line) => line.doubts)).toBe(true)
      for (const { doubts, vote, speaker } of lines) {
        if (doubts === null) continue
        expect(Object.keys(doubts).sort()).toEqual(['level', 'target'])
        expect(vote).toBeNull()
        expect(doubts.target).not.toBe(speaker)
      }
    }
  })
})

describe('the wolves’ night chat', () => {
  const chat = (seed: string) => open(seed).feed.flatMap((item, index) => (item.kind === 'whisper' ? [{ item, index }] : []))

  it('comes before the morning it leads to, every night', () => {
    const { feed } = open('one')
    feed.forEach((item, index) => {
      if (item.kind !== 'dawn') return
      expect(feed[index - 1]).toMatchObject({ kind: 'whisper', day: item.day })
    })
  })

  it('holds a gap where a name was, and nothing about who the wolves are or whom they name', () => {
    for (const seed of ['one', 'two', 'three']) {
      const { whispers, state } = truthOf(seed)
      const items = chat(seed)
      expect(items).toHaveLength(whispers.length)
      items.forEach(({ item }, i) => {
        expect(Object.keys(item).sort()).toEqual(['alone', 'day', 'kind', 'voice', 'words'])
        expect(item.words).toEqual(whispers[i]!.words.map((w) => (typeof w === 'number' ? null : w)))
        for (const { name } of state.players) expect(item.words.join('')).not.toContain(name)
      })
      expect(items.some(({ item }) => item.words.includes(null))).toBe(true)
    }
  })

  it('tells the two writers apart by a number they keep, which was drawn at random', () => {
    const lowFirst = Array.from({ length: 14 }, (_, i) => {
      const seed = `pair${i}`
      const { whispers } = truthOf(seed)
      const voices = new Map<number, unknown>()
      chat(seed).forEach(({ item }, at) => {
        const { by } = whispers[at]!
        expect(voices.get(by) ?? item.voice).toBe(item.voice)
        voices.set(by, item.voice)
      })
      expect([...voices.values()].sort()).toEqual([1, 2])
      return voices.get(Math.min(...voices.keys())) === 1
    })
    // Were it always the first at the table, the number would say something about who it is.
    expect(new Set(lowFirst).size).toBe(2)
    for (const { item } of open('one', 'easy').feed.flatMap((i) => (i.kind === 'whisper' ? [{ item: i }] : []))) expect(item.voice).toBeNull()
  })

  it('says whether one wolf is left to write, which everyone can work out', () => {
    for (const { item } of open('one', 'easy').feed.flatMap((i) => (i.kind === 'whisper' ? [{ item: i }] : []))) expect(item.alone).toBe(true)
    const { feed } = open('one')
    let caught = 0
    for (const item of feed) {
      if (item.kind === 'vote' && item.guilty) caught++
      if (item.kind === 'whisper') expect(item.alone).toBe(caught > 0)
    }
  })

  it('is uncovered, writers and all, once the answer is in', () => {
    const { whispers, roles, state } = truthOf('one')
    const { chat: revealed } = open('one').submit(roles)
    expect(revealed.map((c) => [c.day, c.by])).toEqual(whispers.map((w) => [w.day, w.by]))
    revealed.forEach(({ text }, i) => {
      for (const word of whispers[i]!.words) expect(text).toContain(typeof word === 'number' ? state.players[word]!.name : word)
    })
  })
})

describe('last words', () => {
  const moments = (seed: string, difficulty: Difficulty = 'hard') =>
    open(seed, difficulty).feed.flatMap((item) => (item.kind === 'dawn' || item.kind === 'vote' || item.kind === 'drag' ? [item] : []))

  it('come with the moment someone leaves, and only then', () => {
    let dragged = 0
    for (const seed of ['one', 'two', 'three', 'four', 'five', 'six']) {
      const spoken = moments(seed).flatMap((item) => {
        const gone = item.kind === 'dawn' ? item.died : item.kind === 'vote' ? item.eliminated : item.victim
        expect(item.lastWords === null).toBe(gone === null)
        if (item.kind === 'drag') dragged++
        return item.lastWords === null ? [] : [item.lastWords]
      })
      const { game } = curateOf(seed, 'hard')
      expect(spoken).toEqual(game.lastWords.map((l) => l.words))
    }
    expect(dragged).toBeGreaterThan(0)
  })

  it('name no killer before the answer, not even as something else in the item', () => {
    for (const seed of ['one', 'two', 'three', 'four']) {
      for (const item of moments(seed, 'normal')) {
        if (item.kind === 'dawn') expect(Object.keys(item).sort()).toEqual(['day', 'died', 'kind', 'lastWords'])
        for (const { name } of open(seed).players) expect((item.lastWords ?? []).join('')).not.toContain(name)
      }
    }
  })

  it('get the name back once the answer is in, the way the speaker says it', () => {
    let named = 0
    for (let i = 0; i < 25; i++) {
      const { game } = curateOf(`named-${i}`, 'normal')
      const roles = game.state.players.map((p) => p.role)
      const milestones = open(`named-${i}`).submit(roles).timeline.filter((t) => t.kind === 'dawn' || t.kind === 'result')
      const told = milestones.flatMap((t) => (t.lastWords === null ? [] : [t.lastWords]))
      expect(told).toHaveLength(game.lastWords.length)
      game.lastWords.forEach(({ words, speaker, event }, index) => {
        if (!words.includes(null)) return expect(told[index]).toBe(words.join(''))
        named++
        const { day } = game.state.events[event]!
        const killer = game.thoughts.find((t) => t.kind === 'kill' && t.day === day)!.player
        // Everyone calls the one their aunt, and the youngest calls the rest by their seniority.
        const title = killer === 9 ? 'ป้า' : speaker === 1 ? 'พี่' : ''
        expect(told[index]).toBe(words.map((word) => word ?? title + game.state.players[killer]!.name).join(''))
      })
    }
    expect(named).toBeGreaterThan(3)
  })
})

describe('friends and ties', () => {
  it('shows the friendships everyone at the table knows about', () => {
    expect(open('one').friends).toEqual(truthOf('one').state.friends)
  })

  it('draws the web from what has been shown so far, and nothing later', () => {
    const { feed, ties } = open('one')
    expect(ties(1)).toEqual([])
    const { state } = truthOf('one')
    let heard = 0
    feed.forEach((item, index) => {
      if (item.kind !== 'meeting' && item.kind !== 'whisper') heard++
      expect(ties(index + 1)).toEqual(tiesOf(state.events.slice(0, heard)))
    })
    expect(ties(feed.length).length).toBeGreaterThan(5)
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

  it('gives each player five traits in percent', () => {
    for (const { traits } of open('one').players) {
      expect(Object.keys(traits).sort()).toEqual(['boldness', 'deceit', 'paranoia', 'talkative', 'wit'])
      for (const level of Object.values(traits)) expect(Number.isInteger(level) && level >= 0 && level <= 100).toBe(true)
    }
  })
})

describe('answering', () => {
  it('a perfect answer wins', () => {
    const { roles } = truthOf('one')
    expect(open('one').submit(roles)).toMatchObject({ score: 100, won: true, roles })
  })

  it('swapping two roles loses, and costs the points of both', () => {
    const roles = [...truthOf('one').roles]
    const [a, b] = [roles.indexOf('wolf'), roles.indexOf('seer')]
    roles[a] = 'seer'
    roles[b] = 'wolf'
    expect(open('one').submit(roles)).toMatchObject({ score: 60, won: false })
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
