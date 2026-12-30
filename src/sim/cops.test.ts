import { describe, expect, it } from 'vitest'
import { duelsOf } from '../app/duel.ts'
import { doubleActs } from '../brain/cops.ts'
import { decideArgument, decideBallot, decideSpeech } from '../brain/decide.ts'
import { attackedBy, isMild, readFacts, reasonsAgainst, speaksFor } from '../brain/facts.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, FriendPair, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

/* Good cop and bad cop: what gives the two away, and who sees it. */

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [BAD, GOOD, , GUARD, , A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const [SMART, DULL, CUNNING] = [0.75, 0.3, 0.95]
const FRIENDS: readonly FriendPair[] = [[A, D]]
const morning = (friends = FRIENDS): GameState => ({ ...resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: E, guard: GUARD, inspect: A }), friends })
/** Lines of one day. The first vote ends the discussion. */
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) =>
  lines.reduce((now, [id, intent]) => (intent.type === 'vote' ? say(now.phase === 'vote' ? now : endDiscussion(now), id, 'ballot', intent) : say(now, id, now.phase === 'vote' ? 'rebuttal' : 1, intent)), s)
/** Counts the votes. Whoever has not declared one is against `out`, who is against `other`. */
const count = (s: GameState, out: PlayerId, other: PlayerId) => {
  const declared = new Map(s.events.flatMap((e) => (e.type === 'speech' && e.intent.type === 'vote' ? [[e.speaker, e.intent.target] as const] : [])))
  return resolveVote(s, s.players.flatMap((p) => (p.alive ? [{ voter: p.id, target: declared.get(p.id) ?? (p.id === out ? other : out) }] : [])))
}
const temper = (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`c${i}`, 'normal')[id]!, wit })
const many = (s: GameState, id: PlayerId, wit: number, decide = decideSpeech, n = 400): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), temper(i, id, wit), createRng(`c${i}`, 'mood')).value)
const share = (all: readonly SpeechIntent[], test: (i: SpeechIntent) => boolean) => all.filter(test).length / all.length
const facts = (s: GameState) => readFacts(publicGame(s))

const press = (target: PlayerId): SpeechIntent => ({ type: 'accuse', target, reason: { kind: 'quiet' } })
const rescue = (target: PlayerId): SpeechIntent => ({ type: 'defend', target, reason: { kind: 'gut' } })
const vote = (target: PlayerId): SpeechIntent => ({ type: 'vote', target, reason: { kind: 'gut' }, from: null })
/** One pressed B, the other came to the rescue, and both voted for C. */
const act = (friends = FRIENDS) => talk(morning(friends), [BAD, press(B)], [B, { type: 'deny', accuser: BAD }], [GOOD, rescue(B)], [BAD, vote(C)], [GOOD, vote(C)])

const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`cops${i}`, level))
  cache.set(level, known)
  return known
}
const speechesOf = ({ state }: PlayedGame) => state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')

