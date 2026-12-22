import { createRng } from '../engine/rng.ts'
import { isWolf } from '../engine/game.ts'
import type { PlayerId, PlayerView } from '../engine/types.ts'
import { mismatches, type Facts } from './facts.ts'
import type { Personality } from './personality.ts'

export type Suspicion = Record<PlayerId, number>

/** A wolf looks a little kinder on its own, without giving the game away. */
const KIN = 1.2
const LONE_SEER = 1
/** Certainty from private knowledge. Far above anything talk can add up to. */
const KNOWN = 100

/** How wolf-like each other living or dead player looks to this viewer. */
export function suspicionOf(view: PlayerView, facts: Facts, personality: Personality): Suspicion {
  const me = view.self
  const score: Suspicion = {}
  for (const p of view.players) {
    score[p.id] = createRng(String(personality.quirk), `${me}:${p.id}`)() * (0.8 + personality.paranoia)
  }
  const add = (id: PlayerId, n: number) => {
    score[id] = score[id]! + n
  }

  const isLie = (claim: Facts['claims'][number]) =>
    (claim.isWolf ? facts.notWolf.has(claim.target) : facts.caught.has(claim.target)) ||
    (claim.target === me && claim.isWolf !== isWolf(view.role)) ||
    (view.role === 'seer' && claim.speaker !== me)
  const liars = new Set(facts.claims.filter(isLie).map((c) => c.speaker))
  /** Named a wolf who turned out to be one. */
  const proven = new Set(facts.claims.filter((c) => c.isWolf && facts.caught.has(c.target)).map((c) => c.speaker))
  const credibility = (speaker: PlayerId) => (liars.has(speaker) ? 0 : proven.has(speaker) ? 1.8 : facts.seerClaimers.size > 1 ? 0.5 : 1)
  for (const id of proven) add(id, -2)
  // A seer nobody contradicts is worth hearing out. Two of them cancel each other.
  if (view.mode !== 'easy' && facts.seerClaimers.size === 1) for (const id of facts.seerClaimers) if (!liars.has(id)) add(id, -LONE_SEER)

  for (const liar of liars) add(liar, 4)
  // Claims repeat across rounds, so only the latest word per speaker and target counts.
  const latest = new Map(facts.claims.map((c) => [`${c.speaker}:${c.target}`, c]))
  for (const c of latest.values()) add(c.target, (c.isWolf ? 2 : -1.2) * credibility(c.speaker) * (1 - personality.paranoia * 0.4))

  // Killing whoever named you is a poor way to look innocent.
  for (const { day, victim } of facts.victims) {
    for (const c of latest.values()) if (c.speaker === victim && c.isWolf && c.day === day - 1) add(c.target, 0.8 * credibility(victim))
  }

  // Saying the same thing again the same day adds nothing.
  const heard = new Set<string>()
  for (const { day, speaker, intent } of facts.said) {
    const key = `${day}:${speaker}:${intent.type}:${'target' in intent ? intent.target : intent.type === 'side' ? intent.against : ''}`
    if (speaker === me || heard.has(key)) continue
    heard.add(key)
    if (intent.type === 'accuse') {
      add(intent.target, 0.2)
      if (intent.target === me) add(speaker, 0.3 + personality.paranoia * 0.6)
      if (intent.reason.kind === 'gut') add(speaker, 0.25)
    }
    if (intent.type === 'question') add(intent.target, 0.2)
    if (intent.type === 'defend') add(intent.target, -0.3)
    if (intent.type === 'press') add(intent.target, 0.1)
    if (intent.type === 'side') add(intent.against, 0.1)
    if (intent.type === 'dispute') add(intent.target, 0.15)
    if (intent.type === 'accept') add(intent.target, -0.2)
    if (intent.type === 'deny' && intent.accuser === null) add(speaker, 0.2)
  }

  for (const [wolf, day] of facts.caught) {
    for (const v of facts.votes) if (v.day === day && v.target === wolf) add(v.voter, -0.6)
    const friends = facts.said.flatMap((s) =>
      s.day <= day && ((s.intent.type === 'defend' && s.intent.target === wolf) || (s.intent.type === 'side' && s.intent.with === wolf)) ? [s.speaker] : [],
    )
    for (const id of new Set(friends)) add(id, 1.1)
  }
  // Calling oneself the cub is either the truth or a reckless lie.
  for (const id of facts.threats.keys()) add(id, 1.2)

  for (const p of view.players) {
    const was = facts.introduced.get(p.id)
    const now = facts.story.get(p.id)
    if (was === null && now === undefined) add(p.id, 0.15)
    // Hiding a power on the first morning is only sensible.
    if (was && now && was !== now) add(p.id, now === 'seer' || now === 'bodyguard' ? 0.1 : 0.4)
  }

  for (const v of facts.votes) {
    if (v.voter === me) continue
    if (v.target === me) add(v.voter, 0.3 + personality.paranoia * 0.5)
    if (facts.notWolf.has(v.target)) add(v.voter, 0.35)
  }
  for (const p of view.players) add(p.id, mismatches(facts, p.id).length * 0.8)
  for (const { victim } of facts.victims) {
    for (const s of facts.said) {
      if (s.speaker === victim && s.intent.type === 'accuse') add(s.intent.target, 1.2)
    }
  }

  for (const id of view.pack ?? []) add(id, -KIN)
  for (const r of view.seerResults ?? []) score[r.target] = r.isWolf ? KNOWN : -KNOWN
  // The wolf never attacks itself, so whoever the guard saved is innocent.
  if (view.bodyguard?.save) score[view.bodyguard.save.target] = -KNOWN
  return score
}

/** Highest first. */
export const ranked = (score: Suspicion, ids: readonly PlayerId[]): PlayerId[] =>
  [...ids].sort((a, b) => score[b]! - score[a]!)
