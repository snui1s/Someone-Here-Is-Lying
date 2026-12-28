import { answersTo, freshLoss, peopleAtHand, pendingQuestion, pleaTo, readFacts, unanswered, type Facts } from '../brain/facts.ts'
import { lureOn, openBites, sprungOn } from '../brain/lures.ts'
import type { Personality } from '../brain/personality.ts'
import { jiltedBy } from '../brain/record.ts'
import { isUnheeded, topicsOf, URGENT, weighedIn, type Topic } from '../brain/topic.ts'
import type { Rng } from '../engine/rng.ts'
import type { PlayerId, PublicGame } from '../engine/types.ts'

/** How many lines an open argument runs, given how many are still in the game and how much of its time is gone already. A lively table has time to spare. */
export const argumentLength = (living: number, spent = 0): number => Math.max(2, living - 2 - spent)

const MAX_TURNS = 3
/** Nobody follows up on their own line, not even when a new round begins. */
const AGAIN = 0.02
/** Someone just named as a wolf speaks before anyone else can change the subject. */
const NAMED = 60
const ROBBED = 25
/** A friend has just begged them to say something. */
const BEGGED = 20
/** Their own friend has just turned on them. */
const JILTED = 40
/** Someone has just walked into what they said on purpose. */
const POUNCES = 11
/** Something big was just said, and nobody but the two people in it has answered yet. */
const UNHEEDED = 7
/** Lost a friend since everyone last met, and nothing bigger is waiting this morning. */
const BEREAVED = 6
/** Something was said against them: just now, earlier though the talk is back at it, or earlier and the talk has moved on. */
const OWING = { justNow: 14, atHand: 8, elsewhere: 3 }
/** Someone answered them: just now, or a while ago. */
const ANSWERED = { justNow: 5, earlier: 2.5 }
/** How often the floor goes straight to whoever was just asked. The rest of the time anyone may cut in, that person included. */
const ASKED = 0.85
/** How much likelier the last line makes those it was about to speak, and those who have had no say on its subject. */
const DRAWN_IN = 1.8

/** Once two people have gone at each other for this many lines, the others have heard enough. */
const DUEL = 5
const HUSHED = 0.01
/** The two who have had the floor to themselves for too long, if any. */
function duellists(facts: Facts, day: number): readonly PlayerId[] {
  const latest = facts.said.slice(-DUEL)
  const pair = [...new Set(latest.map((s) => s.speaker))]
  return latest.length === DUEL && latest.every((s) => s.day === day) && pair.length <= 2 ? pair : []
}

/** How much each candidate wants to speak now, from what everyone heard. */
function urgeOf(facts: Facts, id: PlayerId, day: number, topics: readonly Topic[], unheeded: readonly Topic[]): number {
  const waiting = unanswered(facts, id, day)
  const last = facts.said.findLast((s) => s.day === day)
  if (last?.speaker === id) return AGAIN
  if (waiting.some((s) => s.intent.type === 'claim_result' && s.intent.target === id)) return NAMED
  // Nobody listens quietly while someone else takes their role.
  if (topics.some((t) => t.kind === 'same_role' && (t.subject === id || t.by === id) && !weighedIn(facts, id, t))) return ROBBED
  if (pleaTo(facts, id, day) !== null) return BEGGED
  if (jiltedBy(facts, id) !== null) return JILTED
  if (lureOn(facts, day)?.by === id && sprungOn(facts, day) === null && openBites(facts, day).length > 0) return POUNCES
  const near = peopleAtHand(facts, day)
  if (waiting.length > 0) {
    const isAtHand = [id, ...waiting.map((s) => s.speaker)].some((other) => near.includes(other))
    return OWING[waiting.some((s) => s === last) ? 'justNow' : isAtHand ? 'atHand' : 'elsewhere'] + waiting.length
  }
  if (unheeded.some((t) => t.subject !== id && t.by !== id)) return UNHEEDED
  const answers = answersTo(facts, id, day)
  if (answers.length > 0) return ANSWERED[answers.some((s) => s === last) ? 'justNow' : 'earlier']
  const urgent = topics.find((t) => t.heat >= URGENT)
  if (last === undefined && !urgent && freshLoss(facts, id, day)) return BEREAVED
  const subject = topics.find((t) => near.includes(t.subject))
  const isDrawnIn = near.includes(id) || (subject !== undefined && !weighedIn(facts, id, subject))
  return (urgent && !weighedIn(facts, id, urgent) ? 1.5 : 0.5) * (isDrawnIn ? DRAWN_IN : 1)
}

