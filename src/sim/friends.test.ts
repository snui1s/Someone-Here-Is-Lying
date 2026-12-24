import { describe, expect, it } from 'vitest'
import { decideArgument, decideBallot, decideSpeech } from '../brain/decide.ts'
import { attackedBy, readFacts } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { stressOf } from '../brain/stress.ts'
import { createGame, createGameWithRoles, endDiscussion, endIntro, playerView, publicGame, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, FriendPair, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`friends${i}`, level))
  cache.set(level, known)
  return known
}
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech')
const friendIn = (pairs: readonly FriendPair[], id: PlayerId): PlayerId | null => {
  const pair = pairs.find((p) => p.includes(id))
  return pair ? (pair[0] === id ? pair[1] : pair[0]) : null
}

describe('who is friends with whom', () => {
  it.each([['easy', 2], ['normal', 3], ['hard', 3]] as const)('draws %s games %i separate pairs', (level, pairs) => {
    for (let i = 0; i < 100; i++) {
      const { friends, players } = createGame(`pairs${i}`, level)
      expect(friends).toHaveLength(pairs)
      expect(new Set(friends.flat()).size).toBe(pairs * 2)
      for (const id of friends.flat()) expect(players[id]).toBeDefined()
    }
  })

  it('has nothing to do with the roles', () => {
    // Both levels seat ten people but deal different roles.
    for (let i = 0; i < 50; i++) expect(createGame(`apart${i}`, 'normal').friends).toEqual(createGame(`apart${i}`, 'hard').friends)
    const mixed = Array.from({ length: 1000 }, (_, i) => createGame(`mix${i}`, 'normal')).map(({ friends, players }) => friends.filter((p) => p.every((id) => players[id]!.role === 'wolf')).length)
    // Three pairs out of 45 possible ones, and one of those 45 is the pack.
    expect(mixed.reduce((a, b) => a + b, 0) / mixed.length).toBeGreaterThan(0.04)
    expect(mixed.reduce((a, b) => a + b, 0) / mixed.length).toBeLessThan(0.095)
  })

  it('is known to everyone at the table', () => {
    const s = createGame('known', 'normal')
    expect(publicGame(s).friends).toEqual(s.friends)
    for (const { id } of s.players) expect(playerView(s, id).friends).toEqual(s.friends)
  })
})

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, , SEER, GUARD, , ME, PAL, STRANGER, OTHER, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = (friends: readonly FriendPair[], kill: PlayerId = VICTIM): GameState => {
  const met = ROLES.reduce((s, _, id) => say(s, id, 'intro', { type: 'introduce', role: 'villager' }), createGameWithRoles('normal', ROLES, friends))
  return resolveNight(endIntro(met), { kill, guard: GUARD, inspect: WOLF })
}
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((state, [who, intent]) => say(state, who, 1, intent), s)
const MOODS = 150
const often = <T,>(s: GameState, id: PlayerId, decide: (view: ReturnType<typeof playerView>, p: ReturnType<typeof createPersonalities>[number], rng: ReturnType<typeof createRng>) => T): T[] =>
  Array.from({ length: MOODS }, (_, i) => decide(playerView(s, id), createPersonalities(`f${i}`, 'normal')[id]!, createRng(`f${i}`, 'mood')))
const speaksFor = (i: SpeechIntent, id: PlayerId) => (i.type === 'defend' && i.target === id) || (i.type === 'side' && i.with === id)

