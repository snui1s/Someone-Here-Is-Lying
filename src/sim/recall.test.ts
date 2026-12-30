import { describe, expect, it } from 'vitest'
import { decideBallot, decideRecount, decideSpeech, type Decision } from '../brain/decide.ts'
import { heldRoles, quarrelWithout, readFacts, reasonsAgainst, speaksFor, strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { isNews } from '../brain/thread.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 150 }, (_, i) => playGame(`recall${i}`, level))
  cache.set(level, known)
  return known
}
/** Every line of every game, with what was said before it and who was left. */
const lines = (level: Difficulty) =>
  games(level).flatMap(({ state }) => {
    const all = state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
    const goneBy = (s: Speech) => state.events.slice(0, state.events.indexOf(s)).flatMap((e) => (e.type === 'dawn' ? [e.died] : e.type === 'vote' ? [e.eliminated] : e.type === 'drag' ? [e.victim] : []))
    return all.map((s, i) => ({ s, past: all.slice(0, i), today: all.slice(0, i).filter((x) => x.day === s.day), left: () => state.players.filter((p) => !goneBy(s).includes(p.id)) }))
  })

const [WOLF, , SEER, GUARD, , DOUBTER, ALLY, OTHER, QUIET, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const talk = (s: GameState, said: readonly (readonly [PlayerId, SpeechIntent])[], round: 'intro' | 1 = 1) => said.reduce((state, [who, intent]) => say(state, who, round, intent), s)
const introduced = (who: Readonly<Record<number, 'villager' | null>> = {}) =>
  endIntro(talk(createGameWithRoles('normal', ROLES), ROLES.map((_, id) => [id, { type: 'introduce', role: id in who ? who[id]! : 'villager' }] as const), 'intro'))
const morning = (s = introduced()) => resolveNight(s, { kill: VICTIM, guard: GUARD, inspect: WOLF })
const facts = (s: GameState, id: PlayerId = OTHER) => readFacts(playerView(s, id))
const often = <T,>(s: GameState, id: PlayerId, decide: (view: ReturnType<typeof playerView>, p: ReturnType<typeof createPersonalities>[number], rng: ReturnType<typeof createRng>) => T, n = 200): T[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), createPersonalities(`r${i}`, 'normal')[id]!, createRng(`r${i}`, 'recall')))
const intents = (list: readonly (Decision<SpeechIntent> | null)[]) => list.flatMap((d) => (d ? [d.value] : []))
const ask = (target: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'gut' } })

