import { describe, expect, it } from 'vitest'
import { decideArgument, decideSpeech } from '../brain/decide.ts'
import { readFacts, reasonsAgainst } from '../brain/facts.ts'
import { bitesOn, lureOn, sprungOn } from '../brain/lures.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, , , JESTER, A, B, C, , E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const [SMART, DULL] = [0.75, 0.3]
const morning = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: E, guard: 3, inspect: A })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const temper = (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`l${i}`, 'normal')[id]!, wit })
const lines = (s: GameState, id: PlayerId, wit: number, n = 400): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), temper(i, id, wit), createRng(`l${i}`, 'mood')).value)
const share = (all: readonly SpeechIntent[], test: (i: SpeechIntent) => boolean) => all.filter(test).length / all.length
const facts = (s: GameState) => readFacts(playerView(s, B))

const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`lure${i}`, level))
  cache.set(level, known)
  return known
}
const speechesOf = ({ state }: PlayedGame) => state.events.filter((e): e is Speech => e.type === 'speech')
const isBite = (setter: PlayerId) => (i: SpeechIntent) =>
  (i.type === 'deny' && (i.accuser === null || i.stung === true)) || (i.type === 'accuse' && i.target === setter && i.reason.kind === 'withheld')

const baited = (setter: PlayerId = A) => talk(morning(), [setter, { type: 'withhold' }])

describe('a name held back', () => {
  it('is something only the sharp do, on either side, and only once a day', () => {
    const holds = (i: SpeechIntent) => i.type === 'withhold'
    expect(share(lines(morning(), A, SMART), holds)).toBeGreaterThan(0.04)
    expect(share(lines(morning(), WOLF, SMART), holds)).toBeGreaterThan(0.015)
    expect(share(lines(morning(), A, DULL), holds)).toBe(0)
    expect(share(lines(baited(B), A, SMART), holds)).toBe(0)
  })

  it('stings a slow wolf more than a slow villager, and neither for certain', () => {
    const [wolf, villager] = [share(lines(baited(), WOLF, DULL), isBite(A)), share(lines(baited(), B, DULL), isBite(A))]
    expect(villager).toBeGreaterThan(0.03)
    expect(wolf).toBeGreaterThan(villager * 1.4)
    expect(wolf).toBeLessThan(villager * 4)
    expect(wolf).toBeLessThan(0.6)
  })

  it('is seen through by the sharp, who ask for the name instead, though a sharp jester may bite on purpose', () => {
    const dares = (i: SpeechIntent) => i.type === 'question' && i.target === A && i.reason.kind === 'withheld'
    expect(share(lines(baited(), WOLF, 0.95), isBite(A))).toBeLessThan(0.03)
    expect(share(lines(baited(), WOLF, SMART), isBite(A))).toBeLessThan(share(lines(baited(), WOLF, DULL), isBite(A)) - 0.1)
    expect(share(lines(baited(), WOLF, 0.95), dares)).toBeGreaterThan(0.15)
    expect(share(lines(baited(), JESTER, SMART), isBite(A))).toBeGreaterThan(0.1)
  })

  it('never fools the other wolf', () => {
    expect(share(lines(baited(PARTNER), WOLF, DULL), isBite(PARTNER))).toBeLessThan(0.05)
  })
})

describe('the trap closes', () => {
  const caught = () => talk(baited(), [WOLF, { type: 'deny', accuser: null }])

  it('on whoever could not sit still', () => {
    expect(share(lines(caught(), A, SMART), (i) => i.type === 'spring' && i.target === WOLF)).toBeGreaterThan(0.6)
    // Nobody else can say that it was a trap, and it closes once.
    expect(share(lines(caught(), B, SMART), (i) => i.type === 'spring')).toBe(0)
    expect(share(lines(talk(caught(), [A, { type: 'spring', target: WOLF, about: null }]), A, SMART), (i) => i.type === 'spring')).toBe(0)
  })

  it('but a wolf never springs it on its partner', () => {
    const s = talk(baited(PARTNER), [WOLF, { type: 'deny', accuser: null }])
    expect(share(lines(s, PARTNER, SMART), (i) => i.type === 'spring')).toBe(0)
  })

  it('and whoever set it holds it against them more than the others do', () => {
    const s = talk(caught(), [A, { type: 'spring', target: WOLF, about: null }])
    const doubt = (state: GameState, id: PlayerId) => {
      const view = playerView(state, id)
      return Array.from({ length: 100 }, (_, i) => suspicionOf(view, readFacts(view), temper(i, id, SMART))[WOLF]!).reduce((a, b) => a + b, 0) / 100
    }
    expect(doubt(s, A)).toBeGreaterThan(doubt(caught(), A) + 0.8)
    expect(doubt(s, B)).toBeGreaterThan(doubt(caught(), B) + 0.1)
    expect(doubt(s, A) - doubt(caught(), A)).toBeGreaterThan(doubt(s, B) - doubt(caught(), B) + 0.3)
    expect(reasonsAgainst(facts(s), C, WOLF)).toContainEqual({ kind: 'took_bait', day: 1, by: A, about: null })
  })
})

