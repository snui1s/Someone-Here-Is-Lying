import type { PlayerId, SpeechIntent } from '../engine/types.ts'

interface Line {
  readonly speaker: PlayerId
  readonly intent: SpeechIntent
}

/** Everyone a line takes a stand on, or is spoken to. */
export function spokenOf(intent: SpeechIntent): PlayerId[] {
  const named = [
    'target' in intent ? intent.target : null,
    ...(intent.type === 'side' ? [intent.with, intent.against] : []),
    ...(intent.type === 'deny' ? [intent.accuser, ...(intent.also ?? [])] : []),
    intent.type === 'claim_result' ? (intent.rival ?? null) : null,
    intent.type === 'debunk' ? intent.whom : null,
    'reason' in intent && 'seer' in intent.reason ? intent.reason.seer : null,
  ]
  return named.filter((id) => id !== null)
}

/** The above, and everyone who is only mentioned or answered along the way. */
export function peopleIn(intent: SpeechIntent): PlayerId[] {
  const reason = 'reason' in intent ? intent.reason : null
  const aside = [
    intent.type === 'credit' ? intent.wolf : null,
    intent.type === 'claim_guard' ? (intent.exposes ?? null) : null,
    intent.type === 'set_right' ? intent.real : null,
    intent.type === 'set_right' ? intent.said : null,
    intent.type === 'accuse' || intent.type === 'defend' ? (intent.answers ?? null) : null,
    reason && 'with' in reason ? reason.with : null,
    reason && 'by' in reason ? reason.by : null,
    reason?.kind === 'dragged_in' ? reason.whom : null,
    reason?.kind === 'meant_you' || reason?.kind === 'misquote' || reason?.kind === 'sounding' || reason?.kind === 'went_along' || reason?.kind === 'made_up' ? reason.about : null,
    reason?.kind === 'made_up' || reason?.kind === 'how_saved' ? reason.whom : null,
    reason?.kind === 'choose' ? reason.one : null,
    reason?.kind === 'choose' ? reason.other : null,
    reason?.kind === 'chose' ? reason.over : null,
  ]
  return [...new Set([...spokenOf(intent), ...aside.filter((id) => id !== null)])]
}

/** Whoever a line puts a question to. Everyone else waits for the answer. */
export const putTo = (intent: SpeechIntent): PlayerId | null => (intent.type === 'question' || intent.type === 'press' || intent.type === 'plead' ? intent.target : null)

/** Something nobody at the table could let pass without a word: a role laid bare, a slip, an outburst, a name held back, a trap. */
export const isNews = (intent: SpeechIntent): boolean =>
  intent.type === 'claim_role' || intent.type === 'claim_result' || intent.type === 'claim_guard' || intent.type === 'set_right' || intent.type === 'snap' || intent.type === 'threaten' || intent.type === 'withhold' || intent.type === 'spring' || intent.type === 'unmask' || (intent.type === 'deny' && intent.slip !== undefined)

/** How a line follows the one before it: speaks to whoever said that, stays with the people in it, or leaves it for something else. */
export type Link = 'reply' | 'same' | 'jump'
export function linkOf(before: Line, { speaker, intent }: Line): Link {
  const [then, now] = [peopleIn(before.intent), peopleIn(intent)]
  if (now.includes(before.speaker)) return 'reply'
  return then.includes(speaker) || now.some((id) => then.includes(id)) ? 'same' : 'jump'
}
