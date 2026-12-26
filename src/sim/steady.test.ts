import { describe, expect, it } from 'vitest'
import { decideArgument, decideBallot, decideSpeech } from '../brain/decide.ts'
import { isMild, strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Reason, Role, Round, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 150 }, (_, i) => playGame(`steady${i}`, level))
  cache.set(level, known)
  return known
}
/** Every line, with what was said before it that day. */
const lines = (level: Difficulty) =>
  games(level).flatMap(({ state }) => {
    const all = state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
    return all.map((s, i) => ({ s, role: state.players[s.speaker]!.role, today: all.slice(0, i).filter((x) => x.day === s.day) }))
  })
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, , SEER, GUARD, JESTER, A, B, C, , VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
const talk = (s: GameState, said: readonly (readonly [PlayerId, SpeechIntent])[], round: Round = 1) => said.reduce((now, [id, intent]) => say(now, id, round, intent), s)
const often = (s: GameState, id: PlayerId, decide: typeof decideSpeech = decideSpeech, n = 300): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), createPersonalities(`d${i}`, 'normal')[id]!, createRng(`d${i}`, 'mood')).value)
const votesFor = (s: GameState, id: PlayerId, target: PlayerId) => share(often(s, id, decideBallot as typeof decideSpeech).map((i) => i.type === 'vote' && i.target === target))
const accuse = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'accuse', target, reason })

describe('an open question', () => {
  it('is not answered with a role', () => {
    // "ใครน่าจะหอนเก่งสุดในวง", "ไม่ปิดก็ได้ พี่เป็นบอดี้การ์ด".
    const s = talk(morning(), [[A, accuse(GUARD)], [B, accuse(GUARD)], [C, { type: 'question', target: GUARD, reason: { kind: 'gut' } }]])
    for (const decide of [decideSpeech, decideArgument]) for (const i of often(s, GUARD, decide)) expect(['claim_role', 'claim_guard'], JSON.stringify(i)).not.toContain(i.type)
    // They will say so as soon as it is about them.
    expect(often(talk(s, [[GUARD, { type: 'deny', accuser: C }], [B, accuse(GUARD)]]), GUARD).some((i) => i.type === 'claim_role')).toBe(true)
  })
})

describe('what someone said earlier today', () => {
  it('about a jester keeps them from voting for one', () => {
    // Game 1: ข้าวหอม warned the table about น้ำหวาน, then joined in the vote against her.
    const heat = [[JESTER, { type: 'claim_role', role: 'jester' }], [A, accuse(JESTER)], [B, accuse(JESTER)], [SEER, accuse(JESTER)]] as const
    const [quiet, warned] = [talk(morning(), heat), talk(morning(), [...heat, [C, { type: 'warn', target: JESTER }]])].map(endDiscussion)
    expect(votesFor(quiet!, C, JESTER)).toBeGreaterThan(0.05)
    expect(votesFor(warned!, C, JESTER)).toBeLessThan(votesFor(quiet!, C, JESTER) / 3)
  })

  it('to let someone go keeps them from voting for that one out of nowhere', () => {
    // Game 3: ภูผา was fine with what ใบเตย said, and voted for her four lines later without a reason.
    const asked = [[C, accuse(A)], [A, { type: 'deny', accuser: C }]] as const
    const [held, eased] = [talk(morning(), asked), talk(morning(), [...asked, [C, { type: 'accept', target: A }]])].map(endDiscussion)
    expect(votesFor(eased!, C, A)).toBeLessThan(votesFor(held!, C, A) / 2)
  })

  it('holds after the vote: nobody lets go of whoever they have just voted for', () => {
    for (const level of LEVELS) for (const { s, today } of lines(level)) {
      if (s.intent.type !== 'accept') continue
      const vote = today.findLast((x) => x.speaker === s.speaker && x.intent.type === 'vote')?.intent
      expect(vote?.type === 'vote' && vote.target === s.intent.target, JSON.stringify(s)).toBe(false)
    }
  })

  it('is not taken back by an inspection of their own', () => {
    // Game 3: ใบเตย went after ภูผา twice, then said that she had found him to be no wolf.
    const seen: boolean[] = []
    for (const level of LEVELS) for (const { s, today, role } of lines(level)) {
      // The real one tells what they found, also of a rival who lies about the role and is no wolf.
      if (s.day === 0 || role === 'seer' || s.intent.type !== 'claim_result' || s.intent.isWolf) continue
      const { target } = s.intent
      seen.push(today.some((x) => x.speaker === s.speaker && strikes(x.intent, target) && !isMild(x.intent)))
    }
    expect(seen.length).toBeGreaterThan(80)
    expect(share(seen)).toBeLessThan(0.02)
  })
})