describe('a name thrown out', () => {
  const thrown = (setter: PlayerId = A) => talk(morning(), [setter, { type: 'float', target: C }])
  const goesAlong = (i: SpeechIntent) => i.type === 'accuse' && i.target === C && i.reason.kind === 'gut'
  const objects = (i: SpeechIntent) => i.type === 'defend' && i.target === C

  it('comes from the sharp, over someone they do not suspect', () => {
    const all = lines(morning(), A, SMART).flatMap((i) => (i.type === 'float' ? [i.target] : []))
    expect(all.length).toBeGreaterThan(12)
    expect(share(lines(morning(), A, DULL), (i) => i.type === 'float')).toBe(0)
  })

  it('is taken up by a slow wolf sooner than by a slow villager', () => {
    const [wolf, villager] = [share(lines(thrown(), WOLF, DULL), goesAlong), share(lines(thrown(), B, DULL), goesAlong)]
    expect(villager).toBeGreaterThan(0.03)
    expect(wolf).toBeGreaterThan(villager * 1.4)
    expect(wolf).toBeLessThan(0.6)
  })

  it('is turned around by a cunning wolf, who earns a friend with it', () => {
    expect(share(lines(thrown(), WOLF, 0.95), goesAlong)).toBeLessThan(0.05)
    expect(share(lines(thrown(), WOLF, 0.95), objects)).toBeGreaterThan(0.25)
  })

  it('closes on whoever went along', () => {
    const s = talk(thrown(), [WOLF, { type: 'accuse', target: C, reason: { kind: 'gut' } }])
    expect(share(lines(s, A, SMART), (i) => i.type === 'spring' && i.target === WOLF && i.about === C)).toBeGreaterThan(0.6)
  })
})

describe('a wrong name nobody took up', () => {
  const GUARD = 3
  const told = () => talk(resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: B, guard: B, inspect: A }), [GUARD, { type: 'claim_guard', night: 1, target: C }])
  const setsRight = (i: SpeechIntent) => i.type === 'set_right'
  const argued = (s: GameState, wit = SMART) => Array.from({ length: 200 }, (_, i) => decideArgument(playerView(s, GUARD), temper(i, GUARD, wit), createRng(`l${i}`, 'mood')).value)
  const voted = () => say(endDiscussion(told()), A, 'ballot', { type: 'vote', target: 8, reason: { kind: 'gut' }, from: null })

  it('is put right by the bodyguard once people have begun to vote, and not before', () => {
    expect(argued(told()).filter(setsRight)).toHaveLength(0)
    const right = argued(voted()).filter(setsRight)
    expect(right.length).toBeGreaterThan(120)
    for (const i of right) expect(i).toEqual({ type: 'set_right', night: 1, said: C, real: B })
    expect(argued(say(voted(), GUARD, 'rebuttal', { type: 'set_right', night: 1, said: C, real: B })).filter(setsRight)).toHaveLength(0)
  })

  it('or the morning after, if there was no time', () => {
    const open = voted()
    const living = open.players.filter((p) => p.alive).map((p) => p.id)
    const next = resolveNight(resolveVote(open, living.map((voter, i) => ({ voter, target: voter === A ? 8 : living[(i + 1) % living.length]! }))), { kill: JESTER, guard: A, inspect: C })
    const lines = Array.from({ length: 200 }, (_, i) => decideSpeech(playerView(next, GUARD), temper(i, GUARD, SMART), createRng(`l${i}`, 'mood')).value)
    expect(lines.filter(setsRight).length).toBeGreaterThan(80)
  })

  it('hardly ever stays a lie in a real game that leaves the time for it', () => {
    let [left, right] = [0, 0]
    for (const g of [...games('normal'), ...games('hard')]) {
      const all = speechesOf(g)
      all.forEach((e, at) => {
        const plan = g.thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')[at]!.ploy
        if (e.intent.type !== 'claim_guard' || plan?.move !== 'set') return
        const later = all.slice(at + 1).filter((x) => x.speaker === e.speaker)
        if (later.some((x) => x.intent.type === 'unmask' || x.intent.type === 'set_right')) right++
        else if (later.some((x) => x.day > e.day)) left++
      })
    }
    expect(right).toBeGreaterThan(20)
    expect(left / (left + right)).toBeLessThan(0.12)
  })
})