describe('standing by a friend', () => {
  const blamed: SpeechIntent = { type: 'accuse', target: PAL, reason: { kind: 'gut' } }

  it('speaks up for a friend under attack far more often than for anyone else', () => {
    const rate = (friends: readonly FriendPair[]) => share(often(talk(morning(friends), [[OTHER, blamed]]), ME, decideSpeech).map((d) => speaksFor(d.value, PAL)))
    expect(rate([[ME, PAL]])).toBeGreaterThan(0.45)
    expect(rate([[ME, PAL]])).toBeGreaterThan(rate([]) * 2)
  })

  it('is slower to vote for a friend, but does once a seer has named them', () => {
    const vote = (friends: readonly FriendPair[], lines: readonly (readonly [PlayerId, SpeechIntent])[]) =>
      share(often(endDiscussion(talk(morning(friends), lines)), ME, decideBallot).map((d) => d.value.target === PAL))
    const rumour = [[OTHER, blamed], [STRANGER, blamed], [GUARD, blamed]] as const
    expect(vote([[ME, PAL]], rumour)).toBeLessThan(vote([], rumour) * 0.6)
    const named = [[SEER, { type: 'claim_result', night: 1, target: PAL, isWolf: true }], [OTHER, { type: 'accuse', target: PAL, reason: { kind: 'seer_said', by: SEER } }]] as const
    expect(vote([[ME, PAL]], named)).toBeGreaterThan(0.25)
    expect(vote([[ME, PAL]], named)).toBeLessThan(vote([], named))
  })

  it('marks a vote or an accusation against a friend as turning on them, and no other', () => {
    for (const level of LEVELS) for (const g of games(level)) for (const { speaker, intent } of speeches(g)) {
      if (intent.type !== 'vote' && intent.type !== 'accuse') continue
      expect(intent.betrays === true).toBe(friendIn(g.state.friends, speaker) === intent.target)
    }
  })

  it('does not vote for a friend it vouched for that day, short of an inspection against them', () => {
    const later = LEVELS.flatMap((level) => games(level).flatMap((g) => speeches(g).flatMap((s, i, all) => {
      if (s.intent.type !== 'defend' || s.intent.reason.kind !== 'friend') return []
      const { target } = s.intent
      const rest = all.slice(i + 1).filter((x) => x.day === s.day)
      if (rest.some((x) => (x.intent.type === 'claim_result' && x.intent.target === target) || (x.speaker === s.speaker && x.intent.type === 'snap'))) return []
      const vote = rest.findLast((x) => x.speaker === s.speaker && x.intent.type === 'vote')
      return vote?.intent.type === 'vote' ? [vote.intent.target === target] : []
    })))
    expect(later.length).toBeGreaterThan(200)
    expect(share(later)).toBeLessThan(0.05)
  })

  it('makes friends vote for each other seldom, yet not never', () => {
    for (const level of LEVELS) {
      const picks = games(level).flatMap((g) => g.state.events.flatMap((e) => (e.type !== 'vote' ? [] : e.votes.flatMap(({ voter, target }) => {
        const friend = friendIn(g.state.friends, voter)
        return friend !== null && e.votes.some((v) => v.voter === friend) ? [{ hit: target === friend, fair: 1 / (e.votes.length - 1) }] : []
      }))))
      const expected = picks.reduce((sum, p) => sum + p.fair, 0)
      const hits = picks.filter((p) => p.hit).length
      expect(hits, level).toBeGreaterThan(expected * 0.1)
      expect(hits, level).toBeLessThan(expected * 0.75)
    }
  })
})

describe('asking a friend for help', () => {
  const pleas = (level: Difficulty) => games(level).flatMap((g) => speeches(g).flatMap((s, i, all) => (s.intent.type === 'plead' ? [{ g, s, target: s.intent.target, before: all.slice(0, i), rest: all.slice(i + 1).filter((x) => x.day === s.day) }] : [])))

  it.each(LEVELS)('happens in %s games, only between living friends and only from someone under attack', (level) => {
    const all = pleas(level)
    expect(all.length).toBeGreaterThan(games(level).length * 0.1)
    for (const { g, s, target, before } of all) {
      expect(friendIn(g.state.friends, s.speaker)).toBe(target)
      expect(before.some((b) => b.day === s.day && attackedBy(b.intent) === s.speaker)).toBe(true)
      expect(before.some((b) => b.speaker === s.speaker && b.intent.type === 'plead')).toBe(false)
    }
  })

  it('gets an answer the same day: a word in their favour, or a refusal', () => {
    const answered = LEVELS.flatMap(pleas).map(({ s, target, rest }) =>
      rest.some((r) => r.speaker === target && (speaksFor(r.intent, s.speaker) || (r.intent.type === 'refuse' && r.intent.target === s.speaker) || attackedBy(r.intent) === s.speaker)),
    )
    expect(share(answered)).toBeGreaterThan(0.93)
    const refused = LEVELS.flatMap(pleas).map(({ s, target, rest }) => rest.some((r) => r.speaker === target && r.intent.type === 'refuse' && r.intent.target === s.speaker))
    expect(share(refused)).toBeGreaterThan(0.1)
    expect(share(refused)).toBeLessThan(0.6)
  })

  it('is refused only when a friend asked for it that day', () => {
    for (const level of LEVELS) for (const g of games(level)) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const { intent } = s
        if (intent.type !== 'refuse') return
        expect(all.slice(0, i).some((x) => x.day === s.day && x.speaker === intent.target && x.intent.type === 'plead' && x.intent.target === s.speaker)).toBe(true)
      })
    }
  })
})

