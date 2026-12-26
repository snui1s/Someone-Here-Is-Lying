import { describe, expect, it } from 'vitest'
import { attackedBy, heldRoles, readFacts, stanceOn, UNIQUE_ROLES } from '../brain/facts.ts'
import { publicGame } from '../engine/game.ts'
import type { ClaimedRole, Difficulty, PublicEvent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`rival${i}`, level))
  cache.set(level, known)
  return known
}
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length

interface Clash {
  readonly game: PlayedGame
  readonly role: ClaimedRole
  readonly first: number
  readonly second: number
  readonly day: number
  /** The rest of that day's talk, votes left out. */
  readonly after: readonly Speech[]
  readonly all: readonly Speech[]
}

/** Every time a second living player lays claim to a role only one can hold, with most of the day still ahead. */
function clashes(level: Difficulty): Clash[] {
  return games(level).flatMap((game) => {
    const gone = new Set<number>()
    const all: Speech[] = []
    const found: Clash[] = []
    const speeches = game.state.events.filter((e): e is Speech => e.type === 'speech')
    for (const e of game.state.events) {
      if (e.type === 'dawn' && e.died !== null) gone.add(e.died)
      if (e.type === 'vote' && e.eliminated !== null) gone.add(e.eliminated)
      if (e.type === 'drag') gone.add(e.victim)
      if (e.type !== 'speech') continue
      const before = heldRoles(all)
      all.push(e)
      const role = heldRoles(all).get(e.speaker)?.role
      if (!role || !UNIQUE_ROLES.includes(role) || before.get(e.speaker)?.role === role || (e.round !== 1 && e.round !== 2)) continue
      const rivals = [...before].filter(([id, h]) => h.role === role && id !== e.speaker && !gone.has(id)).map(([id]) => id)
      if (rivals.length !== 1) continue
      const after = speeches.slice(all.length).filter((s) => s.day === e.day && s.intent.type !== 'vote')
      found.push({ game, role, first: rivals[0]!, second: e.speaker, day: e.day, after, all: speeches })
    }
    return found
  })
}
const about = (s: Speech, ids: readonly number[]) => {
  const i = s.intent
  return ['target' in i ? i.target : null, ...(i.type === 'side' ? [i.with, i.against] : []), ...(i.type === 'deny' ? [i.accuser, ...(i.also ?? [])] : [])].some((id) => id !== null && ids.includes(id))
}

describe('whom the table turns to over one role', () => {
  /** Everyone else's words about who holds it, for the rest of that day. True when they are against the one who came later. */
  const against = (level: Difficulty, types: readonly string[]) =>
    clashes(level).flatMap(({ first, second, after }) =>
      after.flatMap(({ speaker, intent }) => {
        const target = attackedBy(intent)
        const isAbout = intent.type === 'side' || intent.type === 'dispute' || ('reason' in intent && intent.reason.kind === 'same_role')
        return isAbout && types.includes(intent.type) && speaker !== first && speaker !== second && (target === first || target === second) ? [target === second] : []
      }),
    )

  it('rarely holds it against someone that their role was copied', () => {
    const blamed = LEVELS.flatMap((level) =>
      games(level).flatMap((game) => {
        const said: Speech[] = []
        return game.state.events.flatMap((e): boolean[] => {
          if (e.type !== 'speech') return []
          const held = heldRoles(said)
          said.push(e)
          if ((e.intent.type !== 'accuse' && e.intent.type !== 'vote') || e.intent.reason.kind !== 'same_role') return []
          const { target, reason } = e.intent
          // Between the two of them it is only natural, and whoever has made up their mind stands by it.
          const decided = said.slice(0, -1).some((s) => s.day === e.day && s.speaker === e.speaker && s.intent.type !== 'vote' && attackedBy(s.intent) === target)
          return decided || e.speaker === reason.with ? [] : [held.get(target)!.since > held.get(reason.with)!.since]
        })
      }),
    )
    expect(blamed.length).toBeGreaterThan(300)
    expect(share(blamed)).toBeGreaterThan(0.75)
  })

  it('has nobody back one of them and then pick the other the same day', () => {
    let picks = 0
    for (const level of LEVELS) for (const game of games(level)) {
      const said: Speech[] = []
      for (const e of game.state.events) {
        if (e.type !== 'speech') continue
        const past = readFacts({ ...publicGame(game.state), events: [...said] })
        said.push(e)
        const real = e.intent.type === 'side' && past.held.get(e.intent.with)?.role === 'seer' && past.held.get(e.intent.against)?.role === 'seer' ? e.intent.with : null
        if (real === null) continue
        picks++
        expect(stanceOn(past, e.speaker, real, e.day)).not.toBe('against')
        for (const other of past.seerClaimers) if (other !== real) expect(stanceOn(past, e.speaker, other, e.day), JSON.stringify(e)).not.toBe('for')
      }
    }
    expect(picks).toBeGreaterThan(50)
  })

  it('asks the one who came later to explain, not the one who had said so all along', () => {
    const asked = LEVELS.flatMap((level) => against(level, ['question']))
    expect(asked.length).toBeGreaterThan(40)
    expect(share(asked)).toBeGreaterThan(0.72)
  })

  it('doubts the later one more, though some doubt the first', () => {
    const doubted = LEVELS.flatMap((level) => against(level, ['accuse', 'side', 'dispute']))
    expect(doubted.length).toBeGreaterThan(100)
    expect(share(doubted)).toBeGreaterThan(0.62)
    expect(share(doubted)).toBeLessThan(0.9)
  })
})

