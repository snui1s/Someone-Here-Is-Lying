import { describe, expect, it } from 'vitest'
import { hunterOf, readFacts, reasonsAgainst } from '../brain/facts.ts'
import { hunt } from '../brain/hunt.ts'
import { createPersonalities } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, SEER, GUARD, JESTER, A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const start = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: E, guard: GUARD, inspect: A })
/** Everyone votes for `who`, but for those who vote for somebody else. */
const vote = (s: GameState, who: PlayerId, others: Readonly<Record<number, PlayerId>> = {}) => {
  const open = endDiscussion(s)
  const living = open.players.filter((p) => p.alive).map((p) => p.id)
  return resolveVote(open, living.map((voter) => ({ voter, target: others[voter] ?? (voter === who ? living.find((id) => id !== who)! : who) })))
}
const hunting: SpeechIntent = { type: 'accuse', target: B, reason: { kind: 'followed', day: 1, against: C } }

describe('what a death and a verdict say about the living', () => {
  it('holds the last vote of the dead against whoever got it', () => {
    const s = resolveNight(vote(start(), D, { [C]: PARTNER }), { kill: C, guard: SEER, inspect: B })
    expect(reasonsAgainst(readFacts(playerView(s, A)), A, PARTNER)).toContainEqual({ kind: 'victim_voted', day: 2, victim: C })
    expect(reasonsAgainst(readFacts(playerView(s, A)), A, B).some((r) => r.kind === 'victim_voted')).toBe(false)
  })

  it('trusts whoever a wolf had been after, but only once it is known to be one', () => {
    const before = talk(start(), [WOLF, hunting])
    expect(hunterOf(readFacts(playerView(before, A)), B)).toBeNull()
    const after = resolveNight(vote(before, WOLF), { kill: C, guard: SEER, inspect: D })
    const facts = readFacts(playerView(after, A))
    expect(hunterOf(facts, B)).toBe(WOLF)
    const p = createPersonalities('story', 'normal')[A]!
    const plain = resolveNight(vote(start(), WOLF), { kill: C, guard: SEER, inspect: D })
    const doubt = (s: GameState) => suspicionOf(playerView(s, A), readFacts(playerView(s, A)), p)[B]!
    expect(doubt(after)).toBeLessThan(doubt(plain))
  })
})

it('has a clever pack leave alone whoever has just voted for one of them, when nothing else sets two people apart', () => {
  const s = vote(start(), D, { [B]: PARTNER, [C]: A })
  const hunters = (at: number) => [WOLF, PARTNER].map((id) => ({ view: playerView(s, id), personality: { ...createPersonalities(`h${at}`, 'normal')[id]!, wit: 0.9 }, rng: createRng(`h${at}`, `kill:${id}`) }))
  const targets = Array.from({ length: 200 }, (_, at) => hunt(hunters(at)).target)
  const times = (id: PlayerId) => targets.filter((t) => t === id).length
  expect(times(C)).toBeGreaterThan(times(B) * 2)
})

const cache = new Map<Difficulty, ReturnType<typeof playGame>[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 160 }, (_, i) => playGame(`story${i}`, level))
  cache.set(level, known)
  return known
}
const stories = (level: Difficulty) =>
  games(level).flatMap((g) => {
    const lines = g.state.events.flatMap((e, at) => (e.type === 'speech' ? [{ e, at }] : []))
    return lines.flatMap(({ e, at }, i) => (e.intent.type === 'accuse' && e.intent.links ? [{ g, at, speech: e as Speech, intent: e.intent, links: e.intent.links, text: g.lines[i]!.text }] : []))
  })

describe('putting things together', () => {
  it('happens in a fair share of the games, and never on easy', () => {
    for (const level of ['normal', 'hard'] as const) {
      expect(stories(level).length / games(level).length, level).toBeGreaterThan(0.35)
      expect(stories(level).length / games(level).length, level).toBeLessThan(1.5)
    }
    expect(stories('easy')).toHaveLength(0)
  })

  it('uses nothing but what everyone has seen, each thing once', () => {
    for (const level of ['normal', 'hard'] as const) {
      for (const { g, at, speech, intent, links, text } of stories(level)) {
        const past = { ...publicGame(g.state), events: g.state.events.slice(0, at) }
        const known = reasonsAgainst(readFacts({ ...past, day: speech.day } as typeof past), speech.speaker, intent.target).map((r) => JSON.stringify(r))
        for (const link of [intent.reason, ...links]) expect(known, text).toContain(JSON.stringify(link))
        expect(new Set([intent.reason, ...links].map((r) => r.kind)).size).toBe(links.length + 1)
        expect(links.length).toBeGreaterThan(0)
        expect(text).not.toMatch(/\{|undefined/)
      }
    }
  })

  it('points at a wolf far more often than a guess when the village does it', () => {
    const told = [...stories('normal'), ...stories('hard')].filter(({ g, speech }) => !isWolf(g.state.players[speech.speaker]!.role))
    expect(told.length).toBeGreaterThan(60)
    expect(told.filter(({ g, intent }) => isWolf(g.state.players[intent.target]!.role)).length / told.length).toBeGreaterThan(0.42)
  })

  it('moves votes', () => {
    const won = [...games('normal'), ...games('hard')].flatMap((g) => g.state.events.flatMap((e) => (e.type === 'speech' && e.intent.type === 'vote' && e.intent.reason.kind === 'convinced' ? [{ g, e, reason: e.intent.reason, target: e.intent.target }] : [])))
    expect(won.length).toBeGreaterThan(40)
    for (const { g, e, reason, target } of won) expect(g.state.events.some((x) => x.type === 'speech' && x.day === e.day && x.speaker === reason.by && x.intent.type === 'accuse' && x.intent.target === target && x.intent.links)).toBe(true)
  })
})