describe('losing a friend', () => {
  /** Everyone who left, by the day on which people can first talk about it. */
  const losses = (g: PlayedGame) =>
    g.state.events.flatMap((e) => {
      if (e.type === 'dawn' && e.died !== null) return [{ who: e.died, on: e.day, how: 'killed' }]
      if (e.type === 'vote' && e.eliminated !== null) return [{ who: e.eliminated, on: e.day + 1, how: e.wolf ? 'wolf' : 'innocent' }]
      return e.type === 'drag' ? [{ who: e.victim, on: e.day + 1, how: 'dragged' }] : []
    })

  it.each(LEVELS)('is mourned the next time people meet, once, and by nobody else, in %s games', (level) => {
    const mourned: boolean[] = []
    for (const g of games(level)) {
      const words = speeches(g).flatMap((s) => (s.intent.type === 'mourn' ? [{ by: s.speaker, day: s.day, who: s.intent.target, how: s.intent.how }] : []))
      for (const w of words) {
        expect(friendIn(g.state.friends, w.by)).toBe(w.who)
        expect(losses(g)).toContainEqual({ who: w.who, on: w.day, how: w.how })
        expect(words.filter((x) => x.by === w.by)).toHaveLength(1)
      }
      for (const { who, on } of losses(g)) {
        const friend = friendIn(g.state.friends, who)
        if (friend === null || !speeches(g).some((s) => s.day === on && s.speaker === friend)) continue
        mourned.push(words.some((w) => w.by === friend))
      }
    }
    expect(share(mourned)).toBeGreaterThan(0.75)
  })

  it('weighs on them more than on anyone else', () => {
    const p = { boldness: 0.5, paranoia: 0.5, talkative: 0.5, deceit: 0.5, wit: 0.5, temper: 1, quirk: 0.5 }
    const level = (friends: readonly FriendPair[]) => stressOf(publicGame(morning(friends)), ME, p)
    expect(level([[ME, VICTIM]])).toBeGreaterThan(level([]) + 0.08)
    expect(level([[OTHER, VICTIM]])).toBe(level([]))
  })

  it('hurts more to be attacked by a friend than by a stranger', () => {
    const p = { boldness: 0.5, paranoia: 0.5, talkative: 0.5, deceit: 0.5, wit: 0.5, temper: 1, quirk: 0.5 }
    const level = (friends: readonly FriendPair[]) => stressOf(publicGame(talk(morning(friends), [[PAL, { type: 'accuse', target: ME, reason: { kind: 'gut' } }]])), ME, p)
    expect(level([[ME, PAL]])).toBeGreaterThan(level([]) + 0.03)
  })
})

describe('what friendship gives the table to argue about', () => {
  it('cites friendship only where there is one, and comes up in most games', () => {
    const kinds = new Map<string, number>()
    for (const level of LEVELS) for (const g of games(level)) {
      const all = speeches(g)
      const seen = new Set<string>()
      all.forEach((s, i) => {
        if (!('reason' in s.intent)) return
        const { reason, target } = s.intent
        const past = { ...publicGame(g.state), events: g.state.events.slice(0, g.state.events.indexOf(s)) }
        const friendOf = (id: PlayerId) => friendIn(g.state.friends, id)
        const before = all.slice(0, i)
        switch (reason.kind) {
          case 'friend':
            expect(friendOf(s.speaker)).toBe(target)
            break
          case 'shielded':
            expect(friendOf(target)).toBe(reason.for)
            expect(before.some((b) => b.speaker === target && b.day === reason.day && speaksFor(b.intent, reason.for))).toBe(true)
            break
          case 'friend_was_wolf':
            expect(friendOf(target)).toBe(reason.wolf)
            expect(readFacts(past).caught.has(reason.wolf)).toBe(true)
            break
          case 'friend_doubts':
            expect(friendOf(target)).toBe(reason.by)
            expect(reason.by).not.toBe(s.speaker)
            expect(before.some((b) => b.speaker === reason.by && b.day === reason.day && (attackedBy(b.intent) === target || (b.intent.type === 'refuse' && b.intent.target === target)))).toBe(true)
            break
          case 'betrayed_me':
            expect(friendOf(s.speaker)).toBe(target)
            expect(before.some((b) => b.speaker === target && b.day === reason.day && attackedBy(b.intent) === s.speaker)).toBe(true)
            break
          case 'voted_out_friend': {
            expect(friendOf(s.speaker)).toBe(reason.friend)
            const vote = past.events.find((e) => e.type === 'vote' && e.day === reason.day)
            expect(vote?.type === 'vote' && vote.eliminated === reason.friend && vote.wolf === false && vote.votes.some((v) => v.voter === target && v.target === reason.friend)).toBe(true)
            break
          }
          default:
            return
        }
        seen.add(reason.kind)
      })
      for (const kind of seen) kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
    }
    for (const kind of ['friend', 'shielded', 'friend_was_wolf', 'friend_doubts', 'betrayed_me', 'voted_out_friend']) expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(40)
  })

  it('has friends tease each other on the first morning', () => {
    const teased = games('normal').map((g) => speeches(g).some((s) => s.day === 0 && s.intent.type === 'question' && s.intent.reason.kind === 'friend'))
    expect(share(teased)).toBeGreaterThan(0.3)
  })

  it('lets a friend answer a plea in the open argument', () => {
    const s = talk(morning([[ME, PAL]]), [
      [OTHER, { type: 'accuse', target: PAL, reason: { kind: 'gut' } }],
      [STRANGER, { type: 'accuse', target: PAL, reason: { kind: 'gut' } }],
      [PAL, { type: 'plead', target: ME }],
    ])
    const replies = often(s, ME, decideArgument).map((d) => d.value)
    expect(share(replies.map((i) => speaksFor(i, PAL) || (i.type === 'refuse' && i.target === PAL)))).toBeGreaterThan(0.9)
  })
})
