import { createRng } from '../engine/rng.ts'
import { isWolf } from '../engine/game.ts'
import type { PlayerId, PlayerView, Reason } from '../engine/types.ts'
import { hunterOf, posedAfterBacking, uncheckedBy, cameAfter, contendersFor, explained, holdersOf, isShameless, speaksFor, mayBeSeer, mayHold, mismatches, namedSave, stanceAgainstSeer, trustedSeer, UNIQUE_ROLES, votesWithWolf, type Facts } from './facts.ts'
import { doubleActs } from './cops.ts'
import { habitsOf } from './habits.ts'
import { bitesOn } from './lures.ts'
import { SHARP, type Personality } from './personality.ts'
import { choicesIn, misquotesIn } from './tricks.ts'
import { cameTrue, isTooHandy, pushOn, wordSince } from './plans.ts'

export type Suspicion = Record<PlayerId, number>

/** A wolf looks a little kinder on its own, without giving the game away. */
const KIN = 1.2
/** A friend gets the benefit of the doubt, less of it once they have turned on this viewer. */
const BOND = { whole: 1.1, broken: 0.3 }
/** Being turned on by a friend stings beyond what was said. */
const BETRAYED = 0.4
/** Not even their friend stands by them. */
const FORSAKEN = 0.25
/** Friends with a wolf. It proves nothing, and still people look twice. */
const BAD_COMPANY = 0.15
/** Helped to vote out this viewer's innocent friend. */
const GRUDGE = 0.3
/** A seer nobody has contradicted. Wolves hardly ever dare. Voters on easy do not think that far. */
const LONE_SEER = { easy: 0, normal: 1.15, hard: 1.1 }
/** Claims to be the seer and only ever clears people. Wolves pose to accuse. */
const HARMLESS = 0.5
/** Accuses someone as the seer after an earlier claimant has gone and can no longer object. */
const LATE_SEER = 2
/** A bodyguard nobody contradicts, who can name the night they saved someone. */
const PROVEN_GUARD = 2
/** Outlived the other one who claimed to be the bodyguard, who was no wolf. */
const LAST_GUARD = 1.2
/** Someone who says they are the seer was right about me. A liar could have guessed it. */
const RIGHT_ABOUT_ME = 1.2
/** The seer a vote proved right, and what a word from them is worth. */
const PROVEN = 3
const PROVEN_WORD = 2.5
/** Standing against the real seer is what the wolves needed. */
const CROSSED = { voted: 0.7, doubted: 0.35 }
/** Voted like the wolf everyone else was voting out. Wolves do so many times more often than innocent people. */
const WITH_WOLF = 1
/** A wolf pointed a false inspection at them, which wolves do not do to each other. */
const FRAMED = 0.8
/** Goes on as the seer after another was proven right. That is a lie, but wolves know better than to keep at it. */
const IMPOSTOR = 0.8
/** Admitted to a false role. */
const OWNED_UP = 0.7
/** Said one thing and voted another. It looks bad, though innocent people do it just as often. Easy tables fall for it more. */
const MISMATCH = { easy: 0.8, normal: 0.5, hard: 0.5 }
/** Was accused by someone the wolves then killed. They may well have done it to frame them. */
const CONVENIENT = { easy: 1.2, normal: 0.9, hard: 0.9 }
/** The victim's last vote was for them. The sharp know that this, too, can be meant to be seen. */
const LAST_VOTE = { plain: 0.6, sharp: 0.5 }
/** A wolf had been after them. The pack seldom bites its own. */
const HUNTED = 0.6
/** What it does to hear several things about one player put together, for each of them. It is no news to those who had seen it all themselves. */
const STORY = 0.25
/** Whoever told such a story, once a vote has shown whether it was right. */
const STORYTELLER = { right: 0.6, wrong: 0.3 }
/** Agreed to something they never said, in the eyes of whoever made it up and of those who noticed. */
const WENT_ALONG = { mine: 1.1, theirs: 0.6 }
/** Put it right at once, as whoever has nothing to hide would. */
const PUT_RIGHT = 0.25
/** Made it up. */
const MADE_UP = 0.15
/** Took credit for what I did, and believed them. */
const THIEF = 1.5
const FAN = 0.35
/** Took credit for a save and was let talk, the one who really made it, and whoever was quick to believe the first. */
const OUTPLAYED = { thief: 0.7, guard: 0.7, fan: 0.25 }
/** Had the choice between a wolf and somebody else, and named the other one. */
const SPARED = 0.7
/** Nobody else wants this one's role any more. */
const UNRIVALLED = 0.9
/** Someone who took my own role is lying, though not every liar is a wolf. */
const KNOWN_LIE = 2.2
/** Odd talk is a hint at most, so it never outweighs votes, deaths or inspections. */
const HABIT: Partial<Record<Reason['kind'], number>> = { dodged: 0.15, hounded: 0.12, vouched: 0.12, cosy: 0.15, switched: 0.12, asked_victim: 0.15, shielded: 0.08 }
/*
 * What only a clear head makes something of, in proportion to wit.
 * Claims a power only after someone else has.
 */
