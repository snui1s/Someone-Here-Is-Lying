import { describe, expect, it } from 'vitest'
import { duelsOf } from '../app/duel.ts'
import { plansOf } from '../app/plan.ts'
import { tricksOf } from '../app/trick.ts'
import { decideSpeech } from '../brain/decide.ts'
import { readFacts } from '../brain/facts.ts'
import { bitesOn, lureOn } from '../brain/lures.ts'
import { createPersonalities, SHARP } from '../brain/personality.ts'
import { createGameWithRoles, endIntro, playerView, publicGame, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

/* In a hard game a trap seldom passes without a word, and whoever sees through one is looked at in turn. */

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'cub', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, , , , , A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = (mode: Difficulty) => resolveNight(endIntro(createGameWithRoles(mode, mode === 'hard' ? ROLES : ROLES.map((r) => (r === 'cub' ? 'wolf' : r)))), { kill: E, guard: 3, inspect: A })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const lines = (s: GameState, id: PlayerId, wit: number, n = 400): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), { ...createPersonalities(`b${i}`, s.mode)[id]!, wit }, createRng(`b${i}`, 'mood')).value)
const share = (all: readonly SpeechIntent[], test: (i: SpeechIntent) => boolean) => all.filter(test).length / all.length

const HELD: SpeechIntent = { type: 'withhold' }
const dare = (target: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'withheld', day: 1 } })
const readsBack = (i: SpeechIntent) => (i.type === 'question' || i.type === 'accuse') && i.reason.kind === 'read_bait'

describe('whoever sees through a trap', () => {
  const asked = (mode: Difficulty) => talk(morning(mode), [A, HELD], [B, dare(A)])

  it('is asked in turn how they knew, by a sharp player in a hard game', () => {
    const all = lines(asked('hard'), A, 0.8)
    expect(share(all, readsBack)).toBeGreaterThan(0.3)
    for (const i of all) if (readsBack(i)) expect(i).toMatchObject({ target: B, reason: { kind: 'read_bait', day: 1, by: A } })
    expect(share(lines(asked('hard'), A, 0.45), readsBack)).toBe(0)
    expect(share(lines(asked('normal'), A, 0.8), readsBack)).toBe(0)
  })

  it('is let off when they were not the first to ask, or when somebody has jumped', () => {
    expect(share(lines(talk(morning('hard'), [A, HELD], [B, dare(A)], [A, { type: 'deny', accuser: B }], [C, dare(A)]), A, 0.8), (i) => readsBack(i) && 'target' in i && i.target === C)).toBe(0)
    expect(share(lines(talk(morning('hard'), [A, HELD], [D, { type: 'deny', accuser: null }], [B, dare(A)]), A, 0.8), readsBack)).toBe(0)
  })

  it('answers for it', () => {
    const s = talk(asked('hard'), [A, { type: 'question', target: B, reason: { kind: 'read_bait', day: 1, by: A } }])
    for (const id of [B]) expect(share(lines(s, id, 0.8), (i) => (i.type === 'deny' && i.accuser === A) || ('target' in i && i.target === A))).toBeGreaterThan(0.9)
    const wolf = talk(morning('hard'), [A, HELD], [WOLF, dare(A)], [A, { type: 'question', target: WOLF, reason: { kind: 'read_bait', day: 1, by: A } }])
    expect(share(lines(wolf, WOLF, 0.8), (i) => (i.type === 'deny' && i.accuser === A) || ('target' in i && i.target === A))).toBeGreaterThan(0.9)
  })
})

describe('hard games', () => {
  const games: readonly PlayedGame[] = Array.from({ length: 250 }, (_, i) => playGame(`battle${i}`, 'hard'))
  const duels = games.map((g) => [...duelsOf(g), ...plansOf(g), ...tricksOf(g)])

  it('seldom go by without a battle of wits', () => {
    expect(duels.filter((d) => d.length === 0).length / games.length).toBeLessThan(0.15)
    expect(duels.flat().length / games.length).toBeGreaterThan(1.7)
  })

  it('have traps that somebody answers, more often than not', () => {
    const laid = duels.flat().filter((d) => d.kind === 'withheld' || d.kind === 'floated')
    expect(laid.length).toBeGreaterThan(80)
    expect(laid.filter((d) => d.beats.length > 1).length / laid.length).toBeGreaterThan(0.6)
  })

  it('read back only what the table has heard, and the reveal tells it', () => {
    let seen = 0
    for (const [n, { state, personalities }] of games.entries()) {
      const facts = readFacts(publicGame(state))
      for (const e of state.events.filter((x): x is Speech => x.type === 'speech')) {
        if (!('reason' in e.intent) || e.intent.reason.kind !== 'read_bait') continue
        const { day, by } = e.intent.reason
        const lure = lureOn(facts, day)!
        const first = facts.said.slice(lure.at).find((s) => s.intent.type === 'question' && s.intent.reason.kind === 'withheld' && s.intent.target === by)
        expect([lure.by, lure.about, first?.speaker]).toEqual([by, null, e.intent.target])
        if (e.intent.type !== 'question' && e.intent.type !== 'accuse') continue
        if (e.speaker !== by) continue
        seen++
        expect(personalities[by]!.wit).toBeGreaterThanOrEqual(SHARP)
        expect(bitesOn({ ...facts, said: facts.said.slice(0, facts.said.findIndex((s) => s.intent === e.intent)) }, day)).toEqual([])
        expect(duels[n]!.some((d) => d.kind === 'withheld' && d.day === day && d.beats.some((b) => b.move === 'counter' && b.player === by))).toBe(true)
      }
    }
    expect(seen).toBeGreaterThan(8)
  })
})
