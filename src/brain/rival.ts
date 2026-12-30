import type { PlayerId, PlayerView, SpeechIntent } from '../engine/types.ts'
import { clearedByProven, isMild, settles, strikes, type Facts, type Said } from './facts.ts'
import { lureOn } from './lures.ts'
import { SHARP, type Personality } from './personality.ts'

/** Something two people did to each other that neither forgets overnight. Everyone heard it. */
export interface Clash {
  readonly day: number
  /** Whoever got the better of the other, or struck first. */
  readonly by: PlayerId
  readonly on: PlayerId
  /** Sprang a trap on them, saw through theirs, went back and forth with them, or each voted for the other. */
  readonly how: 'caught' | 'seen_through' | 'quarrelled' | 'voted'
}

/** Being caught in front of everyone stings most, and being seen through next. A vote is over in one word. */
export const STING: Readonly<Record<Clash['how'], number>> = { caught: 3, seen_through: 2, quarrelled: 1.5, voted: 1 }

/** This many lines between two people, blows from both sides among them, are a quarrel that the whole table remembers. */
const BACK_AND_FORTH = 4

/** Asked for the name that was held back, or spoke up for the one that was thrown out, on their own account. */
const seesThrough = (intent: SpeechIntent, setter: PlayerId, about: PlayerId | null): boolean =>
  about === null
    ? intent.type === 'question' && intent.target === setter && intent.reason.kind === 'withheld'
    : intent.type === 'defend' && intent.target === about && intent.reason.kind !== 'friend'

/** What these two did to each other before that day, oldest first. One stray remark is no clash: it takes an answer, or a trap. */
export function clashesBetween(said: readonly Said[], a: PlayerId, b: PlayerId, before: number): Clash[] {
  return Array.from({ length: Math.max(0, before - 1) }, (_, i) => i + 1).flatMap((day) => clashesOn(said, a, b, day))
}

function clashesOn(said: readonly Said[], a: PlayerId, b: PlayerId, day: number): Clash[] {
  const today = said.filter((s) => s.day === day)
  const [ours, lure] = [today.filter((s) => s.speaker === a || s.speaker === b), lureOn({ said: today }, day)]
  const found: Clash[] = []
  for (const [by, on] of [[a, b], [b, a]] as const) {
    if (ours.some(({ speaker, intent }) => speaker === by && (intent.type === 'spring' || intent.type === 'unmask') && intent.target === on)) found.push({ day, by, on, how: 'caught' })
    if (lure?.by === on && lure.about !== by && today.slice(lure.at).some(({ speaker, intent }) => speaker === by && seesThrough(intent, on, lure.about))) found.push({ day, by, on, how: 'seen_through' })
  }
  const other = (id: PlayerId) => (id === a ? b : a)
  const blows = ours.filter(({ speaker, intent }) => intent.type !== 'vote' && !isMild(intent) && strikes(intent, other(speaker)))
  const answers = ours.filter(({ speaker, intent }) => intent.type === 'deny' && settles(intent, other(speaker)))
  if (new Set(blows.map((s) => s.speaker)).size > 1 && blows.length + answers.length >= BACK_AND_FORTH) found.push({ day, by: blows[0]!.speaker, on: other(blows[0]!.speaker), how: 'quarrelled' })
  const votes = new Map(ours.flatMap(({ speaker, intent }) => (intent.type === 'vote' ? [[speaker, intent.target] as const] : [])))
  if (votes.get(a) === b && votes.get(b) === a) found.push({ day, by: [...votes.keys()][0]!, on: other([...votes.keys()][0]!), how: 'voted' })
  return found
}

/** The one a sharp character measures themself against, and the worst of what lies between them. */
export interface Rivalry {
  readonly id: PlayerId
  readonly clash: Clash
}

/**
 * Whom this one has a score to settle with. It is read from what happened before today, so it holds
 * all day, whatever anyone says meanwhile. It is a grudge and no evidence, so nobody looks more like
 * a wolf for it.
 */
export function rivalOf(view: PlayerView, facts: Facts, { wit }: Personality): Rivalry | null {
  if (view.mode === 'easy' || wit < SHARP) return null
  const { self, day } = view
  // It takes one of them to turn on the other, and then neither has a friend there.
  const isPal = (id: PlayerId) => id === facts.friendOf.get(self) && !facts.forsaken.has(self) && !facts.forsaken.has(id)
  const isClean = (id: PlayerId) =>
    id === facts.provenSeer || clearedByProven(facts, id) !== null || view.bodyguard?.save?.target === id || (view.seerResults?.some((r) => r.target === id && !r.isWolf) ?? false)
  let best: (Rivalry & { readonly heat: number }) | null = null
  for (const id of facts.alive) {
    if (id === self || view.pack?.includes(id) || isPal(id) || isClean(id)) continue
    const clashes = clashesBetween(facts.said, self, id, day)
    const heat = clashes.reduce((sum, { how }) => sum + STING[how], 0)
    if (heat <= (best?.heat ?? 0)) continue
    best = { id, heat, clash: clashes.reduce((worst, clash) => (STING[clash.how] >= STING[worst.how] ? clash : worst)) }
  }
  return best && { id: best.id, clash: best.clash }
}

/** What lies between them, as it comes back to this one. The first half of a thought. */
export function memoryOf({ id, clash }: Rivalry, { self, day, players }: PlayerView): string {
  const [name, when, mine] = [players[id]!.name, clash.day === day - 1 ? 'เมื่อวาน' : 'วันก่อน', clash.by === self]
  switch (clash.how) {
    case 'caught':
      return mine ? `${when}เราจับ ${name} ตกหลุมได้` : `${when} ${name} เล่นเราตกหลุมต่อหน้าทุกคน`
    case 'seen_through':
      return mine ? `${when} ${name} ลองหยั่งเชิง แต่เรารู้ทัน` : `${when} ${name} รู้ทันเรา`
    case 'quarrelled':
      return `${when}เถียงกับ ${name} ยังไม่จบ`
    case 'voted':
      return `${when} ${name} กับเราโหวตใส่กันเอง`
  }
}
