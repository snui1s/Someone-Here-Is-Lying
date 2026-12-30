import { describe, expect, it } from 'vitest'
import { tricksOf } from '../app/trick.ts'
import { decideSpeech } from '../brain/decide.ts'
import { readFacts, reasonsAgainst } from '../brain/facts.ts'
import { createPersonalities, SHARP } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { choicesIn, everStoodBy, misquotesIn, triedOn } from '../brain/tricks.ts'
import { lureOn } from '../brain/lures.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame } from './play.ts'

/* Words put in someone's mouth, and a choice between two names. Only in hard games. */

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'cub', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, CUB, , , , A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = () => resolveNight(endIntro(createGameWithRoles('hard', ROLES)), { kill: E, guard: 3, inspect: A })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const lines = (s: GameState, id: PlayerId, wit: number, n = 400): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), { ...createPersonalities(`t${i}`, 'hard')[id]!, wit }, createRng(`t${i}`, 'mood')).value)
const share = (all: readonly SpeechIntent[], test: (i: SpeechIntent) => boolean) => all.filter(test).length / all.length
const facts = (s: GameState) => readFacts(publicGame(s))
const quote = (target: PlayerId, about: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'misquote', day: 1, about } })
const offer = (target: PlayerId, one: PlayerId, other: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'choose', day: 1, one, other } })
const agrees = (i: SpeechIntent) => i.type === 'deny' && i.stung === true

describe('words put in someone’s mouth', () => {
  const asked = (id: PlayerId) => talk(morning(), [A, quote(id, D)])

  it('are agreed to by wolves more often than by others, and never by the coolest heads', () => {
    const [wolf, villager] = [share(lines(asked(WOLF), WOLF, 0.7), agrees), share(lines(asked(B), B, 0.7), agrees)]
    expect(wolf).toBeGreaterThan(villager * 1.5)
    expect(share(lines(asked(WOLF), WOLF, 0.45), agrees)).toBeLessThan(0.7)
    expect(share(lines(asked(WOLF), WOLF, 0.95), agrees)).toBe(0)
    // It proves nothing, for the slow among the innocent agree as well.
    expect(share(lines(asked(B), B, 0.42), agrees)).toBeGreaterThan(0.05)
  })

  it('come to light when somebody agrees, and are held against whoever made them up when nobody does', () => {
    const agreed = talk(asked(B), [B, { type: 'deny', accuser: A, stung: true }])
    expect(misquotesIn(facts(agreed).said)).toMatchObject([{ by: A, whom: B, about: D, answer: 'along' }])
    expect(share(lines(agreed, A, 0.8), (i) => i.type === 'accuse' && i.target === B && i.reason.kind === 'went_along')).toBeGreaterThan(0.6)
    expect(reasonsAgainst(facts(agreed), C, B)).toContainEqual({ kind: 'went_along', day: 1, by: A, about: D })
    const denied = talk(asked(B), [B, { type: 'deny', accuser: A }])
    expect(misquotesIn(facts(denied).said)).toMatchObject([{ answer: 'corrected' }])
    expect(reasonsAgainst(facts(denied), C, A)).toContainEqual({ kind: 'made_up', day: 1, whom: B, about: D })
    const [p] = [createPersonalities('t', 'hard')[A]!]
    const score = (s: GameState) => suspicionOf(playerView(s, A), facts(s), p)[B]!
    expect(score(agreed)).toBeGreaterThan(score(denied) + 0.8)
  })
})

describe('a choice between two names', () => {
  it('gets one of the two, or a refusal', () => {
    const all = lines(talk(morning(), [A, offer(B, C, D)]), B, 0.7)
    const picks = all.flatMap((i) => (i.type === 'accuse' && i.reason.kind === 'chose' ? [i] : []))
    expect(picks.length / all.length).toBeGreaterThan(0.6)
    for (const i of picks) expect([[C, D], [D, C]]).toContainEqual([i.target, i.reason.kind === 'chose' ? i.reason.over : null])
  })

  it('makes a wolf name the other one, unless it is cunning enough to give up its own', () => {
    const s = talk(morning(), [A, offer(WOLF, CUB, D)])
    const own = (i: SpeechIntent) => i.type === 'accuse' && i.reason.kind === 'chose' && i.target === CUB
    expect(share(lines(s, WOLF, 0.7), own)).toBe(0)
    expect(share(lines(s, WOLF, 0.95), own)).toBeGreaterThan(0.1)
    expect(share(lines(s, WOLF, 0.95), own)).toBeLessThan(0.5)
  })
})