describe('a save with the wrong name', () => {
  /** The pack went for B, and the bodyguard stood there. */
  const saved = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: B, guard: B, inspect: A })
  const GUARD = 3
  const told = (target: PlayerId = C) => talk(saved(), [GUARD, { type: 'claim_guard', night: 1, target }])
  const wonders = (i: SpeechIntent) => (i.type === 'question' || i.type === 'accuse') && i.target === GUARD && i.reason.kind === 'odd_save'

  it('comes from a sharp bodyguard only, and never names the one they stood by', () => {
    const names = (wit: number) => lines(saved(), GUARD, wit).flatMap((i) => (i.type === 'claim_guard' ? [i.target] : []))
    expect(names(SMART).length).toBeGreaterThan(80)
    expect(names(SMART)).not.toContain(B)
    expect(names(DULL).filter((id) => id !== B)).toHaveLength(0)
  })

  it('sounds odd to a slow wolf, who knows better, and to few others', () => {
    const [wolf, villager] = [share(lines(told(), WOLF, DULL), wonders), share(lines(told(), A, DULL), wonders)]
    expect(wolf).toBeGreaterThan(0.2)
    expect(villager).toBeGreaterThan(0.02)
    expect(wolf).toBeGreaterThan(villager * 1.5)
    // The right name gives a wolf nothing to wonder at.
    expect(share(lines(told(B), WOLF, DULL), wonders)).toBe(0)
  })

  it('does not get a word out of a cunning wolf, who plays along', () => {
    expect(share(lines(told(), WOLF, 0.95), wonders)).toBe(0)
    expect(share(lines(told(), WOLF, 0.95), (i) => i.type === 'defend' && i.target === GUARD)).toBeGreaterThan(0.4)
  })

  it('ends with the truth, and with whoever knew too much', () => {
    const s = talk(told(), [WOLF, { type: 'question', target: GUARD, reason: { kind: 'odd_save', day: 1, whom: C } }])
    expect(share(lines(s, GUARD, SMART), (i) => i.type === 'unmask' && i.target === WOLF && i.said === C && i.real === B)).toBeGreaterThan(0.8)
  })
})

describe('traps in real games', () => {
  it('do not exist on easy', () => {
    for (const g of games('easy')) expect(speechesOf(g).some((e) => e.intent.type === 'withhold' || e.intent.type === 'float' || e.intent.type === 'spring')).toBe(false)
  })

  it.each(['normal', 'hard'] as const)('always close on something everyone heard, once a day, in %s', (level) => {
    let [set, sprung] = [0, 0]
    for (const g of games(level)) {
      const all = speechesOf(g)
      all.forEach((e, at) => {
        const today = all.slice(0, at).filter((x) => x.day === e.day)
        if (e.intent.type === 'withhold' || e.intent.type === 'float') {
          set++
          expect(g.personalities[e.speaker]!.wit).toBeGreaterThanOrEqual(SHARP)
          expect(today.some((x) => x.intent.type === 'withhold' || x.intent.type === 'float')).toBe(false)
        }
        if (e.intent.type !== 'spring') return
        sprung++
        const { target, about } = e.intent
        const from = today.findIndex((x) => x.speaker === e.speaker && (about === null ? x.intent.type === 'withhold' : x.intent.type === 'float' && x.intent.target === about))
        expect(from).toBeGreaterThanOrEqual(0)
        expect(today.slice(from).some((x) => x.speaker === target && (about === null ? isBite(e.speaker)(x.intent) : x.intent.type === 'accuse' && x.intent.target === about && x.intent.reason.kind === 'gut'))).toBe(true)
        expect(today.some((x) => x.intent.type === 'spring')).toBe(false)
      })
    }
    expect(set).toBeGreaterThan(80)
    expect(sprung).toBeGreaterThan(25)
  })

  it('go wrong often enough to prove nothing, and catch wolves often enough to matter', () => {
    // A rate over few cases swings a lot, so this looks at more games than the rest.
    const more = (['normal', 'hard'] as const).flatMap((level) => Array.from({ length: 300 }, (_, i) => playGame(`lure${200 + i}`, level)))
    const hits = [...games('normal'), ...games('hard'), ...more].flatMap((g) =>
      speechesOf(g).flatMap((e) => (e.intent.type === 'spring' && !isWolf(g.state.players[e.speaker]!.role) ? [isWolf(g.state.players[e.intent.target]!.role)] : [])))
    const rate = hits.filter(Boolean).length / hits.length
    expect(rate).toBeGreaterThan(0.28)
    expect(rate).toBeLessThan(0.65)
  })

  it('leave no word in the public record that anything was a trap', () => {
    for (const g of games('normal').slice(0, 60)) for (const e of speechesOf(g)) if (e.intent.type === 'withhold') expect(e.intent).toEqual({ type: 'withhold' })
    const planned = games('normal').flatMap((g) => g.thoughts.flatMap((t) => (t.ploy ? [t.ploy.move] : [])))
    expect(new Set(planned)).toEqual(new Set(['set', 'bite', 'smell', 'spring']))
  })

  it('can be read from the public record alone', () => {
    const s = talk(baited(), [WOLF, { type: 'deny', accuser: null }], [B, { type: 'question', target: A, reason: { kind: 'withheld', day: 1 } }])
    const f = readFacts(publicGame(s))
    expect(lureOn(f, 1)).toMatchObject({ by: A, about: null })
    expect(bitesOn(f, 1).map((b) => b.by)).toEqual([WOLF])
    expect(sprungOn(f, 1)).toBeNull()
  })
})
