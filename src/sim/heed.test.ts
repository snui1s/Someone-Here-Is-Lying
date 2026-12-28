import { describe, expect, it } from 'vitest'
import { decideArgument, decideBallot, decideSpeech } from '../brain/decide.ts'
import { heldRoles, readFacts, speaksFor, strikes, turnsOn } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { peopleIn } from '../brain/thread.ts'
import { topicsOf } from '../brain/topic.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, publicGame, resolveDrag, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, FriendPair, GameState, PlayerId, PublicEvent, Reason, Role, Round, SpeechIntent } from '../engine/types.ts'
import { nextSpeaker } from './argue.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 200 }, (_, i) => playGame(`heed${i}`, level))
  cache.set(level, known)
  return known
}
const speeches = ({ state }: PlayedGame) => state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length

const ROLES: Role[] = ['cub', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [CUB, PARTNER, SEER, GUARD, JESTER, A, B, C, D, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = (friends: readonly FriendPair[] = []) => resolveNight(endIntro(createGameWithRoles('hard', ROLES, friends)), { kill: VICTIM, guard: GUARD, inspect: CUB })
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[], round: Round = 1) => lines.reduce((now, [id, intent]) => say(now, id, round, intent), s)
const often = (s: GameState, id: PlayerId, decide: typeof decideSpeech = decideSpeech, n = 200): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), createPersonalities(`h${i}`, 'hard')[id]!, createRng(`h${i}`, 'mood')).value)
const accuse = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'accuse', target, reason })
const vote = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'vote', target, reason, from: null })
/** Somebody takes up the threat itself: calls the bluff, or takes them at their word. */
const heeds = (i: SpeechIntent) => (i.type === 'dispute' && i.role === 'cub') || ('reason' in i && i.reason.kind === 'claimed_cub')

describe('"I am the cub, vote me out and you die too"', () => {
  // Game 6: after ฟ้าใส said so, the others went on quoting the inspection as news, and she denied everything.
  const named = [SEER, { type: 'claim_result', night: 1, target: CUB, isWolf: true }] as const
  const threat = [CUB, { type: 'threaten', target: SEER }] as const
  const confessed = (friends?: readonly FriendPair[]) => talk(morning(friends), [named, threat])

  it('is what the table talks about from then on', () => {
    expect(topicsOf(readFacts(publicGame(confessed())), 1)[0]).toMatchObject({ kind: 'threat', subject: CUB })
    for (const id of [A, JESTER, GUARD]) expect(share(often(confessed(), id).map(heeds))).toBeGreaterThan(0.75)
    const later = talk(confessed(), [[A, accuse(CUB, { kind: 'claimed_cub' })], [B, { type: 'dispute', target: CUB, role: 'cub' }], [JESTER, accuse(D)]])
    for (const i of often(later, C, decideArgument)) if ('reason' in i && 'target' in i && i.target === CUB) expect(i.reason.kind).toBe('claimed_cub')
  })

  it('is why people vote for whoever said it', () => {
    for (const i of often(endDiscussion(confessed()), A, decideBallot as typeof decideSpeech)) if (i.type === 'vote' && i.target === CUB) expect(['claimed_cub', 'crowd']).toContain(i.reason.kind)
  })

  it('cannot be followed by business as usual', () => {
    const pressed = talk(confessed(), [[A, accuse(CUB, { kind: 'claimed_cub' })]])
    const quiet = talk(pressed, [[CUB, { type: 'deny', accuser: A }], [B, { type: 'remark' }]])
    for (const decide of [decideSpeech, decideArgument]) for (const i of [pressed, quiet].flatMap((s) => often(s, CUB, decide))) expect(['deny', 'remark', 'claim_role', 'snap'], JSON.stringify(i)).toContain(i.type)
  })

  it('leaves a friend and the other wolf nothing but to call it a bluff', () => {
    for (const i of often(confessed([[CUB, A]]), A)) expect(speaksFor(i, CUB), JSON.stringify(i)).toBe(false)
    expect(share(often(confessed([[CUB, A]]), A).map((i) => i.type === 'dispute' && i.role === 'cub'))).toBeGreaterThan(0.7)
    expect(often(confessed(), PARTNER).some((i) => 'reason' in i && i.reason.kind === 'claimed_cub')).toBe(false)
  })

  it('is taken up within two lines in whole games, and nobody quotes anything older', () => {
    let seen = 0
    const quick: boolean[] = []
    for (const g of games('hard')) speeches(g).forEach((s, i, all) => {
      if (s.intent.type !== 'threaten') return
      const rest = all.slice(i + 1).filter((x) => x.day === s.day)
      const next = rest.filter((x) => x.round !== 'ballot' && x.round !== 'recount' && x.intent.type !== 'snap')
      if (next.length > 1) quick.push(next.slice(0, 2).some((x) => heeds(x.intent) || x.intent.type === 'threaten' || strikes(x.intent, s.speaker) || (x.intent.type === 'deny' && x.intent.accuser === s.speaker)))
      for (const { speaker, intent } of rest) {
        if (speaker === s.speaker) {
          expect(intent.type, JSON.stringify(intent)).not.toBe('defend')
          expect(intent.type).not.toBe('plead')
          continue
        }
        // Whoever has taken it back is another matter.
        const held = heldRoles(all.slice(0, all.indexOf(rest.find((x) => x.intent === intent)!)))
        if (held.get(s.speaker)?.role !== 'cub') continue
        expect(speaksFor(intent, s.speaker), JSON.stringify(intent)).toBe(false)
        // Someone who has lost their temper votes for whoever made them, and does not care why.
        if (all.some((x) => x.day === s.day && x.speaker === speaker && x.intent.type === 'snap')) continue
        // Nor can one of two self-declared cubs blame the other for it.
        if (!('reason' in intent) || intent.target !== s.speaker || held.get(speaker)?.role === 'cub') continue
        seen++
        const { reason } = intent
        // Whoever inspected them goes by that. What came out afterwards is news as well.
        const isNew = 'day' in reason && reason.day === s.day && (reason.kind === 'snapped' || reason.kind === 'blurted_wolf' || reason.kind === 'slipped')
        const isTheirs = (reason.kind === 'seer_said' && reason.by === speaker) || reason.kind === 'accused_me' || reason.kind === 'crowd'
        expect(reason.kind === 'claimed_cub' || isNew || isTheirs, JSON.stringify(intent)).toBe(true)
      }
    })
    expect(seen).toBeGreaterThan(100)
    expect(share(quick)).toBeGreaterThan(0.85)
  })
})

