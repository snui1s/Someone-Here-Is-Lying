import { describe, expect, it } from 'vitest'
import { decideSpeech } from '../brain/decide.ts'
import { accusersOf, readFacts, strikes } from '../brain/facts.ts'
import { hunt } from '../brain/hunt.ts'
import { createPersonalities } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
/** Every line a wolf said while the other one was still in, with what everyone knew at that moment. */
interface Moment {
  readonly line: Speech
  readonly partner: PlayerId
  readonly state: GameState
  /** Who was in at that moment. The state is that of the finished game. */
  readonly living: readonly PlayerId[]
  readonly before: readonly PublicEvent[]
}
const moments: readonly Moment[] = (['normal', 'hard'] as const).flatMap((level) =>
  Array.from({ length: 150 }, (_, i) => playGame(`pack${i}`, level).state).flatMap((state) => {
    const pack = state.players.filter((p) => isWolf(p.role)).map((p) => p.id)
    const gone = new Set<PlayerId | null>()
    return state.events.flatMap((e, at): Moment[] => {
      if (e.type === 'dawn') gone.add(e.died)
      if (e.type === 'vote') gone.add(e.eliminated)
      if (e.type === 'drag') gone.add(e.victim)
      if (e.type !== 'speech' || e.day === 0 || !pack.includes(e.speaker)) return []
      const partner = pack.find((id) => id !== e.speaker && !gone.has(id))
      return partner === undefined ? [] : [{ line: e, partner, state, living: state.players.map((p) => p.id).filter((id) => !gone.has(id)), before: state.events.slice(0, at) }]
    })
  }),
)
const factsAt = ({ state, before }: Moment) => readFacts({ ...publicGame(state), events: before })
/** Nothing can save the partner: a seer everyone knows to be real has named it, or more people are after it than two votes can match. */
const givenAway = (m: Moment) => {
  const facts = factsAt(m)
  const { day } = m.line
  const votes = new Map(facts.said.flatMap((s) => (s.day === day && s.intent.type === 'vote' ? [[s.speaker, s.intent.target] as const] : [])))
  const after = accusersOf(facts, m.partner, day)
  const against = m.living.filter((id) => !isWolf(m.state.players[id]!.role) && (votes.has(id) ? votes.get(id) === m.partner : after.includes(id)))
  return against.length > 2 || facts.provenSeer !== null && facts.claims.some((c) => c.speaker === facts.provenSeer && c.isWolf && c.target === m.partner)
}

describe('two wolves', () => {
  it('stand together once a single wrong vote wins them the game', () => {
    const close = moments.filter((m) => m.living.length - 1 <= 4)
    expect(close.length).toBeGreaterThan(200)
    const isOpen = ({ line: { intent } }: Moment) => intent.type === 'question' && intent.reason.kind === 'gut'
    for (const m of close.filter((c) => strikes(c.line.intent, c.partner) && !isOpen(c) && !givenAway(c))) expect.soft(m.line).toBe('no blow at the partner')
  })

  it('put their votes together then, where those count most', () => {
    const finals = new Map<GameState, Map<PlayerId, Moment>>()
    for (const m of moments) if (m.living.length - 1 <= 4 && m.line.intent.type === 'vote') finals.set(m.state, (finals.get(m.state) ?? new Map<PlayerId, Moment>()).set(m.line.speaker, m))
    const pairs = [...finals.values()].map((votes) => [...votes.values()]).filter((votes) => votes.length === 2 && !votes.some((m) => strikes(m.line.intent, m.partner)))
    const targets = pairs.map((votes) => new Set(votes.map((m) => (m.line.intent.type === 'vote' ? m.line.intent.target : null))))
    expect(pairs.length).toBeGreaterThan(20)
    expect(targets.filter((t) => t.size === 1).length / pairs.length).toBeGreaterThan(0.85)
  })

  it('write each other off only once the others have', () => {
    let left = 0
    for (const m of moments) {
      const { intent } = m.line
      if (intent.type !== 'vote' || intent.target !== m.partner || m.before.some((e) => e.type === 'speech' && e.day === m.line.day && e.speaker === m.line.speaker && e.intent.type === 'snap')) continue
      left++
      const votes = new Map<PlayerId, PlayerId>()
      for (const e of m.before) if (e.type === 'speech' && e.day === m.line.day && e.intent.type === 'vote') votes.set(e.speaker, e.intent.target)
      const count = (id: PlayerId) => [...votes.values()].filter((v) => v === id).length
      const lead = Math.max(0, ...m.state.players.filter((p) => p.id !== m.partner && p.id !== m.line.speaker).map((p) => count(p.id)))
      const voices = new Set(accusersOf(factsAt(m), m.partner, m.line.day).filter((id) => id !== m.line.speaker)).size
      expect.soft(givenAway(m) || (count(m.partner) >= lead && (voices >= 3 || count(m.partner) >= 2)), JSON.stringify(m.line)).toBe(true)
    }
    // Leaving a sinking partner is still part of the game.
    expect(left).toBeGreaterThan(10)
  })
})

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, , GUARD, , A, B, , D] = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const temper = (i: number, id: PlayerId, wit: number) => ({ ...createPersonalities(`c${i}`, 'normal')[id]!, wit })
const [SMART, DULL] = [0.75, 0.3]
const lines = (s: GameState, id: PlayerId, wit: number, n = 300) => Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), temper(i, id, wit), createRng(`c${i}`, 'mood')))
const share = (all: readonly boolean[]) => all.filter(Boolean).length / all.length
const quietMorning = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: B, guard: B, inspect: A })
const tie = (s: GameState) => {
  const open = endDiscussion(s)
  const living = open.players.filter((p) => p.alive).map((p) => p.id)
  return resolveVote(open, living.map((voter, i) => ({ voter, target: living[(i + 1) % living.length]! })))
}