describe('two people on opposite sides who vote as one', () => {
  it('can be read from the public record', () => {
    expect(doubleActs(facts(act()))).toEqual([{ day: 1, attacker: BAD, rescuer: GOOD, over: B }])
  })

  it('are nothing of the kind once they have had a word with each other, or have a reason', () => {
    const [first, second, third, ...votes] = [[BAD, press(B)], [B, { type: 'deny', accuser: BAD }], [GOOD, rescue(B)], [BAD, vote(C)], [GOOD, vote(C)]] as const
    const none = (...all: readonly (readonly [PlayerId, SpeechIntent])[]) => expect(doubleActs(facts(talk(morning(), ...all)))).toEqual([])
    none(first, second, third, [GOOD, press(BAD)], ...votes)
    none(first, second, [GOOD, { type: 'side', with: B, against: BAD }], ...votes)
    none(first, second, third, [BAD, vote(C)], [GOOD, vote(D)])
    none(first, second, third, [BAD, vote(B)], [GOOD, vote(B)])
    // They had been talking to each other before.
    none(first, second, [GOOD, { type: 'question', target: B, reason: { kind: 'gut' } }], third, ...votes)
    expect(doubleActs(facts(act([[GOOD, B]])))).toEqual([])
    expect(doubleActs(facts(act([[GOOD, BAD]])))).toEqual([])
  })

  it('are a pack somewhat more often than others who disagree, and often enough are not', () => {
    let [acts, pairs, theirActs, theirPairs] = [0, 0, 0, 0]
    for (const g of [...games('normal'), ...games('hard')]) {
      const wolves = (a: PlayerId, b: PlayerId) => isWolf(g.state.players[a]!.role) && isWolf(g.state.players[b]!.role)
      for (const { attacker, rescuer } of doubleActs(readFacts(publicGame(g.state)))) wolves(attacker, rescuer) ? acts++ : theirActs++
      const all = speechesOf(g)
      const seen = new Set<string>()
      all.forEach((e, at) => {
        if (e.intent.type !== 'defend' || e.day === 0) return
        const over = e.intent.target
        for (const x of all.slice(0, at)) {
          const key = [e.day, x.speaker, e.speaker, over].join()
          if (x.day !== e.day || x.speaker === e.speaker || (x.intent.type !== 'accuse' && x.intent.type !== 'press') || x.intent.target !== over || seen.has(key)) continue
          seen.add(key)
          wolves(x.speaker, e.speaker) ? pairs++ : theirPairs++
        }
      })
    }
    expect(acts).toBeGreaterThan(12)
    expect(theirActs).toBeGreaterThan(100)
    const ratio = acts / pairs / (theirActs / theirPairs)
    expect(ratio).toBeGreaterThan(1.2)
    expect(ratio).toBeLessThan(3)
  })
})

describe('seeing through it', () => {
  const names = (i: SpeechIntent) => (i.type === 'question' || i.type === 'accuse') && i.reason.kind === 'double_act'

  it('is for the sharp alone', () => {
    const said = many(act(), A, SMART, decideArgument).filter(names)
    expect(said.length).toBeGreaterThan(25)
    for (const i of said) expect(i).toMatchObject({ reason: { day: 1, over: B } })
    expect(share(many(act(), A, DULL, decideArgument), names)).toBe(0)
  })

  const doubt = (s: GameState, id: PlayerId, about: PlayerId, wit: number) => {
    const view = playerView(s, id)
    return Array.from({ length: 100 }, (_, i) => suspicionOf(view, readFacts(view), temper(i, id, wit))[about]!).reduce((a, b) => a + b, 0) / 100
  }
  /** The same day, but the good cop voted for somebody else. */
  const apart = () => talk(morning(), [BAD, press(B)], [B, { type: 'deny', accuser: BAD }], [GOOD, rescue(B)], [BAD, vote(C)], [GOOD, vote(D)])

  it('makes both of them a little more suspicious, and costs the good cop the thanks of a sharp victim', () => {
    for (const id of [BAD, GOOD]) {
      const more = doubt(act(), A, id, SMART) - doubt(apart(), A, id, SMART)
      expect(more).toBeGreaterThan(0.05)
      expect(more).toBeLessThan(0.4)
    }
    expect(doubt(act(), B, GOOD, SMART) - doubt(apart(), B, GOOD, SMART)).toBeGreaterThan(doubt(act(), A, GOOD, SMART) - doubt(apart(), A, GOOD, SMART) + 0.1)
    expect(doubt(act(), B, GOOD, DULL) - doubt(apart(), B, GOOD, DULL)).toBeLessThan(0.05)
  })

  it('weighs far more once one of them has turned out to be a wolf', () => {
    const next = (s: GameState) => resolveNight(count(s, BAD, C), { kill: C, guard: A, inspect: B })
    const [seen, unseen] = [next(act()), next(apart())]
    expect(doubt(seen, A, GOOD, SMART) - doubt(unseen, A, GOOD, SMART)).toBeGreaterThan(0.35)
    expect(share(many(seen, A, SMART), (i) => names(i) && 'target' in i && i.target === GOOD)).toBeGreaterThan(0.2)
  })

  it('is not held against anyone whose partner was no wolf', () => {
    const s = count(talk(morning(), [A, press(B)], [B, { type: 'deny', accuser: A }], [GOOD, rescue(B)], [A, vote(C)], [GOOD, vote(C)]), D, B)
    const held = (state: GameState) => reasonsAgainst(facts(state), B, GOOD).some((r) => r.kind === 'double_act')
    expect(held(resolveNight(s, { kill: C, guard: B, inspect: B }))).toBe(true)
    expect(held(resolveNight(s, { kill: A, guard: B, inspect: B }))).toBe(false)
  })
})

