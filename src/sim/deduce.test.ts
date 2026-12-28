import { describe, expect, it } from 'vitest'
import { decideBallot } from '../brain/decide.ts'
import { readFacts, reasonsAgainst } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { GameState, PlayerId, Role, SpeechIntent } from '../engine/types.ts'
import { playGame } from './play.ts'

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, SEER, GUARD, JESTER, A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const claim = (target: PlayerId, night: number, isWolf = false): SpeechIntent => ({ type: 'claim_result', target, night, isWolf })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const out = (s: GameState, who: PlayerId) => {
  const open = endDiscussion(s)
  const living = open.players.filter((p) => p.alive).map((p) => p.id)
  return resolveVote(open, living.map((voter) => ({ voter, target: voter === who ? living.find((id) => id !== who)! : who })))
}
const start = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: E, guard: GUARD, inspect: A })

describe('counting out loud', () => {
  /** One wolf is out. The seer has cleared A and B, and only the other wolf is left besides them. */
  const cornered = () => {
    let s = out(talk(start(), [SEER, claim(A, 1)]), WOLF)
    s = out(resolveNight(s, { kill: GUARD, guard: GUARD === 3 ? SEER : A, inspect: B }), D)
    s = resolveNight(s, { kill: C, inspect: JESTER })
    return talk(s, [SEER, claim(B, 2)], [SEER, claim(JESTER, 3)])
  }

  it('leaves one name, and whoever was cleared says it and votes for it', () => {
    const s = cornered()
    const facts = readFacts(playerView(s, A))
    expect(facts.alive).toEqual([PARTNER, SEER, JESTER, A, B])
    expect(reasonsAgainst(facts, A, PARTNER)).toContainEqual({ kind: 'unchecked', seer: SEER })
    expect(reasonsAgainst(facts, A, B).some((r) => r.kind === 'unchecked')).toBe(false)
    const open = endDiscussion(s)
    const votes = Array.from({ length: 200 }, (_, i) => decideBallot(playerView(open, A), createPersonalities(`d${i}`, 'normal')[A]!, createRng(`d${i}`, 'v')).value)
    expect(votes.filter((v) => v.target === PARTNER).length).toBeGreaterThan(140)
    expect(votes.filter((v) => v.reason.kind === 'unchecked').length).toBeGreaterThan(60)
  })

  it('says nothing to someone whom no seer has cleared', () => {
    expect(reasonsAgainst(readFacts(playerView(start(), A)), A, PARTNER).some((r) => r.kind === 'unchecked')).toBe(false)
  })
})

describe('thinking back', () => {
  it('holds a wolf’s kind word against whoever got it, once the wolf is out', () => {
    const s = out(talk(start(), [WOLF, claim(PARTNER, 1)]), WOLF)
    const next = resolveNight(s, { kill: C, guard: SEER, inspect: B })
    expect(reasonsAgainst(readFacts(playerView(next, A)), A, PARTNER)).toContainEqual({ kind: 'cleared_by_wolf', wolf: WOLF })
    expect(reasonsAgainst(readFacts(playerView(start(), A)), A, PARTNER).some((r) => r.kind === 'cleared_by_wolf')).toBe(false)
  })

  it('remembers who went by another seer before claiming to be one', () => {
    const s = talk(start(), [SEER, claim(A, 1)], [WOLF, { type: 'defend', target: SEER, reason: { kind: 'gut' } }], [WOLF, claim(B, 1)])
    expect(reasonsAgainst(readFacts(playerView(s, C)), C, WOLF)).toContainEqual({ kind: 'took_their_word', seer: SEER })
    expect(reasonsAgainst(readFacts(playerView(s, C)), C, SEER).some((r) => r.kind === 'took_their_word')).toBe(false)
  })
})

describe('a bodyguard who has named whom they saved', () => {
  it('never turns on that one', () => {
    for (const level of ['normal', 'hard'] as const) for (let i = 0; i < 150; i++) {
      const { state } = playGame(`ward${i}`, level)
      const ward = new Map<PlayerId, PlayerId>()
      for (const e of state.events) {
        if (e.type !== 'speech') continue
        const { intent } = e
        if ((intent.type === 'accuse' || intent.type === 'vote') && ward.get(e.speaker) === intent.target) expect.soft(e).toBe('no blow at the one they saved')
        if (intent.type === 'claim_guard') ward.set(e.speaker, intent.target)
        if (intent.type === 'set_right' || intent.type === 'unmask') ward.set(e.speaker, intent.real)
        if (intent.type === 'claim_role') ward.delete(e.speaker)
      }
    }
  })
})