describe('a threat that came to nothing', () => {
  const list = (target: PlayerId) => [CUB, PARTNER, SEER, GUARD, JESTER, A, B, C, D].map((voter) => ({ voter, target: voter === target ? SEER : target }))
  const gone = (by: PlayerId, kill: PlayerId) => {
    const s = endDiscussion(talk(morning(), [[by, { type: 'threaten', target: A }]]))
    const declared = list(by).reduce((now, { voter, target }) => say(now, voter, 'ballot', vote(target)), s)
    return resolveNight(resolveVote(declared, list(by)), { kill, guard: JESTER, inspect: PARTNER })
  }
  const recalls = (i: SpeechIntent) => i.type === 'debunk'

  it('is thrown back the next morning, first of all by whoever was meant to die', () => {
    expect(share(often(gone(D, B), A).map(recalls))).toBeGreaterThan(0.7)
    expect(share(often(gone(D, B), C).map(recalls))).toBeGreaterThan(0.25)
    for (const i of often(gone(D, B), A)) if (i.type === 'debunk') expect(i).toEqual({ type: 'debunk', by: D, whom: A })
    // Once is enough, and there is nothing to say when they did die.
    expect(often(talk(gone(D, B), [[C, { type: 'debunk', by: D, whom: A }]]), A).some(recalls)).toBe(false)
    expect(often(gone(D, A), C).some(recalls)).toBe(false)
  })

  it('is no empty threat once they have dragged somebody else along', () => {
    const s = endDiscussion(talk(morning(), [[CUB, { type: 'threaten', target: A }]]))
    const declared = list(CUB).reduce((now, { voter, target }) => say(now, voter, 'ballot', vote(target)), s)
    const after = resolveNight(resolveDrag(resolveVote(declared, list(CUB)), B), { kill: C, guard: JESTER, inspect: PARTNER })
    expect(often(after, A).some(recalls)).toBe(false)
  })

  it('comes up in most games where it happens', () => {
    const told: boolean[] = []
    for (const g of games('hard')) {
      const { events } = g.state
      events.forEach((e, at) => {
        if (e.type !== 'vote' || e.eliminated === null) return
        const words = events.slice(0, at).findLast((x) => x.type === 'speech' && x.speaker === e.eliminated && x.intent.type === 'threaten')
        if (words?.type !== 'speech' || words.intent.type !== 'threaten') return
        const { target } = words.intent
        // Whoever was gone before the vote could not be taken along any more.
        if (events.slice(0, at).some((x) => (x.type === 'dawn' && x.died === target) || (x.type === 'vote' && x.eliminated === target) || (x.type === 'drag' && x.victim === target))) return
        const rest = events.slice(at + 1)
        if (rest.some((x) => (x.type === 'drag' && x.day === e.day) || (x.type === 'dawn' && x.day === e.day + 1 && x.died === target)) || !rest.some((x) => x.type === 'speech')) return
        told.push(rest.some((x) => x.type === 'speech' && x.intent.type === 'debunk' && x.intent.whom === target))
      })
    }
    expect(told.length).toBeGreaterThan(8)
    expect(share(told)).toBeGreaterThan(0.8)
  })
})