/** Whoever has to answer the question that was just put to them, if the last line asked one. */
export const justAsked = (game: PublicGame, day: number): PlayerId | null => pendingQuestion(readFacts(game), day)?.to ?? null

/**
 * Who speaks next out of `candidates`. Whoever was just asked nearly always does. After that come
 * people under attack, then people who were just answered, so quarrels run back and forth until
 * somebody else has had enough of it. Uses only what everyone heard and how talkative each one is.
 */
export function nextSpeaker(
  game: PublicGame,
  day: number,
  personalities: readonly Personality[],
  candidates: readonly PlayerId[],
  rng: Rng,
): PlayerId {
  const facts = readFacts(game)
  const topics = topicsOf(facts, day)
  // Whoever was just named a wolf goes first. After that the floor belongs to those who have not spoken on it.
  const named = candidates.filter((id) => unanswered(facts, id, day).some((s) => s.intent.type === 'claim_result' && s.intent.target === id))
  const unheeded = named.length > 0 ? [] : topics.filter((t) => isBig(t) && isUnheeded(facts, t))
  // Two people who have both made their claim to one role now wait to hear what the others make of it.
  const heard = unheeded.flatMap((t) => (t.kind === 'same_role' && [t.subject, t.by].every((id) => weighedIn(facts, id, t)) ? [t.subject, t.by] : []))
  const hushed = [...duellists(facts, day), ...heard]
  const asked = justAsked(game, day)
  if (asked !== null && candidates.includes(asked) && (named.length === 0 || named.includes(asked)) && !hushed.includes(asked) && rng() < ASKED) return asked
  const weights = candidates.map((id) => urgeOf(facts, id, day, topics, unheeded) * (0.6 + personalities[id]!.talkative * 0.8) * (hushed.includes(id) ? HUSHED : 1))
  let roll = rng() * weights.reduce((a, b) => a + b, 0)
  return candidates.find((_, i) => (roll -= weights[i]!) < 0) ?? candidates.at(-1)!
}

/** Someone was named a wolf, two people want the same role, or someone owned up to a lie or threatened the table. */
const isBig = ({ kind, heat }: Topic) => (kind === 'wolf_claim' || kind === 'same_role' || kind === 'retraction' || kind === 'threat') && heat >= URGENT

/** Whether something big came up after `from` lines that count and the table has not taken it up. */
export function isLeftHanging(game: PublicGame, day: number, from: number): boolean {
  const facts = readFacts(game)
  return topicsOf(facts, day).some((t) => isBig(t) && t.since >= from && isUnheeded(facts, t))
}

/** Whoever may speak in an open argument: never twice in a row, and not too often, unless they were just asked something. */
export function freeToArgue(game: PublicGame, day: number, spoken: readonly PlayerId[]): PlayerId[] {
  const asked = justAsked(game, day)
  const free = game.players.filter((p) => p.alive && p.id !== spoken.at(-1)).map((p) => p.id)
  const rested = free.filter((id) => id === asked || spoken.filter((s) => s === id).length < MAX_TURNS)
  return rested.length > 0 ? rested : free
}

/** Players who were accused, asked something or begged for help, and have not answered. Votes may be left hanging. */
export function stillOwing(game: PublicGame, day: number): PlayerId[] {
  const facts = readFacts(game)
  return facts.alive.filter((id) => pleaTo(facts, id, day) !== null || unanswered(facts, id, day).some((s) => s.intent.type !== 'vote'))
}
