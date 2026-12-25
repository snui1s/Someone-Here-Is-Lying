import type { PlayerId, PublicEvent, SpeechIntent } from '../engine/types.ts'

/** Whom a line casts suspicion on, and how far the table's suspicion of them had grown by then. */
export interface Doubt {
  readonly target: PlayerId
  readonly level: 1 | 2 | 3
}

/** Whom a line casts suspicion on, the one hit hardest first. An open question is no sign of anything yet. */
function doubtedIn(intent: SpeechIntent): readonly PlayerId[] {
  switch (intent.type) {
    case 'accuse':
    case 'press':
    case 'dispute':
    case 'contest':
    case 'snap':
    case 'threaten':
    case 'spring':
    case 'unmask':
    case 'float':
    case 'bequeath':
      return [intent.target]
    case 'question':
      return intent.reason.kind === 'gut' || intent.reason.kind === 'friend' ? [] : [intent.target]
    case 'side':
      return [intent.against]
    case 'claim_result':
      return [...(intent.isWolf ? [intent.target] : []), ...(intent.rival === undefined ? [] : [intent.rival])]
    default:
      return []
  }
}

/** So many people after someone is a mob, and rare enough to stand out. */
const MOB = 4

/**
 * The mark on each event, or null. Worked out from public events alone, and only from those up to the event itself.
 * The level grows with how many people have cast doubt on the target that day. Being called a wolf by an
 * inspection raises it to the second at least for the rest of the day, however few people that is.
 */
export function doubtsOf(events: readonly PublicEvent[]): (Doubt | null)[] {
  const doubters = new Map<PlayerId, Set<PlayerId>>()
  const inspected = new Set<PlayerId>()
  let today: number | null = null
  return events.map((event) => {
    if (event.day !== today) {
      today = event.day
      doubters.clear()
      inspected.clear()
    }
    if (event.type !== 'speech') return null
    const { speaker, intent } = event
    const doubted = doubtedIn(intent).filter((id) => id !== speaker)
    for (const id of doubted) doubters.set(id, (doubters.get(id) ?? new Set()).add(speaker))
    const target = doubted[0]
    if (target === undefined) return null
    if (intent.type === 'claim_result' && intent.isWolf && intent.target === target) inspected.add(target)
    const people = doubters.get(target)!.size
    return { target, level: people >= MOB ? 3 : people > 1 || inspected.has(target) ? 2 : 1 }
  })
}
