import { describe, expect, it } from 'vitest'
import { decideNightTarget, decideSpeech, type Decision } from '../brain/decide.ts'
import { claimedIn, readFacts, reasonsAgainst, speaksFor, stanceOn } from '../brain/facts.ts'
import { hunt } from '../brain/hunt.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, Mode, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const [WOLF, PARTNER, SEER, GUARD, JESTER, A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const rolesFor = (mode: Mode): Role[] =>
  mode === 'easy' ? ['wolf', 'villager', 'seer', 'villager', 'jester', 'villager', 'villager', 'villager'] : ['wolf', mode === 'hard' ? 'cub' : 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [SMART, DULL] = [0.75, 0.3]
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const vote = (s: GameState, out: PlayerId) => {
  const open = endDiscussion(s)
  const votes = open.players.flatMap((p) => (p.alive ? [{ voter: p.id, target: p.id === out ? open.players.find((o) => o.alive && o.id !== out)!.id : out }] : []))
  return resolveVote(votes.reduce((now, { voter, target }) => say(now, voter, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), open), votes)
}
const tie = (s: GameState) => {
  const open = endDiscussion(s)
  const living = open.players.filter((p) => p.alive).map((p) => p.id)
  return resolveVote(open, living.map((voter, i) => ({ voter, target: living[(i + 1) % living.length]! })))
}
type Night = { kill: PlayerId; guard?: PlayerId; inspect?: PlayerId }
const night = (s: GameState, n: Night) => {
  const has = (id: PlayerId) => s.players[id]?.alive && s.players.length > 8
  return resolveNight(s, { kill: n.kill, ...(has(GUARD) && { guard: n.guard ?? GUARD }), ...(s.players[SEER]!.alive && { inspect: n.inspect ?? A }) })
}
const start = (mode: Mode = 'normal') => endIntro(createGameWithRoles(mode, rolesFor(mode)))
const claim = (target: PlayerId, wolf = false, n = 1): SpeechIntent => ({ type: 'claim_result', night: n, target, isWolf: wolf })
/** The seer has spoken up on day 1, and D was voted out. The second night is about to begin. */
const exposed = ({ mode = 'normal', told = claim(A), first = { kill: E } }: { mode?: Mode; told?: SpeechIntent; first?: Night } = {}) =>
  vote(talk(night(start(mode), mode === 'easy' ? { ...first, kill: C } : first), [[SEER, told]]), mode === 'easy' ? B : D)
const facts = (s: GameState, id: PlayerId = A) => readFacts(playerView(s, id))
const temper = (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`t${i}`, 'normal')[id]!, wit })
const TRIES = 150
/** Whom a pack goes for, over many tempers. */
const hunts = (s: GameState, wits: readonly number[]) =>
  Array.from({ length: TRIES }, (_, i) =>
    hunt([WOLF, PARTNER].filter((id) => s.players[id]!.alive && isWolf(s.players[id]!.role)).map((id, at) => ({ view: playerView(s, id), personality: temper(i, id, wits[at] ?? wits[0]!), rng: createRng(`t${i}`, `hunt${id}`) }))),
  )
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const often = <T,>(s: GameState, id: PlayerId, wit: number, decide: (view: ReturnType<typeof playerView>, p: Personality, rng: ReturnType<typeof createRng>) => T, n = TRIES): T[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), temper(i, id, wit), createRng(`t${i}`, 'mood')))
const intents = (list: readonly (Decision<SpeechIntent> | null)[]) => list.flatMap((d) => (d ? [d.value] : []))
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 200 }, (_, i) => playGame(`tactics${i}`, level))
  cache.set(level, known)
  return known
}