const COPIED = 0.8
/** Threw a vote away on someone nobody else voted for. Wolves do it twice as often, so as not to be seen helping. */
const ALONE = 0.6
/** Says they are the bodyguard without a night to show for it. */
const IDLE_GUARD = 0.5
/** Something slipped out under pressure. Wolves do it more often than others, not much more. */
const SLIP = 0.7
/** Fell for something said on purpose. Whoever set the trap thinks a good deal of it. The others have only their word that there was one. */
const FELL = { mine: 1.2, theirs: 0.45 }
/** Fell for it only after somebody had turned it on them, which is easier to forgive. */
const WAS_PUSHED = 0.4
/** Turned somebody else's words on a third player, in proportion to wit. A wolf does so about twice as often as others. */
const PUSHER = 0.5
/** Played good cop and bad cop with somebody, or so it looks. It says little about either of them until one is caught. */
const COUPLE = { suspected: 0.15, caught: 0.7 }
/** Stood up for this viewer. It warms the heart, and those who keep a clear head know that it costs nothing to say. */
const GRATEFUL = 0.3
/** Pointed at someone innocent, or at a wolf, with a trap. */
const TRAPPER = { wrong: 0.35, right: 0.8 }
/** Was named in a word left behind: when it is said, after whoever said it has died, and to the one who said it and was left alone. */
const NAMED_IN_WORD = { said: 0.2, died: 0.6, lived: 0.4 }
/** The first to hold a death against somebody. The killers would want it said, and it takes a clear head to think of that. */
const PUSHED = 0.5
/** What a death counts for against those the victim was after, once somebody sharp has thought of who gains by it. */
const SEEN_THROUGH = 0.5
/** Nobody has cleared them, and hardly anyone else is left. */
const UNCHECKED = { sure: 2.8, last: 0.8, few: 0.4 }
/** A wolf went out of its way to call them innocent. Half the time it was covering for its own. */
const COVERED = 0.9
/** Went by one seer and then said that they were the seer themself. */
const TURNCOAT = 0.8
/** Certainty from private knowledge. Far above anything talk can add up to. */
const KNOWN = 100

/** More than there are players, so that a day, a speaker and a target fit into one number. */
const SEATS = 16
const NOBODY = SEATS - 1

