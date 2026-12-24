import { describe, expect, it } from 'vitest'
import { decideArgument, decideSpeech } from '../brain/decide.ts'
import { attackedBy, claimedIn, holdersOf, readFacts, speaksFor, struckBy, unanswered, UNIQUE_ROLES, type Facts } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { topicsOf, weighedIn } from '../brain/topic.ts'
import { createGameWithRoles, endDiscussion, endIntro, NAMES, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`claims${i}`, level))
  cache.set(level, known)
  return known
}
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech')
/** What the table knew just before event number `at`. */
function factsAt({ state }: PlayedGame, at: number): Facts {
  const events = state.events.slice(0, at)
  const gone = new Set(events.flatMap((e) => (e.type === 'dawn' ? [e.died] : e.type === 'vote' ? [e.eliminated] : e.type === 'drag' ? [e.victim] : [])))
  return readFacts({ ...publicGame(state), players: publicGame(state).players.map((p) => ({ ...p, alive: !gone.has(p.id) })), events })
}

const [WOLF, , SEER, GUARD, FAKE, A, B, C, D, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const morning = () => {
  const met = ROLES.reduce((s, _, id) => say(s, id, 'intro', { type: 'introduce', role: 'villager' }), createGameWithRoles('normal', ROLES))
  return resolveNight(endIntro(met), { kill: VICTIM, guard: GUARD, inspect: WOLF })
}
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((state, [who, intent]) => say(state, who, 1, intent), s)
/** A pretender comes first, the real seer calls them a fake and names a wolf, and the wolf hits back with the same claim. */
const FAKE_FIRST: readonly (readonly [PlayerId, SpeechIntent])[] = [[FAKE, { type: 'claim_result', night: 1, target: A, isWolf: false }]]
const THEN_REAL = [...FAKE_FIRST, [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true, rival: FAKE }]] as const
const THEN_WOLF = [...THEN_REAL, [WOLF, { type: 'claim_result', night: 1, target: SEER, isWolf: true, rival: SEER }]] as const
const often = <T,>(s: GameState, id: PlayerId, decide: (view: ReturnType<typeof playerView>, p: ReturnType<typeof createPersonalities>[number], rng: ReturnType<typeof createRng>) => T): T[] =>
  Array.from({ length: 150 }, (_, i) => decide(playerView(s, id), createPersonalities(`c${i}`, 'normal')[id]!, createRng(`c${i}`, 'mood')))
const factsOf = (s: GameState) => readFacts(publicGame(s))

describe('a second claim to the same role', () => {
  it('stays a matter of its own when something worse is said about one of the two', () => {
    const before = topicsOf(factsOf(talk(morning(), THEN_REAL)), 1)
    const after = topicsOf(factsOf(talk(morning(), THEN_WOLF)), 1)
    for (const topics of [before, after]) expect(topics.some((t) => t.kind === 'same_role' && [t.subject, t.by].includes(FAKE) && [t.subject, t.by].includes(SEER))).toBe(true)
    expect(after.filter((t) => t.kind === 'wolf_claim').map((t) => t.subject).sort()).toEqual([WOLF, SEER])
  })

  it('is an attack on whoever claimed it first, who has to answer', () => {
    const s = talk(morning(), THEN_WOLF)
    expect(struckBy(THEN_REAL[1]![1])).toEqual([WOLF, FAKE])
    expect(unanswered(factsOf(s), FAKE, 1).map((w) => w.speaker)).toEqual([SEER])
    const replies = often(s, FAKE, decideArgument).map((d) => d.value)
    expect(share(replies.map((i) => struckBy(i).includes(SEER) || (i.type === 'deny' && i.accuser === SEER) || (i.type === 'claim_role' && i.role === 'villager')))).toBeGreaterThan(0.9)
  })

  it('says whom it calls a liar, in the words as well as in the meaning', () => {
    let named = 0
    for (const level of LEVELS) for (const g of games(level)) speeches(g).forEach(({ intent, speaker }, i) => {
      if (intent.type !== 'claim_result') return
      const text = g.lines[i]!.text
      const others = NAMES.filter((name, id) => id !== intent.target && id !== speaker && text.includes(name))
      if (intent.rival === undefined || intent.rival === intent.target) expect(others, text).toEqual([])
      else {
        named++
        expect(others, text).toEqual([NAMES[intent.rival]])
      }
    })
    expect(named).toBeGreaterThan(50)
  })

  /** Every time someone claims to be the seer while another living player already does, before the votes. */
  const doubles = (level: Difficulty) => games(level).flatMap((g) => g.state.events.flatMap((e, at) => {
    if (e.type !== 'speech' || e.day === 0 || !([1, 2, 'clash'] as const).includes(e.round as 1) || claimedIn(e.intent) !== 'seer') return []
    const facts = factsAt(g, at)
    const holders = holdersOf(facts, 'seer').filter((id) => id !== e.speaker)
    if (facts.held.get(e.speaker)?.role === 'seer' || holders.length !== 1) return []
    const rest = g.state.events.slice(at + 1).filter((x): x is Speech => x.type === 'speech' && x.day === e.day && (x.round === 1 || x.round === 2 || x.round === 'clash'))
    const touches = ({ intent: i }: Speech, id: PlayerId) => struckBy(i).includes(id) || speaksFor(i, id) || ('target' in i && i.target === id) || (i.type === 'deny' && (i.accuser === id || (i.also?.includes(id) ?? false))) || ('reason' in i && (('by' in i.reason && i.reason.by === id) || ('with' in i.reason && i.reason.with === id)))
    const first = holders[0]!
    return [{ late: e.round === 'clash', answered: rest.some((x) => x.speaker === first && touches(x, e.speaker)), noticed: rest.some((x) => x.speaker !== first && x.speaker !== e.speaker && !struckBy(e.intent).includes(x.speaker) && (touches(x, e.speaker) || touches(x, first))) }]
  }))

  it.each(LEVELS)('never passes in silence, not even late in the day, in %s', (level) => {
    const all = doubles(level)
    expect(all.length).toBeGreaterThan(40)
    expect(share(all.map((d) => d.answered || d.noticed))).toBeGreaterThan(0.96)
    expect(share(all.map((d) => d.answered))).toBeGreaterThan(0.85)
  })

  it('gets a word from the rest of the table even when it comes in the open argument', () => {
    const late = LEVELS.flatMap(doubles).filter((d) => d.late)
    expect(late.length).toBeGreaterThan(40)
    expect(share(late.map((d) => d.noticed))).toBeGreaterThan(0.85)
  })
})