describe('a pack that knows where the bodyguard stands', () => {
  const spares = (s: GameState, wits: readonly number[] = [SMART]) => share(hunts(s, wits).map((h) => h.target !== SEER))

  it('leaves a seer who has just spoken up for the next night, if either of them is sharp', () => {
    expect(spares(exposed())).toBeGreaterThan(0.6)
    expect(spares(exposed(), [DULL, SMART])).toBeGreaterThan(0.6)
    expect(spares(exposed())).toBeLessThan(0.97)
    expect(spares(exposed(), [DULL])).toBeLessThan(0.1)
  })

  it('says why, and comes back the night after', () => {
    const waiting = hunts(exposed(), [SMART]).filter((h) => h.target !== SEER)
    for (const h of waiting) expect(h.thought).toMatch(/ใบเตย|เว้น/)
    const later = vote(talk(night(exposed(), { kill: C, guard: SEER }), [[SEER, claim(B, false, 2)]]), JESTER === 4 ? B : B)
    expect(spares(later)).toBeLessThan(0.1)
  })

  it('does not wait when there is no time or no need', () => {
    // They have one of the pack already.
    expect(spares(exposed({ told: claim(PARTNER, true), first: { kill: E, inspect: PARTNER } }))).toBeLessThan(0.1)
    // Nobody died, so the next save costs the bodyguard their life.
    expect(spares(exposed({ first: { kill: A, guard: A } }))).toBeLessThan(0.1)
    // Nobody guards anyone here.
    expect(spares(exposed({ mode: 'easy' }))).toBeLessThan(0.1)
  })

  it('is not confused by one of its own who poses as the seer', () => {
    const both = vote(talk(night(start(), { kill: E }), [[PARTNER, claim(B)], [SEER, claim(A)]]), D)
    expect(spares(both)).toBeGreaterThan(0.6)
  })

  it('knows when tonight decides the game, and that the bodyguard is not at home', () => {
    const told = vote(talk(night(start(), { kill: E }), [[GUARD, { type: 'claim_role', role: 'bodyguard' }], [SEER, claim(A)]]), D)
    for (const h of hunts(told, [SMART])) if (h.target === GUARD) expect(h.thought).not.toMatch(/พรุ่งนี้กันซ้ำไม่ได้แล้ว/)
    // Five are left and two of them are wolves, so any death wins.
    const third = night(vote(night(exposed({ told: { type: 'remark' } }), { kill: C, guard: A }), B), { kill: JESTER, guard: GUARD })
    const late = hunts(tie(talk(third, [[SEER, claim(A, false, 3)]])), [SMART]).filter((h) => h.target !== SEER)
    expect(late.length).toBeGreaterThan(TRIES * 0.6)
    for (const h of late) expect(h.thought).toMatch(/ชนะ/)
  })

  it('knows when the bodyguard is gone', () => {
    const s = vote(talk(night(start(), { kill: E }), [[GUARD, { type: 'claim_role', role: 'bodyguard' }]]), D)
    const after = vote(talk(night(s, { kill: GUARD, guard: A, inspect: B }), [[SEER, claim(A)]]), C)
    expect(spares(after)).toBeLessThan(0.1)
  })
})

describe('a bodyguard with wits', () => {
  const guards = (s: GameState, wit: number) => share(often(s, GUARD, wit, decideNightTarget).map((d) => d.value === SEER))

  it('sometimes lets the pack believe the seer is watched, and is there the night after', () => {
    expect(guards(exposed(), SMART)).toBeGreaterThan(0.45)
    expect(guards(exposed(), SMART)).toBeLessThan(guards(exposed(), DULL) - 0.1)
    const second = vote(talk(night(exposed(), { kill: C, guard: A }), [[SEER, claim(B, false, 2)]]), B)
    expect(guards(second, SMART)).toBeGreaterThan(0.85)
  })

  it('does not gamble with a seer who has named a wolf, for the pack cannot wait then', () => {
    expect(guards(exposed({ told: claim(PARTNER, true), first: { kill: E, inspect: PARTNER } }), SMART)).toBeGreaterThan(0.85)
  })
})

describe('taking the credit for a night without a death', () => {
  /** The pack went for the seer on the first night, and the bodyguard was there. */
  const quiet = () => night(start(), { kill: SEER, guard: SEER })
  const claims = (s: GameState, id: PlayerId, wit: number) => intents(often(s, id, wit, decideSpeech, 400)).filter((i) => i.type === 'claim_guard')

  it('is something a sharp wolf does, with the name only the pack and the bodyguard know', () => {
    const told = claims(quiet(), WOLF, SMART)
    expect(told.length).toBeGreaterThan(20)
    expect(told.length).toBeLessThan(200)
    for (const i of told) expect(i).toEqual({ type: 'claim_guard', night: 1, target: SEER })
    expect(claims(quiet(), WOLF, DULL)).toHaveLength(0)
    expect(claims(night(start(), { kill: E }), WOLF, SMART)).toHaveLength(0)
  })

  it('comes too late once someone else has said it', () => {
    expect(claims(talk(quiet(), [[GUARD, { type: 'claim_guard', night: 1, target: SEER }]]), WOLF, SMART)).toHaveLength(0)
    expect(claims(talk(quiet(), [[PARTNER, { type: 'claim_guard', night: 1, target: SEER }]]), WOLF, SMART)).toHaveLength(0)
  })

  it('is not for a wolf that a seer has just named, nor for one whose partner poses as the seer', () => {
    const named = night(start(), { kill: A, guard: A, inspect: WOLF })
    expect(claims(talk(named, [[SEER, claim(WOLF, true)]]), WOLF, SMART)).toHaveLength(0)
    expect(claims(talk(quiet(), [[PARTNER, claim(B)]]), WOLF, SMART)).toHaveLength(0)
  })

  it('buys trust only until the real one speaks up', () => {
    const alone = talk(quiet(), [[WOLF, { type: 'claim_guard', night: 1, target: SEER }]])
    const doubt = (s: GameState) => often(s, A, 0.5, (view, p) => suspicionOf(view, readFacts(view), p)[WOLF]!).reduce((a, b) => a + b, 0) / TRIES
    expect(doubt(alone)).toBeLessThan(doubt(quiet()) - 0.3)
    expect(doubt(talk(alone, [[GUARD, { type: 'contest', target: WOLF, role: 'bodyguard' }]]))).toBeGreaterThan(doubt(alone) + 0.5)
  })
})