describe('good cop, bad cop', () => {
  const pressed = () => talk(quietMorning(), [PARTNER, { type: 'accuse', target: A, reason: { kind: 'gut' } }])
  const helps = (s: GameState, id: PlayerId, wit: number) => share(lines(s, id, wit).map((d) => d.value.type === 'defend' && d.value.target === A && d.ploy?.move === 'set'))

  it('is played by a sharp wolf when the other one has somebody by the throat', () => {
    expect(helps(pressed(), WOLF, SMART)).toBeGreaterThan(0.15)
    expect(helps(pressed(), WOLF, DULL)).toBe(0)
    expect(helps(quietMorning(), WOLF, SMART)).toBe(0)
  })

  it('works, because people think better of whoever stood up for them, the sharp less so', () => {
    const s = talk(pressed(), [WOLF, { type: 'defend', target: A, reason: { kind: 'gut' } }])
    const trust = (state: GameState, wit: number) => {
      const view = playerView(state, A)
      return Array.from({ length: 100 }, (_, i) => suspicionOf(view, readFacts(view), temper(i, A, wit))[WOLF]!).reduce((a, b) => a + b, 0) / 100
    }
    const gained = (wit: number) => trust(pressed(), wit) - trust(s, wit)
    expect(gained(DULL)).toBeGreaterThan(0.2)
    expect(gained(0.95)).toBeLessThan(gained(DULL) / 2)
  })
})

describe('the hunt for the bodyguard', () => {
  const night = (s: GameState, wit: number) =>
    Array.from({ length: 200 }, (_, i) => hunt([WOLF, PARTNER].map((id) => ({ view: playerView(s, id), personality: temper(i, id, wit), rng: createRng(`c${i}`, `kill${id}`) }))).target)
  const hinted = () => tie(talk(quietMorning(), [GUARD, { type: 'defend', target: B, reason: { kind: 'no_death', day: 1 } }]))

  it('follows a word that only the bodyguard could have meant, if the pack is sharp', () => {
    const [sharp, dull] = [SMART, DULL].map((wit) => share(night(hinted(), wit).map((t) => t === GUARD)))
    expect(sharp).toBeGreaterThan(dull! + 0.25)
  })

  it('gets no such word from a sharp bodyguard', () => {
    const hints = (wit: number) => share(lines(quietMorning(), GUARD, wit).map((d) => d.value.type === 'defend' && d.value.reason.kind === 'no_death'))
    expect(hints(DULL)).toBeGreaterThan(0.1)
    expect(hints(SMART)).toBe(0)
  })

  it('may be drawn off by someone who says they know, whom the cunning do not take at their word', () => {
    const told = tie(talk(quietMorning(), [D, { type: 'withhold' }]))
    const went = (wit: number) => share(night(told, wit).map((t) => t === D))
    expect(went(DULL)).toBeGreaterThan(share(night(tie(quietMorning()), DULL).map((t) => t === D)) + 0.2)
    expect(went(0.95)).toBeLessThan(went(DULL) - 0.1)
  })
})
