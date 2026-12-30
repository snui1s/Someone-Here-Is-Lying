import { isMild } from '../brain/facts.ts'
import type { PlayerId, PublicEvent, SpeechIntent } from '../engine/types.ts'

/** How one player has treated another out loud. Worked out from public events alone, never from thoughts or roles. */
export interface Tie {
  readonly from: PlayerId
  readonly to: PlayerId
  readonly doubt: number
  readonly trust: number
}

export interface Feeling {
  readonly kind: 'doubt' | 'trust'
  readonly strength: 1 | 2 | 3
}

/** What is left of a day's words after the night. */
const OVERNIGHT = 0.45
const VOTE = 1.6
/** A single open question is no sign of anything yet. */
const FAINT = 0.4
const [STRONG, FIERCE] = [1.5, 3.2]

type Shift = readonly [to: PlayerId, kind: 'doubt' | 'trust', amount: number]

/** What a line does to the speaker's standing with others. */
function shiftsOf(intent: SpeechIntent): readonly Shift[] {
  switch (intent.type) {
    case 'accuse':
      return [[intent.target, 'doubt', intent.reason.kind === 'gut' ? 0.7 : intent.reason.kind === 'chose' ? 0.4 : 1]]
    case 'question':
      return [[intent.target, 'doubt', isMild(intent) ? 0.15 : 0.5]]
    case 'press':
    case 'dispute':
    case 'float':
    case 'bequeath':
      return [[intent.target, 'doubt', 0.7]]
    case 'contest':
    case 'snap':
    case 'threaten':
    case 'spring':
    case 'unmask':
      return [[intent.target, 'doubt', 1]]
    case 'refuse':
      return [[intent.target, 'doubt', 0.6]]
    case 'side':
      return [[intent.with, 'trust', 0.9], [intent.against, 'doubt', 0.8]]
    case 'claim_result':
      return [[intent.target, intent.isWolf ? 'doubt' : 'trust', intent.isWolf ? 2.4 : 1.4], ...(intent.rival === undefined ? [] : [[intent.rival, 'doubt', 1] as const])]
    case 'claim_guard':
      return [[intent.target, 'trust', 1]]
    case 'set_right':
      return [[intent.real, 'trust', 1], [intent.said, 'trust', -1]]
    case 'defend':
      return [[intent.target, 'trust', 1.2]]
    case 'credit':
      return [[intent.target, 'trust', 1.4]]
    case 'accept':
      return [[intent.target, 'trust', 0.7]]
    case 'plead':
      return [[intent.target, 'trust', 0.5]]
    case 'vote':
      return [[intent.target, 'doubt', VOTE], ...(intent.from === null ? [] : [[intent.from, 'doubt', -VOTE] as const])]
    default:
      return []
  }
}

export function tiesOf(events: readonly PublicEvent[]): Tie[] {
  const ties = new Map<string, { from: PlayerId; to: PlayerId; doubt: number; trust: number }>()
  for (const event of events) {
    if (event.type === 'dawn') {
      for (const tie of ties.values()) {
        tie.doubt *= OVERNIGHT
        tie.trust *= OVERNIGHT
      }
    }
    if (event.type !== 'speech') continue
    for (const [to, kind, amount] of shiftsOf(event.intent)) {
      if (to === event.speaker) continue
      const key = `${event.speaker}:${to}`
      const tie = ties.get(key) ?? { from: event.speaker, to, doubt: 0, trust: 0 }
      tie[kind] += amount
      ties.set(key, tie)
    }
  }
  return [...ties.values()]
}

/** What prevails between two players. Null when it is too little to show. */
export function feelingOf({ doubt, trust }: Tie): Feeling | null {
  const lean = doubt - trust
  const size = Math.abs(lean)
  if (size < FAINT) return null
  return { kind: lean > 0 ? 'doubt' : 'trust', strength: size >= FIERCE ? 3 : size >= STRONG ? 2 : 1 }
}

const sizeOf = ({ doubt, trust }: Tie) => Math.abs(doubt - trust)

/** Ties worth showing among these players, the strongest first. */
export const visibleTies = (ties: readonly Tie[], living: readonly PlayerId[]): Tie[] =>
  ties.filter((tie) => feelingOf(tie) !== null && living.includes(tie.from) && living.includes(tie.to)).sort((a, b) => sizeOf(b) - sizeOf(a))

/** Everyone at once would be a tangle, so each player shows only whom they doubt and whom they trust the most. */
export function strongest(ties: readonly Tie[], living: readonly PlayerId[]): Tie[] {
  const taken = new Set<string>()
  return visibleTies(ties, living).filter((tie) => {
    const key = `${tie.from}:${feelingOf(tie)!.kind}`
    return !taken.has(key) && taken.add(key)
  })
}