describe('a friend who votes against a friend', () => {
  const friends: FriendPair[] = [[A, B]]
  const voted = () => talk(endDiscussion(talk(morning(friends), [[C, accuse(A)], [A, { type: 'deny', accuser: C }]])), [[C, vote(A)], [B, vote(A)], [D, vote(A)]], 'ballot')

  it('hears about it', () => {
    // Game 5: ต้นกล้า voted against ขุนเขา, who had stood up for him all day and had nothing to say to that.
    const next = often(voted(), A, decideArgument)
    expect(share(next.map((i) => peopleIn(i).includes(B)))).toBeGreaterThan(0.75)
    expect(share(next.map((i) => 'reason' in i && i.reason.kind === 'betrayed_me' && i.target === B))).toBeGreaterThan(0.6)
    const people = createPersonalities('heed', 'hard')
    const order = Array.from({ length: 200 }, (_, i) => nextSpeaker(publicGame(voted()), 1, people, [SEER, GUARD, A, B, C, D], createRng(`o${i}`, 'order')))
    expect(share(order.map((id) => id === A))).toBeGreaterThan(0.55)
  })

  it('is not stood up for in the same breath', () => {
    const before = talk(morning(friends), [[D, accuse(B)], [C, accuse(A)]])
    const s = talk(endDiscussion(before), [[B, vote(A)]], 'ballot')
    for (const i of often(s, A, decideBallot as typeof decideSpeech)) if (i.type === 'vote' && 'against' in i.reason) expect(i.reason.against).not.toBe(B)
  })

  it('is told off after turning down a plea as well', () => {
    // Game 4: ต้นกล้า would not help ฟ้าใส, who went on to shout at somebody else.
    const s = talk(morning(friends), [[C, accuse(A)], [D, accuse(A)], [A, { type: 'plead', target: B }], [B, { type: 'refuse', target: A }]], 'clash')
    expect(share(often(s, A, decideArgument).map((i) => i.type === 'deny' && i.accuser === B))).toBeGreaterThan(0.6)
  })

  it('gets an answer in most games', () => {
    const heard: boolean[] = []
    for (const level of ['normal', 'hard'] as const) for (const g of games(level)) speeches(g).forEach((s, i, all) => {
      if (s.intent.type !== 'vote' || s.round !== 'ballot' || !s.intent.betrays) return
      const { target } = s.intent
      const past = all.slice(0, i)
      const rest = all.slice(i + 1).filter((x) => x.day === s.day)
      // Whoever began it has nothing to complain about, and hearing the same thing twice is no surprise.
      if (past.some((x) => x.day === s.day && ((x.speaker === target && turnsOn(x.intent, s.speaker)) || (x.speaker === s.speaker && turnsOn(x.intent, target))))) return
      if (heldRoles(past).get(target)?.role === 'cub') return
      heard.push(rest.some((x) => x.speaker === target && x.intent.type !== 'vote' && peopleIn(x.intent).includes(s.speaker)))
    })
    expect(heard.length).toBeGreaterThan(45)
    expect(share(heard)).toBeGreaterThan(0.8)
  })
})