describe('what people remember about themselves', () => {
  it('nobody holds a hidden role against anyone while hiding their own', () => {
    const s = morning(introduced({ [DOUBTER]: null, [ALLY]: null }))
    expect(reasonsAgainst(facts(s), ALLY, DOUBTER).map((r) => r.kind)).not.toContain('hid_role')
    expect(reasonsAgainst(facts(s), OTHER, DOUBTER).map((r) => r.kind)).toContain('hid_role')
    for (const level of LEVELS) for (const { s: line, past } of lines(level)) {
      if (!('reason' in line.intent) || line.intent.reason.kind !== 'hid_role') continue
      const hid = past.some((e) => e.speaker === line.speaker && e.intent.type === 'introduce' && e.intent.role === null)
      expect(hid && !heldRoles(past).has(line.speaker) && !past.some((e) => e.speaker === line.speaker && e.intent.type === 'snap'), JSON.stringify(line)).toBe(false)
    }
  })

  it('nobody votes for someone they reported as no wolf', () => {
    const s = talk(morning(), [
      [DOUBTER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }],
      ...[SEER, GUARD, ALLY, QUIET].map((id) => [id, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }] as const),
    ])
    for (const { value } of often(endDiscussion(s), DOUBTER, decideBallot)) expect(value.target).not.toBe(OTHER)
    const voted = [SEER, GUARD, ALLY, QUIET, WOLF].reduce((now, id) => say(now, id, 'ballot', { type: 'vote', target: OTHER, reason: { kind: 'gut' }, from: null }), say(endDiscussion(s), DOUBTER, 'ballot', { type: 'vote', target: QUIET, reason: { kind: 'gut' }, from: null }))
    for (const d of often(voted, DOUBTER, decideRecount)) expect(d?.value.target).not.toBe(OTHER)
  })

  it.each(LEVELS)('nobody who says they are the seer votes against their own word, in %s', (level) => {
    for (const { s, past, left } of lines(level)) {
      if (s.intent.type !== 'vote') continue
      const { target } = s.intent
      if (heldRoles(past).get(s.speaker)?.role !== 'seer') continue
      const cleared = new Set(past.flatMap((e) => (e.speaker === s.speaker && e.intent.type === 'claim_result' && !e.intent.isWolf ? [e.intent.target] : [])))
      if (!cleared.has(target)) continue
      // Unless that leaves nobody but the other wolf.
      const isPack = left().some((p) => p.id === s.speaker && isWolf(p.role))
      expect(left().filter((p) => p.id !== s.speaker && !cleared.has(p.id) && !(isPack && isWolf(p.role))), JSON.stringify(s)).toEqual([])
    }
  })

  it.each(LEVELS)('a death is not held against someone whom the dead had cleared since, in %s', (level) => {
    for (const { s, past } of lines(level)) {
      const reason = 'reason' in s.intent ? s.intent.reason : null
      if (reason?.kind !== 'victim_suspected' || !('target' in s.intent)) continue
      const { target } = s.intent
      const last = past.findLast((e) => e.speaker === reason.victim && ((e.intent.type === 'accuse' && e.intent.target === target) || (e.intent.type === 'claim_result' && e.intent.target === target)))
      expect(last?.intent.type === 'claim_result' && !last.intent.isWolf, JSON.stringify(s)).toBe(false)
    }
  })

  it.each(LEVELS)('nobody rests their innocence on a rival or on a seer they called a fake, in %s', (level) => {
    for (const { s, past } of lines(level)) {
      if (s.intent.type !== 'deny' || s.intent.clearedBy === undefined) continue
      const seer = s.intent.clearedBy
      const isRival = past.findLast((e) => e.speaker === s.speaker && (e.intent.type === 'claim_role' || e.intent.type === 'claim_result'))?.intent.type === 'claim_result'
      const doubted = past.some((e) => e.speaker === s.speaker && ((e.intent.type === 'dispute' && e.intent.role === 'seer' && e.intent.target === seer) || (e.intent.type === 'claim_result' && e.intent.isWolf && e.intent.target === seer)))
      expect(isRival || doubted, JSON.stringify(s)).toBe(false)
    }
  })
})

describe('a friendly question', () => {
  it('is no quarrel to take sides in', () => {
    const s = talk(morning(), [[DOUBTER, ask(ALLY)], [ALLY, { type: 'deny', accuser: DOUBTER }]])
    expect(quarrelWithout(facts(s), OTHER, 1)).toBeNull()
    const charged = talk(morning(), [[DOUBTER, { type: 'accuse', target: ALLY, reason: { kind: 'gut' } }], [ALLY, { type: 'deny', accuser: DOUBTER }]])
    expect(quarrelWithout(facts(charged), OTHER, 1)).toEqual({ attacker: DOUBTER, target: ALLY })
    for (const i of intents(often(s, OTHER, decideSpeech))) expect(i.type, JSON.stringify(i)).not.toBe('side')
  })

  it('does not go to someone who has just said whom they suspect', () => {
    const s = talk(morning(), [[DOUBTER, { type: 'accuse', target: ALLY, reason: { kind: 'gut' } }]])
    for (const i of intents(often(s, OTHER, decideSpeech, 400))) {
      if (i.type === 'question' && i.reason.kind === 'gut') expect(i.target).not.toBe(DOUBTER)
    }
  })

  it('leaves nothing to forgive once it is answered', () => {
    const s = talk(morning(), [[OTHER, ask(ALLY)], [ALLY, { type: 'deny', accuser: OTHER }]])
    for (const i of intents(often(s, OTHER, decideSpeech, 400))) expect(i.type).not.toBe('accept')
  })
})

