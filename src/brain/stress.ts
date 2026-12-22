import type { PlayerId, PublicGame, SpeechIntent } from '../engine/types.ts'
import { attackedBy } from './facts.ts'
import type { Personality } from './personality.ts'

/** How hard each kind of attack lands. */
const ATTACK: Partial<Record<SpeechIntent['type'], number>> = {
  question: 0.05, side: 0.1, dispute: 0.1, vote: 0.13, accuse: 0.16, press: 0.16, claim_result: 0.3, threaten: 0.35,
}
const COMFORT = 0.08
const SEER_LOST = 0.2
/** Someone dragged down in front of everyone. */
const DRAGGED = 0.12
/** One wolf fewer lets everyone breathe. */
const RELIEF = 0.1
/** What is left of yesterday's stress in the morning. */
const OVERNIGHT = 0.85

/** Each empty seat weighs more than the one before. */
const emptySeat = (living: number) => 0.4 / Math.max(2, living)

/**
 * How stressed a character is, from 0 to 1. It is worked out from what everyone saw and from
 * temperament alone, never from the role, so a tense voice cannot give the role away.
 */
export function stressOf(game: PublicGame, id: PlayerId, { boldness, paranoia }: Personality): number {
  const nerves = 0.6 + paranoia * 0.6 + (1 - boldness) * 0.4
  let stress = 0
  let living = game.players.length
  const seers = new Set<PlayerId>()
  // The closer to breaking point, the less each new blow adds.
  const strain = (amount: number) => {
    stress += (1 - stress) * Math.min(1, amount * nerves)
  }

  for (const event of game.events) {
    if (event.type === 'dawn') {
      stress *= OVERNIGHT
      if (event.died !== null) {
        living--
        strain(emptySeat(living))
        if (seers.has(event.died)) strain(SEER_LOST)
      }
    }
    if (event.type === 'vote' && event.eliminated !== null) {
      living--
      strain(emptySeat(living))
      if (event.wolf) stress = Math.max(0, stress - RELIEF)
    }
    if (event.type === 'drag') {
      living--
      strain(emptySeat(living) + DRAGGED)
    }
    if (event.type !== 'speech') continue
    const { speaker, intent } = event
    if (intent.type === 'claim_result') seers.add(speaker)
    if (speaker === id) continue
    if (attackedBy(intent) === id) strain(ATTACK[intent.type] ?? 0)
    if ((intent.type === 'defend' || intent.type === 'accept') && intent.target === id) stress = Math.max(0, stress - COMFORT)
  }
  return stress
}