describe('a good cop who has thought about it', () => {
  const underway = () => talk(morning(), [BAD, press(B)], [B, { type: 'deny', accuser: BAD }])

  it('has a word with the bad cop too, if cunning enough', () => {
    const quarrels = (i: SpeechIntent) => i.type === 'side' && i.with === B && i.against === BAD
    expect(share(many(underway(), GOOD, CUNNING), quarrels)).toBeGreaterThan(0.2)
    expect(share(many(underway(), GOOD, SMART), (i) => i.type === 'defend' && i.target === B)).toBeGreaterThan(share(many(underway(), GOOD, CUNNING), (i) => i.type === 'defend' && i.target === B))
  })

  it('does not vote for the very person they rescued, unless they are slow', () => {
    // Everybody else is after B by now.
    const s = talk(underway(), [GOOD, rescue(B)], [C, press(B)], [D, press(B)], [A, press(B)], [C, vote(B)], [D, vote(B)])
    const drops = (wit: number) => share(many(s, GOOD, wit, decideBallot), (i) => i.type === 'vote' && i.target === B)
    expect(drops(SMART)).toBe(0)
    expect(drops(DULL)).toBeGreaterThan(0.02)
  })
})

describe('in real games', () => {
  it('whoever is told that they played it together really did what it says', () => {
    let seen = 0
    for (const g of [...games('normal'), ...games('hard')]) {
      const all = speechesOf(g)
      all.forEach((e, at) => {
        if (!('reason' in e.intent) || e.intent.reason.kind !== 'double_act' || e.intent.type === 'press') return
        seen++
        const { target, reason } = e.intent
        expect(g.personalities[e.speaker]!.wit).toBeGreaterThanOrEqual(SHARP)
        const day = all.slice(0, at).filter((x) => x.day === reason.day)
        const talked = day.filter((x) => x.intent.type !== 'vote')
        const [one, two] = [target, reason.with]
        const pressed = (id: PlayerId) => talked.some((x) => x.speaker === id && (x.intent.type === 'accuse' || x.intent.type === 'press') && x.intent.target === reason.over)
        const helped = (id: PlayerId) => talked.some((x) => x.speaker === id && speaksFor(x.intent, reason.over))
        expect((pressed(one) && helped(two)) || (pressed(two) && helped(one))).toBe(true)
        for (const [a, b] of [[one, two], [two, one]]) expect(talked.some((x) => x.speaker === a && attackedBy(x.intent) === b && !isMild(x.intent))).toBe(false)
        const choice = (id: PlayerId) => day.findLast((x) => x.speaker === id && x.intent.type === 'vote')?.intent
        expect(choice(one)).toMatchObject({ target: (choice(two) as Extract<SpeechIntent, { type: 'vote' }>).target })
      })
    }
    expect(seen).toBeGreaterThan(40)
    for (const g of games('easy').slice(0, 60)) expect(speechesOf(g).some((e) => 'reason' in e.intent && e.intent.reason.kind === 'double_act')).toBe(false)
  })

  it('the reveal still tells of a rescue that came with a quarrel', () => {
    const told = [...games('normal'), ...games('hard')].flatMap((g) => duelsOf(g).filter((d) => d.kind === 'cops').map((duel) => ({ g, duel })))
    expect(told.length).toBeGreaterThan(40)
    const staged = told.filter(({ g, duel }) => speechesOf(g).some((e) => e.day === duel.day && e.speaker === duel.by && e.intent.type === 'side' && e.intent.with === duel.about))
    expect(staged.length).toBeGreaterThan(5)
    for (const { g, duel } of told) expect([duel.beats[0]!.player, duel.by].every((id) => isWolf(g.state.players[id]!.role))).toBe(true)
  })
})