describe('a stand taken today', () => {
  it.each(LEVELS)('is not swapped for the other side of a quarrel without news, in %s', (level) => {
    for (const { s, today } of lines(level)) {
      if (s.intent.type !== 'side') continue
      const friend = s.intent.with
      const at = today.findLastIndex((e) => e.speaker === s.speaker && (strikes(e.intent, friend) || speaksFor(e.intent, friend)) && e.intent.type !== 'question')
      if (at < 0 || !strikes(today[at]!.intent, friend)) continue
      const news = today.slice(at + 1).some((e) => (e.speaker === friend && (isNews(e.intent) || e.intent.type === 'contest')) || (e.intent.type === 'claim_result' && e.intent.target === friend))
      expect(news, JSON.stringify([today[at], s])).toBe(true)
    }
  })

  it.each(LEVELS)('is known to those who ask: nobody who has named someone is asked for a name, in %s', (level) => {
    for (const { s, today } of lines(level)) {
      if (s.day === 0 || s.intent.type !== 'question' || s.intent.reason.kind !== 'gut') continue
      const { target } = s.intent
      // A choice between two names is not one of their own.
      expect(today.some((e) => e.speaker === target && e.intent.type === 'accuse' && e.intent.reason.kind !== 'chose'), JSON.stringify(s)).toBe(false)
    }
  })

  it('being called a wolf by someone is something to hold against them', () => {
    const s = talk(morning(), [[DOUBTER, { type: 'claim_result', night: 1, target: OTHER, isWolf: true }]])
    expect(reasonsAgainst(facts(s), OTHER, DOUBTER).map((r) => r.kind)).toContain('accused_me')
  })

  it('claiming a role in a quarrel is no hiding of it', () => {
    const s = introduced({ [DOUBTER]: null })
    const claimed = talk(morning(introduced({ [DOUBTER]: null })), [[DOUBTER, { type: 'contest', target: GUARD, role: 'bodyguard' }]])
    expect(reasonsAgainst(facts(resolveNight(s, { kill: VICTIM, guard: GUARD, inspect: WOLF })), OTHER, DOUBTER).map((r) => r.kind)).toContain('hid_role')
    expect(reasonsAgainst(facts(claimed), OTHER, DOUBTER).map((r) => r.kind)).not.toContain('hid_role')
  })
})

describe('what the table has just heard', () => {
  it('nobody thanks an unknown bodyguard while someone says it was them', () => {
    const quiet = resolveNight(introduced(), { kill: VICTIM, guard: VICTIM, inspect: WOLF })
    const notes = (s: GameState) => often(s, OTHER, decideSpeech, 400).filter((d) => d?.value.type === 'remark' && d.value.note === 'guard_spent').length
    expect(notes(quiet)).toBeGreaterThan(0)
    expect(notes(talk(quiet, [[GUARD, { type: 'claim_role', role: 'bodyguard' }]]))).toBe(0)
  })

  it('someone who has just shouted that they are the wolf is voted on for that', () => {
    const s = endDiscussion(talk(morning(), [
      [DOUBTER, { type: 'accuse', target: ALLY, reason: { kind: 'gut' } }], [SEER, { type: 'accuse', target: ALLY, reason: { kind: 'gut' } }],
      [ALLY, { type: 'claim_role', role: 'jester' }], [QUIET, { type: 'claim_role', role: 'jester' }],
      [ALLY, { type: 'snap', target: DOUBTER, blurt: 'wolf' }],
    ]))
    const against = often(s, OTHER, decideBallot).flatMap(({ value }) => (value.target === ALLY ? [value.reason.kind === 'blurted_wolf'] : []))
    expect(against.length).toBeGreaterThan(60)
    expect(against.filter(Boolean).length / against.length).toBeGreaterThan(0.9)
  })

  it.each(LEVELS)('nobody stands up for, asks or goes after someone who has left, in %s', (level) => {
    for (const { s, left } of lines(level)) {
      if (!['defend', 'accuse', 'question', 'press', 'warn', 'plead', 'dispute', 'contest', 'vote'].includes(s.intent.type) || !('target' in s.intent)) continue
      const { target } = s.intent
      expect(left().some((p) => p.id === target), JSON.stringify(s)).toBe(true)
    }
  })

  it.each(LEVELS)('nobody moves their vote because someone else moved theirs, in %s', (level) => {
    for (const { s } of lines(level)) if (s.intent.type === 'vote' && s.intent.from !== null) expect(s.intent.reason.kind).not.toBe('moved_vote')
  })

  it.each(LEVELS)('nobody is blamed for suspecting someone the speaker is after as well, in %s', (level) => {
    for (const { s, today } of lines(level)) {
      if (!('reason' in s.intent)) continue
      const { reason } = s.intent
      if ((reason.kind !== 'no_reason' && reason.kind !== 'followed' && reason.kind !== 'hounded') || s.intent.type === 'press') continue
      const last = today.findLast((e) => e.speaker === s.speaker && ((e.intent.type === 'vote' && e.intent.target === reason.against) || (e.intent.type === 'accuse' && e.intent.target === reason.against)))
      expect(last, JSON.stringify(s)).toBeUndefined()
    }
  })
})
