import { describe, expect, it } from 'vitest'
import { mayBeSeer, readFacts, speaksFor } from '../brain/facts.ts'
import { publicGame } from '../engine/game.ts'
import type { Difficulty, PlayerId, PublicEvent, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 200 }, (_, i) => playGame(`stance${i}`, level))
  cache.set(level, known)
  return known
}
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
/** Every line, with what was said before it, earlier that day first. */
const lines = (level: Difficulty) =>
  games(level).flatMap((g) => {
    const all = speeches(g)
    return all.map((s, i) => ({ g, s, past: all.slice(0, i), today: all.slice(0, i).filter((x) => x.day === s.day) }))
  })
const named = (past: readonly Speech[], by: PlayerId, target: PlayerId) => past.some((x) => x.speaker === by && x.intent.type === 'claim_result' && x.intent.isWolf && x.intent.target === target)
/** What everyone could know right before this line. */
const factsAt = (g: PlayedGame, s: Speech) => {
  const game = publicGame(g.state)
  const events = game.events.slice(0, game.events.indexOf(s))
  const gone = new Set(events.flatMap((e) => (e.type === 'dawn' ? [e.died] : e.type === 'vote' ? [e.eliminated] : e.type === 'drag' ? [e.victim] : [])))
  return readFacts({ ...game, events, players: game.players.map((p) => ({ ...p, alive: !gone.has(p.id) })) })
}
const against = (intent: SpeechIntent, id: PlayerId) => (intent.type === 'accuse' || intent.type === 'press') && intent.target === id