describe('two players claiming one role', () => {
  it.each(LEVELS)('brings the first one back to claim it, in %s', (level) => {
    const answered = clashes(level).map(({ first, second, after }) => after.some((s) => s.speaker === first && (attackedBy(s.intent) === second || about(s, [second]))))
    expect(answered.length).toBeGreaterThan(15)
    expect(share(answered)).toBeGreaterThan(0.85)
  })

  it.each(LEVELS)('turns into a quarrel between the two, both ways, in %s', (level) => {
    const both = clashes(level).map(({ first, second, after }) => {
      const at = (a: number, b: number) => after.some((s) => s.speaker === a && about(s, [b]))
      return at(first, second) && at(second, first)
    })
    expect(share(both)).toBeGreaterThan(0.65)
  })

  it.each(LEVELS)('has the rest of the table weigh in, in %s', (level) => {
    const heard = clashes(level).map(({ first, second, after }) => {
      const others = after.filter((s) => s.speaker !== first && s.speaker !== second)
      const everyone = new Set(others.map((s) => s.speaker)).size
      // Late in a game there may be fewer than three others left.
      return new Set(others.filter((s) => about(s, [first, second])).map((s) => s.speaker)).size >= Math.min(3, everyone)
    })
    expect(share(heard)).toBeGreaterThan(0.75)
  })

  it('covers the bodyguard, which nobody used to notice', () => {
    // Few wolves take this name from someone who holds it, so one level alone has too few of them to count.
    const guards = [...clashes('normal'), ...clashes('hard')].filter((c) => c.role === 'bodyguard')
    expect(guards.length).toBeGreaterThan(20)
    expect(share(guards.map(({ first, second, after }) => after.some((s) => s.speaker === first && about(s, [second]))))).toBeGreaterThan(0.8)
  })

  it('splits the table more often than not when several people take sides', () => {
    const split = clashes('normal').flatMap(({ first, second, after }) => {
      const backed = after.flatMap((s) => (s.speaker !== first && s.speaker !== second && about(s, [first, second]) ? [attackedBy(s.intent)] : [])).filter((id) => id === first || id === second)
      return backed.length >= 3 ? [new Set(backed).size === 2] : []
    })
    expect(split.length).toBeGreaterThan(20)
    expect(share(split)).toBeGreaterThan(0.5)
  })

  it.each(LEVELS)('is still on the table the next morning if both live, in %s', (level) => {
    const remembered = clashes(level).flatMap(({ first, second, day, role, all }) => {
      const morning = all.filter((s) => s.day === day + 1 && s.round === 1)
      const still = heldRoles(all.filter((s) => s.day <= day))
      if (![first, second].every((id) => morning.some((s) => s.speaker === id) && still.get(id)?.role === role)) return []
      return [morning.some((s) => about(s, [first, second]))]
    })
    expect(share(remembered)).toBeGreaterThan(0.9)
  })

  it('never settles by itself who is lying', () => {
    const contests = games('hard').flatMap((g) =>
      g.state.events.flatMap((e) => (e.type === 'speech' && e.intent.type === 'contest' ? [{ role: e.intent.role, truth: g.state.players[e.speaker]!.role }] : [])),
    )
    const guards = contests.filter((c) => c.role === 'bodyguard')
    const honest = share(guards.map((c) => c.truth === 'bodyguard'))
    expect(guards.length).toBeGreaterThan(40)
    expect(honest).toBeGreaterThan(0.2)
    expect(honest).toBeLessThan(0.8)
  })

  it('only contests a role the other one really claimed, and at most twice a day', () => {
    for (const level of LEVELS) for (const g of games(level)) {
      const all = g.state.events.filter((e): e is Speech => e.type === 'speech')
      all.forEach((s, i) => {
        const { intent } = s
        if (intent.type !== 'contest') return
        expect(intent.target).not.toBe(s.speaker)
        expect(heldRoles(all.slice(0, i)).get(intent.target)?.role).toBe(intent.role)
        expect(all.slice(0, i).filter((e) => e.day === s.day && e.speaker === s.speaker && e.intent.type === 'contest').length).toBeLessThan(2)
      })
    }
  })

  it('leaves the fight alone once somebody has backed out of it', () => {
    for (const level of LEVELS) for (const g of games(level)) {
      const all = g.state.events.filter((e): e is Speech => e.type === 'speech')
      all.forEach((s, i) => {
        if (s.intent.type !== 'remark' || !/กันแน่|คนไหนจริง|โกหกเรื่อง|ช่วยพิสูจน์/.test(g.lines[i]!.text)) return
        const held = [...heldRoles(all.slice(0, i))]
        const fight = all.slice(0, i).findLast((e) => e.day === s.day && e.intent.type === 'contest')!
        const role = fight.intent.type === 'contest' ? fight.intent.role : null
        expect(held.filter(([id, h]) => id !== s.speaker && h.role === role).length, g.lines[i]!.text).toBeGreaterThanOrEqual(2)
      })
    }
  })

  it('lets a bluffer back down now and then', () => {
    const down = games('hard').flatMap((g) => g.state.events.flatMap((e) => (e.type === 'speech' && e.intent.type === 'claim_role' && e.intent.role === 'villager' ? [g.state.players[e.speaker]!.role] : [])))
    expect(down.length).toBeGreaterThan(5)
    for (const role of down) expect(['seer', 'bodyguard']).not.toContain(role)
  })
})