/** How wolf-like each other living or dead player looks to this viewer. */
export function suspicionOf(view: PlayerView, facts: Facts, personality: Personality): Suspicion {
  const me = view.self
  const { wit } = personality
  /** The slow go by first impressions and by what others say. The sharp go by what happened. */
  const [byFeel, byFact] = [2 - wit * 1.9, 0.5 + wit]
  const score: Suspicion = {}
  for (const p of view.players) {
    score[p.id] = createRng(String(personality.quirk), `${me}:${p.id}`)() * (0.8 + personality.paranoia) * byFeel
  }
  const add = (id: PlayerId, n: number) => {
    score[id] = score[id]! + n * byFact
  }
  /** Somebody's word, or an impression, and nothing more. */
  const hear = (id: PlayerId, n: number) => {
    score[id] = score[id]! + n * byFeel
  }

  const isLie = (claim: Facts['claims'][number]) =>
    (claim.isWolf ? facts.notWolf.has(claim.target) : facts.caught.has(claim.target)) ||
    (claim.target === me && claim.isWolf !== isWolf(view.role)) ||
    (view.role === 'seer' && claim.speaker !== me)
  const liars = new Set(facts.claims.filter(isLie).map((c) => c.speaker))
  const trusted = trustedSeer(view, facts)
  const accuses = (id: PlayerId) => facts.standing.some((c) => c.speaker === id && c.isWolf)
  const rivalsOfSeer = (id: PlayerId) => contendersFor(facts, id, 'seer')
  /** Whoever clears a rival is not fighting over the role. */
  const spared = (id: PlayerId, rival: PlayerId) => facts.standing.some((c) => c.speaker === id && c.target === rival && !c.isWolf)
  const isLate = (id: PlayerId) => rivalsOfSeer(id).some((rival) => cameAfter(facts, id, rival) && !spared(id, rival))
  const credibility = (speaker: PlayerId) => {
    if (liars.has(speaker) || !mayBeSeer(facts, speaker)) return 0
    if (speaker === trusted) return PROVEN_WORD
    // Whoever is gone and was no wolf had little reason to lie.
    const honest = facts.notWolf.has(speaker) ? 1.4 : 1
    if (rivalsOfSeer(speaker).every((rival) => spared(speaker, rival))) return 1.1 * honest
    return isLate(speaker) && accuses(speaker) ? 0.25 : 0.55 * honest
  }
  if (trusted !== null && trusted !== me) {
    add(trusted, -PROVEN)
    for (const p of view.players) if (p.id !== trusted && facts.held.get(p.id)?.role === 'seer') add(p.id, view.role === 'seer' ? KNOWN_LIE : IMPOSTOR)
  }
  if (facts.provenSeer !== null && facts.provenSeer === trusted) {
    for (const v of facts.votes) if (v.target === trusted) add(v.voter, CROSSED.voted)
    for (const p of view.players) if (stanceAgainstSeer(facts, p.id, trusted) !== null) add(p.id, CROSSED.doubted)
  }
  for (const c of facts.standing) if (c.isWolf && facts.caught.has(c.speaker) && c.day <= facts.caught.get(c.speaker)!) add(c.target, -FRAMED)
  if (trusted === null) for (const [id, h] of facts.held) {
    if (h.role !== 'seer' || id === me || liars.has(id) || !mayBeSeer(facts, id)) continue
    if (rivalsOfSeer(id).every((rival) => spared(id, rival))) add(id, -LONE_SEER[view.mode])
    else if (view.mode === 'easy') continue
    else if (!accuses(id)) add(id, -HARMLESS)
    else if (isLate(id)) add(id, LATE_SEER)
  }
  if (view.role !== 'bodyguard') for (const [id, h] of facts.held) {
    if (h.role !== 'bodyguard' || id === me || facts.caught.has(id)) continue
    const rivals = contendersFor(facts, id, 'bodyguard')
    const exposed = facts.said.find((s) => s.intent.type === 'claim_guard' && s.intent.exposes === id && rivals.includes(s.speaker))
    if (exposed) {
      // Whoever asked how it was done, and only then said that they had done it, came first in all but words.
      add(id, OUTPLAYED.thief)
      if (exposed.speaker !== me) add(exposed.speaker, -OUTPLAYED.guard)
      if (wit >= SHARP) for (const fan of new Set(facts.said.filter((s) => s.day === exposed.day && s.speaker !== exposed.speaker && speaksFor(s.intent, id)).map((s) => s.speaker))) if (fan !== me) add(fan, OUTPLAYED.fan)
    } else if (rivals.every((rival) => cameAfter(facts, id, rival)) && namedSave(facts, id)) add(id, -PROVEN_GUARD)
    else if (rivals.length > 0 && rivals.every((rival) => facts.notWolf.has(rival) && !cameAfter(facts, id, rival))) add(id, LAST_GUARD)
  }

  // Wolves drop a story that has fallen through. Whoever clings to it wants something else.
  for (const liar of liars) add(liar, isShameless(facts, liar) ? 1 : 4)
  // Claims repeat across rounds, so only the latest word per speaker and target counts.
  const latest = new Map(facts.standing.map((c) => [`${c.speaker}:${c.target}`, c]))
  for (const c of latest.values()) add(c.target, (c.isWolf ? 2 : -1.6) * credibility(c.speaker) * (1 - personality.paranoia * 0.4))

  if (!isWolf(view.role)) for (const c of latest.values()) if (c.target === me && !c.isWolf && mayBeSeer(facts, c.speaker)) add(c.speaker, -RIGHT_ABOUT_ME)

  // Killing whoever named you is a poor way to look innocent.
  for (const { day, victim } of facts.victims) {
    for (const c of latest.values()) if (c.speaker === victim && c.isWolf && c.day === day - 1) add(c.target, 0.8 * credibility(victim))
  }

  const acts = view.mode === 'easy' ? [] : doubleActs(facts)
  if (wit >= SHARP) for (const { attacker, rescuer, over } of acts) for (const [id, other] of [[attacker, rescuer], [rescuer, attacker]] as const) {
    if (id !== me && !facts.notWolf.has(other) && !facts.caught.has(over)) add(id, (facts.caught.has(other) ? COUPLE.caught : COUPLE.suspected) * wit)
  }

  // Saying the same thing again the same day adds nothing.
  const heard = new Map<string, Set<number>>()
  for (const { day, speaker, intent } of facts.said) {
    if (speaker === me) continue
    const about = 'target' in intent ? intent.target : intent.type === 'side' ? intent.against : NOBODY
    const key = (day * SEATS + speaker) * SEATS + about
    const same = heard.get(intent.type) ?? new Set<number>()
    if (same.has(key)) continue
    heard.set(intent.type, same.add(key))
    if (intent.type === 'accuse') {
      hear(intent.target, 0.2)
      if (intent.target === me) add(speaker, 0.3 + personality.paranoia * 0.6)
      if (intent.reason.kind === 'gut') add(speaker, 0.25)
      if (intent.links) {
        if (!facts.caught.has(speaker)) hear(intent.target, STORY * (1 + intent.links.length))
        if (facts.caught.has(intent.target)) add(speaker, -STORYTELLER.right)
        else if (facts.notWolf.has(intent.target)) add(speaker, STORYTELLER.wrong)
      }
    }
    if (intent.type === 'question') hear(intent.target, 0.2)
    // The word of a friend counts for less.
    if (intent.type === 'defend') hear(intent.target, intent.reason.kind === 'friend' ? -0.12 : -0.3)
    // The sharp owe nothing to a rescuer who was in it with the one who attacked them.
    if (intent.type === 'defend' && intent.target === me && view.mode !== 'easy' && !(wit >= SHARP && acts.some((a) => a.day === day && a.over === me && a.rescuer === speaker))) hear(speaker, -GRATEFUL)
    if (intent.type === 'press') hear(intent.target, 0.1)
    if (intent.type === 'side') hear(intent.against, 0.1)
    if (intent.type === 'dispute') hear(intent.target, 0.15)
    if (intent.type === 'accept') hear(intent.target, -0.2)
    if (intent.type === 'deny' && intent.accuser === null) add(speaker, 0.2)
    if (intent.type === 'deny' && intent.slip) add(speaker, SLIP)
  }

  for (const [wolf, day] of facts.caught) {
    for (const v of facts.votes) if (v.day === day && v.target === wolf) add(v.voter, -0.6)
    const friends = facts.said.flatMap((s) =>
      s.day <= day && ((s.intent.type === 'defend' && s.intent.target === wolf) || (s.intent.type === 'side' && s.intent.with === wolf)) ? [s.speaker] : [],
    )
    for (const id of new Set(friends)) add(id, 1.1)
  }
  for (const [id, role] of facts.retracted) {
    if (facts.held.get(id)?.role !== 'villager') continue
    add(id, OWNED_UP)
    const left = [...facts.held].filter(([, h]) => h.role === role).map(([other]) => other)
    if (left.length === 1 && left[0] !== me) add(left[0]!, -UNRIVALLED)
  }
  for (const p of view.players) add(p.id, votesWithWolf(facts, p.id).length * WITH_WOLF)
  // Whoever really holds a power has no need to wait until someone else claims it. It takes a clear head to see that.
  for (const role of ['seer', 'bodyguard'] as const) {
    const [first, ...later] = holdersOf(facts, role).filter((id) => mayHold(facts, id, role))
    if (first !== undefined && view.role !== role) for (const id of later) if (id !== me) add(id, COPIED * wit)
  }
  for (const v of facts.votes) if (v.voter !== me && !facts.votes.some((o) => o.day === v.day && o.target === v.target && o.voter !== v.voter)) add(v.voter, ALONE * wit)
  for (const id of holdersOf(facts, 'bodyguard')) if (id !== me && !namedSave(facts, id)) add(id, IDLE_GUARD * wit)
  // Only one of them can be telling the truth. Whoever really holds the role knows who is lying.
  for (const role of UNIQUE_ROLES) {
    // Whoever cannot have the role any more competes with nobody.
    const claimants = [...facts.held].filter(([id, h]) => h.role === role && !facts.caught.has(id)).map(([id]) => id)
    if (claimants.length < 2 && view.role !== role) continue
    for (const id of claimants) {
      if (id === me) continue
      // Another seer's lie was already counted above.
      if (view.role === role) add(id, liars.has(id) || role === 'seer' ? 0 : role === 'jester' ? 0.8 : KNOWN_LIE)
      else if (claimants.length > 1 && !(role === 'seer' && trusted !== null)) add(id, role === 'jester' ? 0.2 : 0.3)
    }
  }
  for (const { speaker, intent, day } of facts.said) {
    if (intent.type === 'question' && intent.reason.kind === 'meant_you' && speaker !== me && !facts.caught.has(intent.target)) add(speaker, PUSHER * wit)
    if (intent.type !== 'spring' && intent.type !== 'unmask') continue
    const share = intent.type === 'spring' && bitesOn(facts, day).some((b) => b.by === intent.target && b.pushedBy !== null) ? WAS_PUSHED : 1
    if (speaker === me) add(intent.target, FELL.mine * share)
    else if (intent.target === me) add(speaker, 0.3 + personality.paranoia * 0.4)
    else if (!facts.caught.has(speaker)) hear(intent.target, FELL.theirs * share)
    if (speaker !== me && facts.notWolf.has(intent.target)) add(speaker, TRAPPER.wrong)
    if (speaker !== me && facts.caught.has(intent.target)) add(speaker, -TRAPPER.right)
  }
  // Some read an outburst as guilt, others as the despair of someone wronged.
  for (const { speaker, intent } of facts.said) {
    if (speaker === me || intent.type !== 'snap') continue
    add(speaker, intent.blurt === 'wolf' ? 0.2 + personality.paranoia * 0.7 : (personality.paranoia - 0.5) * 0.6)
  }
  // Calling oneself the cub is either the truth or a reckless lie.
  if (!isWolf(view.role)) {
    const few = uncheckedBy(facts, me, 1)
    if (few) for (const id of few.rest) add(id, few.rest.length <= facts.wolves - facts.caught.size ? (few.sure ? UNCHECKED.sure : UNCHECKED.last) : UNCHECKED.few)
  }
  if (facts.wolves > 1) for (const p of view.players) {
    if (facts.claims.some((c) => c.target === p.id && !c.isWolf && facts.caught.has(c.speaker))) add(p.id, COVERED)
    if (facts.held.get(p.id)?.role === 'seer' && p.id !== facts.provenSeer && posedAfterBacking(facts.said, p.id) !== null) add(p.id, TURNCOAT)
  }
  for (const id of facts.threats.keys()) add(id, facts.dragged.size === 0 ? 1.2 : 0.4)

  for (const p of view.players) {
    const was = facts.introduced.get(p.id)
    const now = facts.story.get(p.id)
    if (was === null && now === undefined && !explained(facts, p.id, 'hid_role')) add(p.id, 0.15)
    for (const { kind } of habitsOf(facts, p.id)) if (kind !== 'dodged' || !explained(facts, p.id, kind)) hear(p.id, HABIT[kind] ?? 0)
    // Hiding a power on the first morning is only sensible.
    if (was && now && was !== now) add(p.id, now === 'seer' || now === 'bodyguard' ? 0.1 : 0.4)
  }

  for (const v of facts.votes) {
    if (v.voter === me) continue
    if (v.target === me) add(v.voter, 0.3 + personality.paranoia * 0.5)
    if (facts.notWolf.has(v.target)) add(v.voter, 0.35)
  }
  for (const p of view.players) add(p.id, mismatches(facts, p.id).length * MISMATCH[view.mode])
  for (const { victim } of facts.victims) {
    for (const s of facts.said) {
      if (s.speaker === victim && s.intent.type === 'accuse') add(s.intent.target, CONVENIENT[view.mode] * (wit < SHARP ? 1 : SEEN_THROUGH))
    }
  }
  if (view.mode !== 'easy') {
    for (const p of view.players) if (!facts.caught.has(p.id) && hunterOf(facts, p.id) !== null) add(p.id, -HUNTED)
    for (const { day, victim } of facts.victims) for (const v of facts.votes) if (v.voter === victim && v.day === day - 1) add(v.target, wit < SHARP ? LAST_VOTE.plain : LAST_VOTE.sharp)
    for (const { day } of facts.victims) {
      const push = pushOn(facts, day)
      if (push !== null && push.by !== me && isTooHandy(facts, push, day)) add(push.by, PUSHED * wit)
    }
    for (const { speaker, intent, day } of facts.said) if (intent.type === 'bequeath' && speaker !== me) hear(intent.target, NAMED_IN_WORD.said + (cameTrue(facts, speaker, day) ? NAMED_IN_WORD.died : 0))
    // Had the one I named been no wolf, the pack would have liked nothing better than to have them blamed for me.
    const word = wordSince(facts, view.day)
    if (word?.by === me) add(word.about, NAMED_IN_WORD.lived)
  }

  const friend = facts.friendOf.get(me)
  if (friend !== undefined) {
    const turned = facts.forsaken.has(me)
    add(friend, (turned ? BETRAYED : 0) - (turned ? BOND.broken : BOND.whole))
    const lost = facts.expelled.get(friend)
    if (lost !== undefined) for (const v of facts.votes) if (v.day === lost && v.target === friend && v.voter !== me) add(v.voter, GRUDGE)
  }
  for (const [id, other] of facts.friendOf) {
    if (id === me || other === me) continue
    if (facts.caught.has(other)) add(id, BAD_COMPANY)
    else if (facts.forsaken.has(id)) add(id, FORSAKEN)
  }
  for (const id of view.pack ?? []) add(id, -KIN)
  for (const r of view.seerResults ?? []) score[r.target] = r.isWolf ? KNOWN : -KNOWN
  for (const q of misquotesIn(facts.said)) {
    if (q.answer === 'along' && q.whom !== me) add(q.whom, q.by === me ? WENT_ALONG.mine : WENT_ALONG.theirs * wit)
    if (q.answer === 'corrected') q.by === me ? add(q.whom, -PUT_RIGHT) : add(q.by, MADE_UP * (q.whom === me ? 2 : 1))
  }
  // Only the real bodyguard knows who made up a save, and remembers who was quick to believe it.
  const { save } = view.bodyguard ?? {}
  if (save && view.mode === 'hard') for (const s of facts.said) if (s.day === save.day && s.intent.type === 'claim_guard' && s.intent.night === save.day && s.speaker !== me) {
    add(s.speaker, THIEF)
    for (const fan of new Set(facts.said.filter((x) => x.day === save.day && x.speaker !== me && speaksFor(x.intent, s.speaker)).map((x) => x.speaker))) add(fan, FAN)
  }
  for (const c of choicesIn(facts.said)) {
    if (c.pick === null || c.whom === me) continue
    const spared = c.names.find((id) => id !== c.pick)!
    if (facts.caught.has(spared) && !facts.caught.has(c.pick)) add(c.whom, SPARED)
    if (facts.caught.has(c.pick)) add(c.whom, -SPARED)
  }
  // The wolf never attacks itself, so whoever the guard saved is innocent.
  if (view.bodyguard?.save) score[view.bodyguard.save.target] = -KNOWN
  return score
}

/** Highest first. */
export const ranked = (score: Suspicion, ids: readonly PlayerId[]): PlayerId[] =>
  [...ids].sort((a, b) => score[b]! - score[a]!)
