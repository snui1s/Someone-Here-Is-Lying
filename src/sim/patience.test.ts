import { describe, expect, it } from 'vitest'
import { tricksOf } from '../app/trick.ts'
import { decideSpeech } from '../brain/decide.ts'
import { readFacts } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { baitsIn, soundingsIn } from '../brain/tricks.ts'
import { createGameWithRoles, endIntro, playerView, publicGame, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame } from './play.ts'

/* Two who know the truth and keep it to themselves for a while: a seer who asks around first, and a bodyguard who lets a thief talk. Only in hard games. */

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES = (mode: Difficulty): Role[] => ['wolf', mode === 'hard' ? 'cub' : 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, CUB, SEER, GUARD, , A, B, C, , E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const start = (mode: Difficulty) => endIntro(createGameWithRoles(mode, ROLES(mode)))
/** E is dead, and the seer has found the wolf. */
const found = (mode: Difficulty = 'hard') => resolveNight(start(mode), { kill: E, guard: C, inspect: WOLF })
/** Nobody has died, since the bodyguard stood by B. */
const saved = (mode: Difficulty = 'hard') => resolveNight(start(mode), { kill: B, guard: B, inspect: A })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const lines = (s: GameState, id: PlayerId, wit: number, n = 300): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), { ...createPersonalities(`p${i}`, s.mode)[id]!, wit }, createRng(`p${i}`, 'mood')).value)
const share = (all: readonly SpeechIntent[], test: (i: SpeechIntent) => boolean) => all.filter(test).length / all.length
const asks = (kind: string) => (i: SpeechIntent) => i.type === 'question' && i.reason.kind === kind
const sound = (target: PlayerId, about: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'sounding', day: 1, about } })
const tells = (i: SpeechIntent) => i.type === 'claim_result' && i.target === WOLF && i.isWolf

describe('a seer who has found a wolf', () => {
  it('may ask somebody about them first, but only the sharp in a hard game', () => {
    const all = lines(found(), SEER, 0.8)
    expect(share(all, asks('sounding'))).toBeGreaterThan(0.2)
    for (const i of all) if (asks('sounding')(i)) expect(i).toMatchObject({ reason: { about: WOLF } })
    expect(share(lines(found(), SEER, 0.45), asks('sounding'))).toBe(0)
    expect(share(lines(found('normal'), SEER, 0.8), asks('sounding'))).toBe(0)
  })

  it('tells what they saw once the answer is in, and never says anything false', () => {
    const s = talk(found(), [SEER, sound(CUB, WOLF)], [CUB, { type: 'defend', target: WOLF, reason: { kind: 'gut' }, answers: SEER }])
    expect(soundingsIn(readFacts(publicGame(s)).said)).toMatchObject([{ by: SEER, whom: CUB, about: WOLF, answer: 'for' }])
    const all = lines(s, SEER, 0.8)
    expect(share(all, tells)).toBeGreaterThan(0.8)
    for (const i of all) if (i.type === 'claim_result') expect(i).toMatchObject({ target: WOLF, isWolf: true })
  })
})

describe('whoever is asked about somebody', () => {
  const covers = (i: SpeechIntent) => i.type === 'defend' && i.target === WOLF
  const drops = (i: SpeechIntent) => i.type === 'accuse' && i.target === WOLF
  it('stands up for the other wolf when they are one, unless they are cunning enough to give them up', () => {
    const s = talk(found(), [A, sound(CUB, WOLF)])
    expect(share(lines(s, CUB, 0.7), covers)).toBeGreaterThan(0.2)
    expect(share(lines(s, CUB, 0.7), drops)).toBe(0)
    expect(share(lines(s, CUB, 0.95), covers)).toBe(0)
    expect(share(lines(s, CUB, 0.95), drops)).toBeGreaterThan(0.4)
    // Honest people stand up for others as well, only less often.
    const honest = share(lines(talk(found(), [A, sound(B, WOLF)]), B, 0.7), covers)
    expect(honest).toBeGreaterThan(0)
    expect(honest).toBeLessThan(share(lines(s, CUB, 0.7), covers))
  })
})

describe('a bodyguard whose save somebody else takes credit for', () => {
  const stolen = (mode: Difficulty = 'hard') => talk(saved(mode), [WOLF, { type: 'claim_guard', night: 1, target: B }])
  const objects = (i: SpeechIntent) => i.type === 'dispute' && i.target === WOLF

  it('admires them rather than object', () => {
    const all = lines(stolen(), GUARD, 0.8)
    expect(share(all, asks('how_saved'))).toBeGreaterThan(0.5)
    expect(share(all, objects)).toBeLessThan(0.05)
    expect(share(lines(stolen('normal'), GUARD, 0.8), asks('how_saved'))).toBe(0)
  })

  it('is not the only one who asks, or it would give them away', () => {
    expect(share(lines(stolen(), A, 0.8), asks('how_saved'))).toBeGreaterThan(0.03)
  })

  it('comes forward once people have shown where they stand, and not at once', () => {
    const asked = talk(stolen(), [GUARD, { type: 'question', target: WOLF, reason: { kind: 'how_saved', day: 1, whom: B } }], [WOLF, { type: 'deny', accuser: GUARD }])
    // Everyone is told that the praise was not meant.
    const claims = (i: SpeechIntent) => i.type === 'claim_guard' && i.target === B && i.exposes === WOLF
    expect(share(lines(asked, GUARD, 0.8), claims)).toBeLessThan(0.1)
    const fans = talk(asked, [CUB, { type: 'defend', target: WOLF, reason: { kind: 'gut' } }], [A, { type: 'defend', target: WOLF, reason: { kind: 'gut' } }])
    expect(share(lines(fans, GUARD, 0.8), claims)).toBeGreaterThan(0.8)
  })
})

describe('in whole games', () => {
  const games = Array.from({ length: 300 }, (_, i) => playGame(`patience${i}`, 'hard'))

  it('keeps every inspection of the real seer true', () => {
    for (const { state } of games) for (const e of state.events.filter((x): x is Speech => x.type === 'speech')) {
      if (e.intent.type !== 'claim_result' || state.players[e.speaker]!.role !== 'seer') continue
      expect(e.intent.isWolf).toBe(['wolf', 'cub'].includes(state.players[e.intent.target]!.role))
    }
  })

  it('has many people ask around, so that nobody can tell the seer by it', () => {
    const by = games.flatMap(({ state }) => soundingsIn(readFacts(publicGame(state)).said).map((q) => state.players[q.by]!.role))
    expect(by.length).toBeGreaterThan(60)
    expect(by.filter((role) => role === 'seer').length / by.length).toBeLessThan(0.45)
  })

  it('tells both in the reveal', () => {
    const kinds = games.flatMap((g) => tricksOf(g).map((d) => d.kind))
    expect(kinds).toContain('sounding')
    // It takes a save, and a wolf bold enough to claim it.
    expect(kinds.filter((k) => k === 'thief').length).toBeGreaterThan(0)
    const baits = games.flatMap(({ state }) => baitsIn(readFacts(publicGame(state)).said))
    expect(baits.length).toBeGreaterThan(kinds.filter((k) => k === 'thief').length)
  })
})