it('nobody picks up a story again after owning up to having made it up', () => {
  let seen = 0
  for (const level of LEVELS) for (const g of games(level)) {
    const all = speeches(g)
    all.forEach((s, i) => {
      if (s.intent.type !== 'claim_role' || s.intent.role !== 'villager') return
      seen++
      for (const later of all.slice(i + 1)) if (later.speaker === s.speaker) expect(['claim_result', 'claim_guard'], g.lines[i]!.text).not.toContain(later.intent.type)
    })
  }
  expect(seen).toBeGreaterThan(30)
})

describe('once the real seer is known', () => {
  /** The wolf is voted out, the pretender is still there. */
  const proven = () => {
    const open = endDiscussion(talk(morning(), THEN_WOLF))
    const votes = [WOLF, 1, SEER, GUARD, FAKE, A, B, C, D].map((voter) => ({ voter, target: voter === WOLF || voter === GUARD ? SEER : voter === FAKE ? A : WOLF }))
    const voted = resolveVote(votes.reduce((s, { voter, target }) => say(s, voter, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), open), votes)
    return resolveNight(voted, { kill: D, guard: A, inspect: B })
  }

  it('scolding someone for doubting them does not count as having dealt with the pretender', () => {
    const s = talk(proven(), [[A, { type: 'credit', target: SEER, wolf: WOLF }], [B, { type: 'accuse', target: GUARD, reason: { kind: 'voted_seer', day: 1, seer: SEER } }]])
    const fake = topicsOf(factsOf(s), 2).find((t) => t.kind === 'fake_seer')!
    expect(fake.subject).toBe(FAKE)
    expect(weighedIn(factsOf(s), B, fake)).toBe(false)
    expect(weighedIn(factsOf(talk(s, [[B, { type: 'accuse', target: FAKE, reason: { kind: 'fake_seer', seer: SEER } }]])), B, fake)).toBe(true)
  })

  it.each(['normal', 'hard'] as const)('somebody else takes the pretender to task the same day, in %s', (level) => {
    const dealt = games(level).flatMap((g) => g.state.events.flatMap((e, at) => {
      if (e.type !== 'dawn') return []
      const facts = factsAt(g, at + 1)
      const fakes = holdersOf(facts, 'seer').filter((id) => id !== facts.provenSeer)
      if (facts.provenSeer === null || facts.provenOn !== e.day - 1 || fakes.length === 0) return []
      const today = speeches(g).filter((s) => s.day === e.day && s.intent.type !== 'vote' && !fakes.includes(s.speaker) && s.speaker !== facts.provenSeer)
      return today.length === 0 ? [] : [today.some((s) => fakes.some((id) => attackedBy(s.intent) === id || (s.intent.type === 'warn' && s.intent.target === id)))]
    }))
    expect(dealt.length).toBeGreaterThan(8)
    expect(share(dealt)).toBeGreaterThan(0.9)
  })

  it('nobody asks who the real one is any more', () => {
    for (const level of LEVELS) for (const g of games(level)) {
      let line = 0
      g.state.events.forEach((e, at) => {
        if (e.type !== 'speech') return
        const { text } = g.lines[line++]!
        if (e.intent.type !== 'remark' || !/ผู้หยั่งรู้/.test(text) || !/กันแน่|พิสูจน์|คนไหนจริง|กี่คน|ใครล่ะ/.test(text)) return
        expect(factsAt(g, at).provenSeer, text).toBeNull()
      })
    }
  })
})

describe('whoever holds a role knows who is lying about it', () => {
  it('never speaks up for a pretender', () => {
    for (const level of LEVELS) for (const g of games(level)) g.state.events.forEach((e, at) => {
      if (e.type !== 'speech' || e.day === 0) return
      const role = g.state.players[e.speaker]!.role
      if (role === 'wolf' || !UNIQUE_ROLES.includes(role)) return
      const liars = [...factsAt(g, at).held].flatMap(([id, h]) => (id !== e.speaker && h.role === role ? [id] : []))
      for (const id of liars) expect(speaksFor(e.intent, id), g.lines[speeches(g).indexOf(e)]!.text).toBe(false)
    })
  })

  it('voices a doubt instead, while still keeping quiet about being the real one', () => {
    const quiet = talk(morning(), [...FAKE_FIRST, [A, { type: 'accuse', target: FAKE, reason: { kind: 'gut' } }]])
    const lines = often(quiet, SEER, decideSpeech).map((d) => d.value)
    expect(lines.some((i) => speaksFor(i, FAKE))).toBe(false)
    expect(share(lines.map((i) => i.type === 'dispute' && i.target === FAKE))).toBeGreaterThan(0.1)
  })
})
