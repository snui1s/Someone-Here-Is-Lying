import { answersTo, pendingQuestion, pleaTo, readFacts, unanswered, type Facts } from '../brain/facts.ts'
import type { Personality } from '../brain/personality.ts'
import { isUnheeded, topicsOf, URGENT, weighedIn, type Topic } from '../brain/topic.ts'
import type { Rng } from '../engine/rng.ts'
import type { PlayerId, PublicGame } from '../engine/types.ts'

/** How many lines an open argument runs, given how many are still in the game and how much of its time is gone already. */
export const argumentLength = (living: number, spent = 0): number => Math.max(2, living - 2 - spent)

const MAX_TURNS = 3
/** Someone just named as a wolf speaks before anyone else can change the subject. */
const NAMED = 60
const ROBBED = 25
/** A friend has just begged them to say something. */
const BEGGED = 20
/** Something big was just said, and nobody but the two people in it has answered yet. */
const UNHEEDED = 7
/** How often the floor goes straight to whoever was just asked. The rest of the time anyone may cut in, that person included. */
const ASKED = 0.85

/** How much each candidate wants to speak now, from what everyone heard. */
function urgeOf(facts: Facts, id: PlayerId, day: number, topics: readonly Topic[], unheeded: readonly Topic[]): number {
  const waiting = unanswered(facts, id, day)
  if (waiting.some((s) => s.intent.type === 'claim_result' && s.intent.target === id)) return NAMED
  // Nobody listens quietly while someone else takes their role.
  if (topics.some((t) => t.kind === 'same_role' && (t.subject === id || t.by === id) && !weighedIn(facts, id, t))) return ROBBED
  if (pleaTo(facts, id, day) !== null) return BEGGED
  if (waiting.length > 0) return 5 + waiting.length * 2
  if (unheeded.some((t) => t.subject !== id && t.by !== id)) return UNHEEDED
  if (answersTo(facts, id, day).length > 0) return 2.5
  const [topic] = topics
  return topic && topic.heat >= URGENT && !weighedIn(facts, id, topic) ? 1.5 : 0.5
}

/** Whoever has to answer the question that was just put to them, if the last line asked one. */
export const justAsked = (game: PublicGame, day: number): PlayerId | null => pendingQuestion(readFacts(game), day)?.to ?? null

/**
 * Who speaks next out of `candidates`. Whoever was just asked nearly always does. After that come
 * people under attack, then people who were just answered, so quarrels run back and forth. Uses
 * only what everyone heard and how talkative each one is.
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
  const asked = justAsked(game, day)
  if (asked !== null && candidates.includes(asked) && (named.length === 0 || named.includes(asked)) && rng() < ASKED) return asked
  const unheeded = named.length > 0 ? [] : topics.filter((t) => isBig(t) && isUnheeded(facts, t))
  const weights = candidates.map((id) => urgeOf(facts, id, day, topics, unheeded) * (0.6 + personalities[id]!.talkative * 0.8))
  let roll = rng() * weights.reduce((a, b) => a + b, 0)
  return candidates.find((_, i) => (roll -= weights[i]!) < 0) ?? candidates.at(-1)!
}

/** Someone was named a wolf, or two people want the same role. */
const isBig = ({ kind, heat }: Topic) => (kind === 'wolf_claim' || kind === 'same_role') && heat >= URGENT

/** Whether something big came up after the first `from` lines of the game and the table has not taken it up. */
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