describe('an answer from another day', () => {
  /** B named D rather than the wolf, whom the table then voted out. */
  const later = () => {
    const s = talk(morning(), [A, offer(B, WOLF, D)], [B, { type: 'accuse', target: D, reason: { kind: 'chose', day: 1, by: A, over: WOLF }, answers: A }])
    const list = s.players.filter((p) => p.alive).map(({ id }) => ({ voter: id, target: id === WOLF ? D : WOLF }))
    const declared = list.reduce((now, { voter, target }) => say(now, voter, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), endDiscussion(s))
    return resolveNight(resolveVote(declared, list), { kill: C, guard: D, inspect: A })
  }

  it('is brought up by whoever asked for it, once the other one was a wolf', () => {
    const s = later()
    expect(reasonsAgainst(facts(s), D, B)).toContainEqual({ kind: 'spared_wolf', day: 1, wolf: WOLF, chosen: D })
    expect(share(lines(s, A, 0.8), (i) => 'reason' in i && i.reason.kind === 'spared_wolf' && 'target' in i && i.target === B)).toBeGreaterThan(0.4)
  })
})

describe('in whole games', () => {
  const games = Array.from({ length: 250 }, (_, i) => playGame(`tricks${i}`, 'hard'))

  it('tries people out once a day at most, and only by the sharp', () => {
    for (const { state, personalities } of games) {
      const f = readFacts(publicGame(state))
      for (let day = 1; day <= state.day; day++) if (triedOn(f.said, day)) expect(lureOn(f, day)).toBeNull()
      const tried = [...misquotesIn(f.said), ...choicesIn(f.said)]
      expect(new Set(tried.map((t) => t.day)).size).toBe(tried.length)
      for (const { by } of tried) expect(personalities[by]!.wit).toBeGreaterThanOrEqual(SHARP)
    }
  })

  it('makes up only what the talk does not bear out', () => {
    let seen = 0
    for (const { state } of games) {
      const f = readFacts(publicGame(state))
      for (const q of misquotesIn(f.said)) {
        seen++
        expect(everStoodBy({ ...f, said: f.said.slice(0, q.at) }, q.whom, q.about)).toBe(false)
        expect(f.said.slice(0, q.at).some((s) => s.day === q.day && s.speaker === q.whom)).toBe(true)
      }
    }
    expect(seen).toBeGreaterThan(40)
  })

  it('holds a choice against someone only once the other one was a wolf', () => {
    let seen = 0
    for (const { state } of games) {
      const f = readFacts(publicGame(state))
      for (const e of state.events.filter((x): x is Speech => x.type === 'speech')) {
        if (!('reason' in e.intent) || e.intent.reason.kind !== 'spared_wolf') continue
        const { day, wolf, chosen } = e.intent.reason
        seen++
        expect(f.caught.get(wolf)).toBeLessThan(e.day + 1)
        expect(isWolf(state.players[wolf]!.role)).toBe(true)
        expect(choicesIn(f.said)).toContainEqual(expect.objectContaining({ day, pick: chosen }))
      }
    }
    // It takes a wolf among the two, a wrong answer, and a vote that finds the wolf.
    expect(seen).toBeGreaterThan(0)
  })

  it('does not come down to one trick that everybody can see coming', () => {
    const uses = (test: (i: SpeechIntent) => boolean) => games.filter(({ state }) => state.events.some((e) => e.type === 'speech' && test(e.intent))).length / games.length
    const all = [uses((i) => i.type === 'withhold'), uses((i) => i.type === 'float'), uses((i) => i.type === 'question' && i.reason.kind === 'misquote'), uses((i) => i.type === 'question' && i.reason.kind === 'choose')]
    expect(all[0]!).toBeLessThan(1 / 3)
    for (const one of all) expect(one).toBeLessThan(0.55)
    for (const one of all) expect(one).toBeGreaterThan(0.1)
  })

  it('is told in the reveal', () => {
    const told = games.flatMap((g) => tricksOf(g))
    expect(told.length).toBeGreaterThan(100)
    // A thief comes first in a story of their own.
    for (const d of told) expect(d.beats[d.kind === 'thief' ? 1 : 0]!.move).toBe('set')
    expect(told.filter((d) => d.beats.length > 1).length / told.length).toBeGreaterThan(0.85)
  })
})