describe.each(LEVELS)('people remember where they stand, in %s', (level) => {
  it('nobody doubts, accuses or stands up for themselves', () => {
    for (const { s } of lines(level)) if ('target' in s.intent && s.intent.type !== 'claim_guard') expect(s.intent.target, JSON.stringify(s)).not.toBe(s.speaker)
  })

  it('nobody stands up for someone they have just voted for', () => {
    for (const { s, today } of lines(level)) {
      const vote = today.findLast((x) => x.speaker === s.speaker && x.intent.type === 'vote')
      if (vote?.intent.type === 'vote') expect(speaksFor(s.intent, vote.intent.target)).toBe(false)
    }
  })

  it('nobody blames someone for standing up for a person they believe themselves', () => {
    for (const { s, today } of lines(level)) {
      if (!('reason' in s.intent) || (s.intent.reason.kind !== 'vouched' && s.intent.reason.kind !== 'shielded')) continue
      const { for: friend } = s.intent.reason
      expect(today.some((x) => x.speaker === s.speaker && speaksFor(x.intent, friend))).toBe(false)
    }
  })

  it('a seer goes by their own inspection and by nothing else', () => {
    for (const { g, s, past } of lines(level)) {
      if (!('reason' in s.intent) || s.intent.type === 'defend' || !named(past, s.speaker, s.intent.target)) continue
      const facts = factsAt(g, s)
      // Whoever has been caught lying, or gave the role up, has no inspection left to go by.
      if (!mayBeSeer(facts, s.speaker)) continue
      expect(s.intent.reason).toEqual({ kind: 'seer_said', by: s.speaker })
    }
  })

  it('whoever says they found a wolf votes for that one, true or not', () => {
    let seen = 0
    for (const { g, s, past } of lines(level)) {
      if (s.intent.type !== 'vote' || past.some((x) => x.day === s.day && x.speaker === s.speaker && x.intent.type === 'snap')) continue
      const facts = factsAt(g, s)
      const found = past.flatMap((x) => (x.speaker === s.speaker && x.intent.type === 'claim_result' && x.intent.isWolf && facts.alive.includes(x.intent.target) ? [x.intent.target] : []))
      if (found.length === 0 || !mayBeSeer(facts, s.speaker)) continue
      seen++
      expect(found).toContain(s.intent.target)
    }
    expect(seen).toBeGreaterThan(10)
  })

  it('nobody calls a seer a fake on the day they went by that seer’s word', () => {
    for (const { s, today } of lines(level)) {
      if (s.intent.type !== 'dispute' || s.intent.role !== 'seer') continue
      const { target } = s.intent
      const last = today.findLast((x) => x.speaker === s.speaker && 'reason' in x.intent && x.intent.reason.kind === 'seer_said')
      if (last && 'reason' in last.intent && last.intent.reason.kind === 'seer_said') expect(last.intent.reason.by).not.toBe(target)
    }
  })

  it('nobody is blamed for siding with a wolf they helped to vote out', () => {
    for (const { g, s } of lines(level)) {
      if (!('reason' in s.intent) || s.intent.reason.kind !== 'defended_wolf') continue
      const { target, reason: { wolf } } = s.intent
      expect(g.state.events.some((e) => e.type === 'vote' && e.eliminated === wolf && e.votes.some((v) => v.voter === target && v.target === wolf))).toBe(false)
    }
  })

  it('nobody is told they gave no reason once they have told what their inspection found', () => {
    for (const { s, past } of lines(level)) {
      if ('reason' in s.intent && s.intent.reason.kind === 'no_reason' && s.intent.type !== 'press') expect(named(past, s.intent.target, s.intent.reason.against)).toBe(false)
    }
  })

  it('nobody takes the word of a seer who called them a wolf', () => {
    for (const { s, past } of lines(level)) {
      if ('reason' in s.intent && s.intent.reason.kind === 'seer_said') expect(named(past, s.intent.reason.by, s.speaker)).toBe(false)
    }
  })

  it('nobody finds a wolf in someone they stood up for the same day', () => {
    for (const { s, today } of lines(level)) {
      if (s.intent.type !== 'claim_result' || !s.intent.isWolf) continue
      const { target } = s.intent
      expect(today.some((x) => x.speaker === s.speaker && speaksFor(x.intent, target))).toBe(false)
    }
  })

  it('nobody is told they changed their aim, or followed the others, when it was their aim from the start', () => {
    for (const { s, past } of lines(level)) {
      if (!('reason' in s.intent) || s.intent.type === 'press') continue
      const { reason, target } = s.intent
      if (reason.kind !== 'switched' && reason.kind !== 'followed') continue
      const day = past.filter((x) => x.day === reason.day)
      const first = (by: PlayerId, at: PlayerId) => day.findIndex((x) => x.speaker === by && (against(x.intent, at) || (x.intent.type === 'claim_result' && x.intent.isWolf && x.intent.target === at)))
      if (reason.kind === 'switched') expect(first(target, reason.from)).toBeLessThan(first(target, reason.to))
      else expect(day.slice(0, first(target, reason.against)).filter((x) => x.speaker !== target && against(x.intent, reason.against)).length).toBeGreaterThanOrEqual(2)
    }
  })

  it('a night without a death is worked out that morning, not days later', () => {
    for (const { g, s } of lines(level)) {
      if (s.intent.type === 'remark' && s.intent.note === 'guard_spent') expect(g.state.events).toContainEqual({ type: 'dawn', day: s.day, died: null })
    }
  })

  it('a role laid bare gets a word from two others before the day is over', () => {
    const heard = lines(level).flatMap(({ g, s, past }) => {
      const { intent } = s
      if (s.day === 0 || (s.round !== 1 && s.round !== 2) || (intent.type !== 'claim_role' && intent.type !== 'claim_guard' && intent.type !== 'claim_result') || (intent.type === 'claim_role' && intent.role === 'villager')) return []
      const rest = speeches(g).slice(past.length + 1).filter((x) => x.day === s.day && x.round !== 'ballot' && x.round !== 'recount')
      const about = (x: Speech) => x.speaker !== s.speaker && (('target' in x.intent && x.intent.target === s.speaker) || (x.intent.type === 'side' && (x.intent.with === s.speaker || x.intent.against === s.speaker)) || ('reason' in x.intent && (('by' in x.intent.reason && x.intent.reason.by === s.speaker) || ('seer' in x.intent.reason && x.intent.reason.seer === s.speaker) || ('with' in x.intent.reason && x.intent.reason.with === s.speaker))))
      return [new Set(rest.filter(about).map((x) => x.speaker)).size >= 2]
    })
    expect(heard.length).toBeGreaterThan(30)
    expect(share(heard)).toBeGreaterThan(0.85)
  })

  it('whoever is threatened answers the threat', () => {
    for (const { g, s, past } of lines(level)) {
      if (s.intent.type !== 'threaten') continue
      const { target } = s.intent
      const next = speeches(g)[past.length + 1]
      if (next?.speaker !== target || next.day !== s.day || next.intent.type === 'vote' || next.intent.type === 'snap') continue
      // "I am the cub myself" says that the threat is empty.
      expect(next.intent.type === 'threaten' || ('target' in next.intent && next.intent.target === s.speaker) || (next.intent.type === 'deny' && next.intent.accuser === s.speaker) || next.intent.type.startsWith('claim')).toBe(true)
    }
  })
})