describe('a lie that has to fit', () => {
  /** The real seer spoke up on day 1, this wolf went along with it, and the seer is dead by day 2. */
  const after = (...said: readonly SpeechIntent[]) => {
    const day = talk(night(start(), { kill: E }), [[SEER, claim(A)], ...said.map((i) => [WOLF, i] as const)])
    return night(vote(day, D), { kill: SEER, guard: B })
  }
  const poses = (s: GameState, wit: number) => intents(often(s, WOLF, wit, decideSpeech, 800)).filter((i) => claimedIn(i) === 'seer').length
  const backing: SpeechIntent = { type: 'defend', target: SEER, reason: { kind: 'gut' } }

  it('keeps a sharp wolf from stepping into the shoes of a seer it stood up for', () => {
    expect(poses(after(), SMART)).toBeGreaterThan(20)
    expect(poses(after(backing), SMART)).toBe(0)
    expect(poses(after({ type: 'accuse', target: B, reason: { kind: 'seer_said', by: SEER } }), SMART)).toBe(0)
  })

  it('trips up a slow one, for all to see', () => {
    expect(poses(after(backing), DULL)).toBeGreaterThan(10)
  })

  it.each(['normal', 'hard'] as const)('no sharp wolf does so in %s', (level) => {
    for (const { state, personalities } of games(level)) {
      const speeches = state.events.filter((e): e is Speech => e.type === 'speech')
      speeches.forEach((e, at) => {
        if (!isWolf(state.players[e.speaker]!.role) || personalities[e.speaker]!.wit < SHARP || e.intent.type !== 'claim_result') return
        const before = speeches.slice(0, at)
        if (before.some((x) => x.speaker === e.speaker && claimedIn(x.intent) === 'seer')) return
        const seers = new Set(before.flatMap((x) => (claimedIn(x.intent) === 'seer' && x.speaker !== e.speaker ? [x.speaker] : [])))
        for (const seer of seers) expect(before.some((x) => x.speaker === e.speaker && speaksFor(x.intent, seer)), JSON.stringify(e)).toBe(false)
      })
    }
  })
})

