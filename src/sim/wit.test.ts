import { describe, expect, it } from 'vitest'
import { decideBallot, decideNightTarget, decideRecount, decideSpeech } from '../brain/decide.ts'
import { attackedBy, readFacts, strikes } from '../brain/facts.ts'
import { hunt } from '../brain/hunt.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { leaned, tableMoodOf } from '../brain/table.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, Mode, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { WhisperWriter } from '../speech/whispers.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`wit${i}`, level))
  cache.set(level, known)
  return known
}
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const isSpeech = (e: PublicEvent): e is Speech => e.type === 'speech'

const [WOLF, PARTNER, SEER, GUARD, JESTER, A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const rolesFor = (mode: Mode): Role[] => ['wolf', mode === 'hard' ? 'cub' : 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const morning = (mode: Mode, night: { kill: PlayerId; guard?: PlayerId; inspect?: PlayerId }) => resolveNight(endIntro(createGameWithRoles(mode, rolesFor(mode))), { guard: GUARD, inspect: A, ...night })
/** The same choice by many temperaments that share one level of wit. */
const often = <T,>(s: GameState, id: PlayerId, wit: number, decide: (view: ReturnType<typeof playerView>, p: Personality, rng: ReturnType<typeof createRng>) => T): T[] =>
  Array.from({ length: 150 }, (_, i) => decide(playerView(s, id), { ...createPersonalities(`t${i}`, 'normal')[id]!, wit }, createRng(`t${i}`, 'mood')))

describe('wit', () => {
  it('is drawn apart from every other trait, and higher the harder the game', () => {
    const mean = (level: Difficulty) => {
      const all = Array.from({ length: 200 }, (_, i) => createPersonalities(`p${i}`, level)).flat()
      for (const { wit } of all) expect(wit >= 0 && wit <= 1).toBe(true)
      return all.reduce((sum, p) => sum + p.wit, 0) / all.length
    }
    expect(mean('easy')).toBeLessThan(mean('normal') - 0.1)
    expect(mean('normal')).toBeLessThan(mean('hard') - 0.1)
    const rng = createRng('p0', 'personality')
    expect(createPersonalities('p0', 'normal')[0]!.boldness).toBe(leaned(tableMoodOf('p0'), 'boldness', rng()))
  })

  it('says nothing about the role', () => {
    for (const level of LEVELS) {
      const wits = (wolf: boolean) => games(level).flatMap((g) => g.state.players.flatMap((p) => (isWolf(p.role) === wolf ? [g.personalities[p.id]!.wit] : [])))
      const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length
      expect(Math.abs(mean(wits(true)) - mean(wits(false)))).toBeLessThan(0.05)
    }
  })

  it('finds the wolves more often in the very same talk', () => {
    const wits = [0.1, 0.5, 0.9]
    const hits = wits.map(() => [] as boolean[])
    // The three lie close together, so it takes this many games to tell them apart.
    const more = Array.from({ length: 400 }, (_, i) => playGame(`wit${300 + i}`, 'normal'))
    for (const { state, personalities } of [...games('normal'), ...more]) {
      const villagers = state.players.filter((p) => p.role === 'villager')
      state.events.forEach((e, at) => {
        if (e.type !== 'vote') return
        const events = state.events.slice(0, at).filter((x) => !(isSpeech(x) && x.day === e.day && typeof x.round === 'string' && x.round !== 'clash'))
        const { leftAt } = readFacts({ ...publicGame(state), events })
        const players = state.players.map(({ id, name }) => ({ id, name, alive: !leftAt.has(id) }))
        for (const { id } of villagers) {
          if (leftAt.has(id)) continue
          const view = { ...publicGame(state), players, events, self: id, role: 'villager', day: e.day, phase: 'vote' } as const
          wits.forEach((wit, i) => {
            const { target } = decideBallot(view, { ...personalities[id]!, wit }, createRng(`v${at}`, `${id}`)).value
            hits[i]!.push(isWolf(state.players[target]!.role))
          })
        }
      })
    }
    const [slow, middling, sharp] = hits.map(share) as [number, number, number]
    expect(hits[0]!.length).toBeGreaterThan(1000)
    // They are bound by whom they went after earlier that day, which their wit had no part in here,
    // and a sharp jester plays on the very signs they look for. Over 780 games: 35.2%, 36.7%, 37.5%.
    expect(sharp).toBeGreaterThan(slow + 0.01)
    expect(middling).toBeGreaterThan(slow)
    expect(sharp).toBeGreaterThan(middling)
  })
})

describe('a seer', () => {
  const claims = (d: { value: SpeechIntent }) => d.value.type === 'claim_result'

  it('with wits holds a lone wolf back while the cub could still drag them down, and only then', () => {
    const found = (mode: Mode) => morning(mode, { kill: E, inspect: WOLF })
    const rate = (mode: Mode, wit: number) => share(often(found(mode), SEER, wit, decideSpeech).map(claims))
    expect(rate('hard', 0.9)).toBeLessThan(0.05)
    expect(rate('hard', 0.5)).toBeGreaterThan(0.25)
    expect(rate('normal', 0.9)).toBeGreaterThan(0.25)
  })

  it('with wits speaks up once someone innocent can be named as well', () => {
    const first = morning('hard', { kill: E, inspect: A })
    const out = resolveVote(endDiscussion(first), first.players.filter((p) => p.alive).map((p) => ({ voter: p.id, target: p.id === D ? C : D })))
    const second = resolveNight(out, { kill: C, guard: B, inspect: WOLF })
    // Some ask around first, which comes to the same thing a little later.
    expect(share(often(second, SEER, 0.9, decideSpeech).map((d) => claims(d) || (d.value.type === 'question' && d.value.reason.kind === 'sounding' && d.value.reason.about === WOLF)))).toBeGreaterThan(0.8)
  })

  it('without them gives the game away for the first innocent they find', () => {
    const s = morning('normal', { kill: E, inspect: A })
    const rate = (wit: number) => share(often(s, SEER, wit, decideSpeech).map(claims))
    expect(rate(0.1)).toBeGreaterThan(0.15)
    expect(rate(0.6)).toBeLessThan(0.05)
  })
})

describe('a bodyguard whose next save will cost their life', () => {
  const spent = (lines: readonly (readonly [PlayerId, SpeechIntent])[] = []) => {
    const first = talk(morning('normal', { kill: B, guard: B }), lines)
    return resolveVote(endDiscussion(first), first.players.map((p) => ({ voter: p.id, target: p.id === D ? C : D })))
  }

  it('risks it for nobody but a seer, if they have their wits about them', () => {
    expect(new Set(often(spent(), GUARD, 0.9, decideNightTarget).map((d) => d.value))).toEqual(new Set([GUARD]))
    const seen = spent([[SEER, { type: 'claim_result', night: 1, target: A, isWolf: false }]])
    expect(share(often(seen, GUARD, 0.9, decideNightTarget).map((d) => d.value === SEER))).toBeGreaterThan(0.95)
  })

  it('does not think of it otherwise', () => {
    expect(new Set(often(spent(), GUARD, 0.1, decideNightTarget).map((d) => d.value)).size).toBeGreaterThan(3)
  })
})

describe('a pack', () => {
  const night = (wit: number, s: GameState) =>
    Array.from({ length: 150 }, (_, i) => hunt([WOLF, PARTNER].map((id) => ({ view: playerView(s, id), personality: { ...createPersonalities(`h${i}`, 'normal')[id]!, wit }, rng: createRng(`h${i}`, `kill:${id}`) }))).target)
  const secondNight = (lines: readonly (readonly [PlayerId, SpeechIntent])[], first: { kill: PlayerId; guard: PlayerId }) => {
    const day = talk(morning('normal', first), lines)
    return resolveVote(endDiscussion(day), day.players.filter((p) => p.alive).map((p) => ({ voter: p.id, target: p.id === D ? C : D })))
  }

  it('with wits remembers whom the bodyguard cannot save again', () => {
    const s = secondNight([], { kill: B, guard: B })
    const back = (wit: number) => share(night(wit, s).map((t) => t === B))
    expect(back(0.9)).toBeGreaterThan(back(0.1) + 0.1)
  })

  it('with wits goes for whoever can count', () => {
    const s = secondNight([[B, { type: 'remark', note: 'guard_spent' }]], { kill: E, guard: GUARD })
    const gone = (wit: number) => share(night(wit, s).map((t) => t === B))
    expect(gone(0.9)).toBeGreaterThan(gone(0.1) + 0.2)
  })

  it('without them kills whoever just accused it, for all to see', () => {
    const s = secondNight([[C, { type: 'accuse', target: WOLF, reason: { kind: 'gut' } }]], { kill: E, guard: GUARD })
    const obvious = (wit: number) => share(night(wit, s).map((t) => t === C))
    expect(obvious(0.1)).toBeGreaterThan(obvious(0.9) + 0.15)
  })
})

describe('a cub with wits', () => {
  const named = talk(morning('hard', { kill: E, inspect: WOLF }), [[SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }]])

  it('steps in front of the wolf a seer has named', () => {
    const drawsFire = (wit: number) => share(often(named, PARTNER, wit, decideSpeech).map((d) => attackedBy(d.value) === SEER))
    expect(drawsFire(0.9)).toBeGreaterThan(0.5)
    expect(drawsFire(0.9)).toBeGreaterThan(drawsFire(0.4) + 0.2)
  })

  it('lets itself be voted out while there is a seer to take along', () => {
    const ballots: [PlayerId, PlayerId][] = [[SEER, WOLF], [GUARD, PARTNER], [A, PARTNER], [B, PARTNER], [C, PARTNER], [D, WOLF], [WOLF, D], [JESTER, WOLF], [PARTNER, D]]
    const voted = ballots.reduce((s, [id, target]) => say(s, id, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), endDiscussion(named))
    expect(often(voted, PARTNER, 0.9, decideRecount).every((d) => d === null)).toBe(true)
  })
})

describe('a wolf with wits', () => {
  it('claims to be the seer before the real one does, now and then', () => {
    const quiet = morning('normal', { kill: E })
    const poses = (s: GameState, wit: number) => share(often(s, WOLF, wit, decideSpeech).map((d) => d.value.type === 'claim_result'))
    expect(poses(quiet, 0.9)).toBeGreaterThan(0.05)
    expect(poses(quiet, 0.9)).toBeLessThan(0.3)
    expect(poses(quiet, 0.3)).toBe(0)
    // Too late once somebody has.
    expect(poses(talk(quiet, [[SEER, { type: 'claim_result', night: 1, target: A, isWolf: false }]]), 0.9)).toBe(0)
  })

  it('adds its vote where the pack gains, and looks like one of the crowd', () => {
    const s = endDiscussion(morning('normal', { kill: E }))
    const ballots: [PlayerId, PlayerId][] = [[WOLF, C], [PARTNER, D], [SEER, A], [GUARD, A], [B, A], [A, B], [C, B], [D, C], [JESTER, D]]
    const voted = ballots.reduce((now, [id, target]) => say(now, id, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), s)
    const joins = (wit: number) => share(often(voted, WOLF, wit, decideRecount).map((d) => d?.value.target === A))
    expect(joins(0.9)).toBeGreaterThan(0.5)
    expect(joins(0.2)).toBeLessThan(joins(0.9) - 0.15)
  })
})

describe('a jester', () => {
  it('with wits does not draw the wolves by playing the seer', () => {
    const s = morning('normal', { kill: E })
    const poses = (wit: number) => share(often(s, JESTER, wit, decideSpeech).map((d) => d.value.type === 'claim_result'))
    expect(poses(0.9)).toBe(0)
    expect(poses(0.2)).toBeGreaterThan(0)
  })

  it('with wits throws a vote away on someone nobody else is after, as a wolf would', () => {
    const s = endDiscussion(talk(morning('normal', { kill: E }), [[A, { type: 'accuse', target: B, reason: { kind: 'gut' } }], [B, { type: 'accuse', target: C, reason: { kind: 'gut' } }]]))
    const acts = often(s, JESTER, 0.9, decideBallot).filter((d) => d.thought.includes('อยู่คนเดียว'))
    expect(acts.length).toBeGreaterThan(30)
    for (const { value } of acts) expect([B, C]).not.toContain(value.target)
    expect(often(s, JESTER, 0.3, decideBallot).some((d) => d.thought.includes('อยู่คนเดียว'))).toBe(false)
  })
})

describe('slips of the tongue', () => {
  const slips = (level: Difficulty) =>
    games(level).flatMap((g) => g.state.events.flatMap((e, at) => (isSpeech(e) && e.intent.type === 'deny' && e.intent.slip ? [{ g, at, e, role: g.state.players[e.speaker]!.role, wit: g.personalities[e.speaker]!.wit }] : [])))

  it('come from people under fire, mostly the slow ones, at most once each', () => {
    for (const level of LEVELS) {
      const all = slips(level)
      expect(all.length).toBeGreaterThan(20)
      expect(new Set(all.map(({ g, e }) => `${games(level).indexOf(g)}:${e.speaker}`)).size).toBe(all.length)
      for (const { g, at, e } of all) {
        expect(e.day).toBeGreaterThan(0)
        expect(g.state.events.slice(0, at).some((x) => isSpeech(x) && x.day === e.day && strikes(x.intent, e.speaker))).toBe(true)
      }
    }
    const rate = (third: number) => {
      const people = games('normal').flatMap((g) => g.personalities.map((p, id) => ({ g, id, third: Math.min(2, Math.floor(p.wit * 3)) }))).filter((p) => p.third === third)
      const slipped = new Set(slips('normal').filter(({ role }) => role !== 'jester').map(({ g, e }) => `${games('normal').indexOf(g)}:${e.speaker}`))
      return share(people.map(({ g, id }) => slipped.has(`${games('normal').indexOf(g)}:${id}`)))
    }
    expect(rate(0)).toBeGreaterThan(rate(1) * 1.5)
    expect(rate(1)).toBeGreaterThan(rate(2))
  })

  it('point at a wolf without proving it: every role makes them, wolves more', () => {
    const all = LEVELS.flatMap(slips)
    expect(new Set(all.map(({ role }) => role))).toEqual(new Set(['wolf', 'cub', 'seer', 'bodyguard', 'jester', 'villager']))
    for (const what of new Set(all.map(({ e }) => (e.intent.type === 'deny' ? e.intent.slip! : 'plan')))) {
      const same = all.filter(({ e }) => e.intent.type === 'deny' && e.intent.slip === what)
      const wolves = share(same.map(({ role }) => isWolf(role)))
      // About one player in five is a wolf.
      expect(wolves, what).toBeGreaterThan(0.22)
      expect(wolves, what).toBeLessThan(0.7)
    }
  })

  it('do not go unnoticed', () => {
    const noticed = LEVELS.flatMap(slips).flatMap(({ g, at, e }) => {
      const rest = g.state.events.slice(at + 1).filter((x): x is Speech => isSpeech(x) && x.day === e.day && x.speaker !== e.speaker)
      return rest.length < 8 ? [] : [rest.slice(0, 8).some((x) => 'reason' in x.intent && x.intent.reason.kind === 'slipped' && x.intent.target === e.speaker)]
    })
    expect(noticed.length).toBeGreaterThan(60)
    expect(share(noticed)).toBeGreaterThan(0.6)
  })
})

describe('counting', () => {
  it('is done out loud by the sharp, once a game each, and is always right', () => {
    const heard = new Set<string>()
    for (const level of LEVELS) for (const g of games(level)) {
      const said = new Set<string>()
      g.state.events.forEach((e, at) => {
        if (!isSpeech(e) || e.intent.type !== 'remark' || !e.intent.note) return
        const { note } = e.intent
        const past = g.state.events.slice(0, at)
        expect(g.personalities[e.speaker]!.wit).toBeGreaterThanOrEqual(SHARP - 0.1)
        expect(said.has(note)).toBe(false)
        said.add(note)
        heard.add(note)
        const caught = past.filter((x) => x.type === 'vote' && x.wolf).length
        const dragged = past.some((x) => x.type === 'drag')
        const quiet = past.filter((x) => x.type === 'dawn' && x.died === null).length
        const gone = past.filter((x) => (x.type === 'dawn' && x.died !== null) || (x.type === 'vote' && x.eliminated !== null) || x.type === 'drag').length
        const living = g.state.players.length - gone
        const wolves = (level === 'easy' ? 1 : 2) - caught
        if (note === 'cub_left') expect([level, caught, dragged]).toEqual(['hard', 1, false])
        if (note === 'cub_gone') expect([level, dragged]).toEqual(['hard', true])
        if (note === 'guard_spent') expect(quiet).toBeGreaterThan(0)
        if (note === 'last_chance') expect(living - 2).toBeLessThanOrEqual(wolves * 2)
      })
    }
    expect(heard).toEqual(new Set(['cub_left', 'cub_gone', 'guard_spent', 'last_chance']))
  })
})

describe('wit and the vote', () => {
  it('still leaves nobody voting for a wolf they know nothing about by magic', () => {
    const s = morning('normal', { kill: E })
    const votes = often(endDiscussion(s), A, 1, decideBallot).map((d) => isWolf(s.players[d.value.target]!.role))
    // Nothing has been said, so even the sharpest can only guess: two in eight.
    expect(share(votes)).toBeLessThan(0.45)
  })
})


describe('the wolves’ night chat', () => {
  it('reads the same however clever its writers are, since viewers can look that up', () => {
    const s = morning('normal', { kill: E })
    const write = (wit: number) => {
      const plan = hunt([WOLF, PARTNER].map((id) => ({ view: playerView(s, id), personality: { ...createPersonalities('chat', 'normal')[id]!, wit }, rng: createRng('chat', `kill:${id}`) })))
      // Given the same wishes, the words may not differ.
      const wishes = [{ by: WOLF, choices: [A, B, C] }, { by: PARTNER, choices: [B, A, C] }]
      return new WhisperWriter(createRng('chat', 'whispers')).write({ game: publicGame(s), day: 1, hunt: { ...plan, target: B, wishes }, missed: null })
    }
    expect(write(0.05)).toEqual(write(0.95))
  })
})
