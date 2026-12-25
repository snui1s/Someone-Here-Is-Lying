import type { PlayerId, PublicGame, SpeechIntent } from '../engine/types.ts'
import { attackedBy, strikes } from './facts.ts'
import type { Personality } from './personality.ts'

/** How hard each kind of attack lands. */
const ATTACK: Partial<Record<SpeechIntent['type'], number>> = {
  question: 0.05, side: 0.1, dispute: 0.1, press: 0.1, vote: 0.13, accuse: 0.16, claim_result: 0.3, threaten: 0.35, contest: 0.16, snap: 0.2, bequeath: 0.16,
}
const COMFORT = 0.08
/** How much of what was said to someone wears off with every line that is about something else. */
const EASE = 0.05
const SEER_LOST = 0.2
/** Someone dragged down in front of everyone. */
const DRAGGED = 0.12
/** One wolf fewer lets everyone breathe. */
const RELIEF = 0.1
/** What is left of yesterday's stress in the morning. */
const OVERNIGHT = 0.85
/** Words that push someone this far make them snap, which shows as 100 percent. */
const BREAKING_POINT = 0.9
/** Where someone who snapped wakes up the next day. */
const SPENT = 0.5
/** Watching someone else fall apart. */
const RATTLED = 0.05

/** Losing a friend, to the night or to a vote. */
const LOST_FRIEND = 0.16
/** How much harder an attack lands when it comes from a friend. */
const FROM_FRIEND = 1.7
const REFUSED = 0.2

/** Each empty seat weighs more than the one before. */
const emptySeat = (living: number) => 0.4 / Math.max(2, living)

/**
 * How stressed a character is, from 0 to 1. It is worked out from what everyone saw and from
 * temperament alone, never from the role, so a tense voice cannot give the role away.
 *
 * Only words can take it to 1. It then stays there until night, whatever anyone says.
 */
export function stressOf(game: PublicGame, id: PlayerId, { boldness, paranoia, temper }: Personality): number {
  const nerves = (0.6 + paranoia * 0.6 + (1 - boldness) * 0.4) * temper
  let stress = 0
  /** The part that comes from who is gone. Talk of something else does nothing for that. */
  let dread = 0
  let snapped = false
  let living = game.players.length
  const seers = new Set<PlayerId>()
  const pair = game.friends.find((p) => p.includes(id))
  const friend = pair && (pair[0] === id ? pair[1] : pair[0])
  // The closer to breaking point, the less each new blow adds.
  const add = (to: number, amount: number) => Math.min(BREAKING_POINT, to + (1 - to) * Math.min(1, amount * nerves))
  const strain = (amount: number) => {
    if (!snapped) stress = add(stress, amount)
  }
  const lose = (amount: number) => {
    dread = add(dread, amount)
    strain(amount)
  }

  for (const event of game.events) {
    if (event.type === 'dawn') {
      stress = snapped ? SPENT : stress * OVERNIGHT
      dread *= OVERNIGHT
      snapped = false
      if (event.died !== null) {
        living--
        lose(emptySeat(living))
        if (seers.has(event.died)) lose(SEER_LOST)
        if (event.died === friend) lose(LOST_FRIEND)
      }
    }
    if (event.type === 'vote' && event.eliminated !== null) {
      living--
      lose(emptySeat(living))
      if (event.eliminated === friend) lose(LOST_FRIEND)
      if (event.wolf && !snapped) stress = Math.max(0, stress - RELIEF)
    }
    if (event.type === 'drag') {
      living--
      lose(emptySeat(living) + DRAGGED)
      if (event.victim === friend) lose(LOST_FRIEND)
    }
    if (event.type !== 'speech') continue
    const { speaker, intent } = event
    if (intent.type === 'claim_result') seers.add(speaker)
    if (speaker === id || snapped || intent.type === 'react') continue
    const refused = intent.type === 'refuse' && intent.target === id
    const attacked = strikes(intent, id) || refused
    if (attacked || intent.type === 'snap') {
      if (intent.type === 'snap') strain(RATTLED)
      if (attacked) strain(refused ? REFUSED : (ATTACK[attackedBy(intent) === id ? intent.type : 'contest'] ?? 0) * (speaker === friend ? FROM_FRIEND : 1))
      if (stress >= BREAKING_POINT) {
        stress = 1
        snapped = true
      }
      continue
    }
    if ((intent.type === 'defend' || intent.type === 'accept') && intent.target === id) stress = Math.max(0, stress - COMFORT)
    else if (stress > dread) stress -= (stress - dread) * EASE
  }
  return stress
}