describe('why a seer is still alive', () => {
  /** The seer spoke up on day 1, and somebody else died in the night. */
  const spared = () => night(exposed(), { kill: C, guard: SEER })
  const doubts = (s: GameState, id: PlayerId, wit: number) =>
    share(intents(often(s, id, wit, decideSpeech, 400)).map((i) => 'reason' in i && i.reason.kind === 'still_alive' && i.type !== 'defend' && i.target === SEER))

  it('is asked by sharp wolves, and by a slow villager now and then, so it proves nothing', () => {
    expect(doubts(spared(), WOLF, SMART)).toBeGreaterThan(0.1)
    expect(doubts(spared(), A, DULL)).toBeGreaterThan(0.01)
    expect(doubts(spared(), B, SMART)).toBe(0)
  })

  it('makes sense only after a night on which someone else died', () => {
    expect(doubts(night(start(), { kill: E }), WOLF, SMART)).toBe(0)
    expect(doubts(night(exposed(), { kill: SEER, guard: SEER }), WOLF, SMART)).toBe(0)
    expect(doubts(talk(spared(), [[WOLF, { type: 'defend', target: SEER, reason: { kind: 'gut' } }]]), WOLF, SMART)).toBe(0)
    for (const level of ['easy', 'normal', 'hard'] as const) for (const { state } of games(level)) {
      const speeches = state.events.filter((e): e is Speech => e.type === 'speech')
      speeches.forEach((e, at) => {
        if (!('reason' in e.intent) || e.intent.reason.kind !== 'still_alive') return
        expect(level).not.toBe('easy')
        const { target, reason } = e.intent
        expect(speeches.slice(0, at).find((x) => x.speaker === target && claimedIn(x.intent) === 'seer')?.day).toBe(reason.day)
        expect(reason.day).toBeLessThan(e.day)
        const dawn = state.events.find((x) => x.type === 'dawn' && x.day === e.day)
        expect(dawn?.type === 'dawn' && dawn.died !== null).toBe(true)
      })
    }
  })

  it('is no question when the pack has just killed another seer, or has one of its own', () => {
    const two = vote(talk(night(start(), { kill: E }), [[SEER, claim(A)], [JESTER, claim(B)]]), D)
    expect(doubts(night(two, { kill: JESTER, guard: SEER }), WOLF, SMART)).toBe(0)
    const own = vote(talk(night(start(), { kill: E }), [[PARTNER, claim(B)], [SEER, claim(A)]]), D)
    expect(doubts(night(own, { kill: C, guard: SEER }), WOLF, SMART)).toBe(0)
  })

  it('gets an answer before anything else', () => {
    // The wolf said one name and voted for another, which would make a fine retort.
    const day = vote(talk(night(start(), { kill: E }), [[SEER, claim(A)], [WOLF, { type: 'accuse', target: B, reason: { kind: 'gut' } }]]), D)
    const asked = talk(night(day, { kill: C, guard: SEER }), [[SEER, claim(B, false, 2)], [WOLF, { type: 'question', target: SEER, reason: { kind: 'still_alive', day: 1 } }]])
    for (const i of intents(often(asked, SEER, 0.5, decideSpeech, 200))) expect(i).toMatchObject({ type: 'deny', accuser: WOLF })
  })

  it('counts as doubting them for the rest of the day', () => {
    const s = talk(spared(), [[WOLF, { type: 'accuse', target: SEER, reason: { kind: 'still_alive', day: 1 } }]])
    expect(stanceOn(facts(s), WOLF, SEER, 2)).toBe('against')
    expect(reasonsAgainst(facts(s), WOLF, B).some((r) => r.kind === 'seer_said' && r.by === SEER)).toBe(false)
  })

  it('is seen through by sharp villagers, who say so', () => {
    const s = talk(spared(), [[WOLF, { type: 'accuse', target: SEER, reason: { kind: 'still_alive', day: 1 } }]])
    const answers = (wit: number) => share(intents(often(s, B, wit, decideSpeech, 400)).map((i) => i.type === 'defend' && i.target === SEER && i.reason.kind === 'still_alive'))
    expect(answers(SMART)).toBeGreaterThan(0.25)
    expect(answers(DULL)).toBe(0)
  })

  it('is not explained away by whoever has doubted or defended them already, nor once it fits', () => {
    const charge: SpeechIntent = { type: 'accuse', target: SEER, reason: { kind: 'still_alive', day: 1 } }
    const answers = (s: GameState) => intents(often(s, B, SMART, decideSpeech, 400)).filter((i) => i.type === 'defend' && i.reason.kind === 'still_alive').length
    const doubted = vote(talk(night(start(), { kill: E }), [[SEER, claim(A)], [B, { type: 'dispute', target: SEER, role: 'seer' }]]), D)
    expect(answers(talk(night(doubted, { kill: C, guard: SEER }), [[WOLF, charge]]))).toBe(0)
    expect(answers(talk(spared(), [[WOLF, charge], [B, { type: 'defend', target: SEER, reason: { kind: 'still_alive', day: 1 } }], [WOLF, charge]]))).toBe(0)
    // One question needs one answer, and none once they have owned up to making it up.
    expect(answers(talk(spared(), [[WOLF, charge], [A, { type: 'defend', target: SEER, reason: { kind: 'still_alive', day: 1 } }]]))).toBe(0)
    expect(answers(talk(spared(), [[WOLF, charge], [SEER, { type: 'claim_role', role: 'villager' }]]))).toBe(0)
    // Another seer has found them to be a wolf.
    expect(answers(talk(spared(), [[JESTER, claim(SEER, true, 2)], [WOLF, charge]]))).toBe(0)
    // The bodyguard was voted out, so nobody can have stood by them.
    const alone = vote(talk(night(start(), { kill: E }), [[SEER, claim(A)], [GUARD, { type: 'claim_role', role: 'bodyguard' }]]), GUARD)
    expect(answers(talk(night(alone, { kill: C }), [[WOLF, charge]]))).toBe(0)
  })
})
