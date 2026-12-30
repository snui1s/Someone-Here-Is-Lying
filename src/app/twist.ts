import { heldRoles, UNIQUE_ROLES } from '../brain/facts.ts'
import type { PlayerId, PublicEvent, Reason, SpeechIntent } from '../engine/types.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>

/** Why a line makes everyone look up: a claim worth staking the day on, a slip, a trap closing, something about someone nobody had noticed, several things joined into one story, or a vote that turns the count. */
export type Twist = 'story' | 'claim' | 'clash' | 'slip' | 'trap' | 'spot' | 'swing'

/** What takes someone who was paying attention. The rest is gossip, feelings, or what a seer said. */
const NOTICED: readonly Reason['kind'][] = [
  'switched', 'mismatch', 'false_claim', 'double_act', 'cleared_by_wolf', 'took_their_word', 'unchecked', 'voted_with_wolf', 'defended_wolf', 'dragged_in', 'read_bait', 'went_along', 'made_up', 'spared_wolf', 'hounded', 'quick_to_blame', 'odd_save',
]

const chargeIn = (intent: SpeechIntent): { readonly target: PlayerId; readonly kind: Reason['kind'] } | null =>
  (intent.type === 'accuse' || intent.type === 'question' || intent.type === 'press' || intent.type === 'vote') && intent.reason.kind !== 'gut' ? { target: intent.target, kind: intent.reason.kind }
  : intent.type === 'claim_result' && intent.isWolf ? { target: intent.target, kind: 'seer_said' }
  : null

/** Whoever has the most votes against them, several when they are level. */
function leaders(votes: ReadonlyMap<PlayerId, PlayerId>): string {
  const tally = new Map<PlayerId, number>()
  for (const target of votes.values()) tally.set(target, (tally.get(target) ?? 0) + 1)
  const most = Math.max(0, ...tally.values())
  return [...tally].flatMap(([id, n]) => (n === most ? [id] : [])).sort((a, b) => a - b).join()
}

/**
 * The twist on each event, or null. Worked out from public events alone, and only from those up to the event itself,
 * so a lie is marked just like the truth, and nothing here tells one from the other.
 */
export function twistsOf(events: readonly PublicEvent[]): (Twist | null)[] {
  const known = new Set<string>()
  const isNew = (key: string) => !known.has(key) && known.add(key) !== undefined
  const said: Speech[] = []
  const gone = new Set<PlayerId | null>()
  let votes = new Map<PlayerId, PlayerId>()
  let today: number | null = null

  return events.map((event) => {
    if (event.day !== today) {
      today = event.day
      votes = new Map()
    }
    if (event.type === 'dawn') gone.add(event.died)
    if (event.type === 'vote') gone.add(event.eliminated)
    if (event.type === 'drag') gone.add(event.victim)
    if (event.type !== 'speech') return null
    const { speaker, intent } = event
    const held = heldRoles(said)
    said.push(event)
    // People only introduce themselves before the first night.
    if (event.day === 0) return null

    if (intent.type === 'vote') {
      const before = leaders(votes)
      votes.set(speaker, intent.target)
      if (intent.from !== null && leaders(votes) !== before) return 'swing'
    }
    if (intent.type === 'spring' || intent.type === 'unmask') return 'trap'
    if (intent.type === 'deny' && intent.slip) return isNew(`slip:${speaker}`) ? 'slip' : null
    const claimed = heldRoles(said).get(speaker)?.role
    if (claimed !== undefined && UNIQUE_ROLES.includes(claimed) && claimed !== held.get(speaker)?.role && isNew(`role:${speaker}:${claimed}`)) {
      return [...held].some(([id, claim]) => id !== speaker && !gone.has(id) && claim.role === claimed) ? 'clash' : 'claim'
    }
    if (intent.type === 'accuse' && intent.links) return 'story'
    const charge = chargeIn(intent)
    if (charge === null || !NOTICED.includes(charge.kind)) return null
    return isNew(`${charge.kind}:${charge.target}`) ? 'spot' : null
  })
}
