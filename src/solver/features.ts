import { accusersOf, attackedBy, strikes, cameAfter, isShameless, mismatches, posedAfterBacking, readFacts, speaksFor, stanceAgainstSeer, turnsOn, UNIQUE_ROLES, votesWithWolf, type Facts } from '../brain/facts.ts'
import { actsOf } from '../brain/cops.ts'
import { habitsOf } from '../brain/habits.ts'
import { bitesOn } from '../brain/lures.ts'
import { cameTrue, isTooHandy, pushOn } from '../brain/plans.ts'
import type { PlayerId, PublicEvent, PublicGame, Reason } from '../engine/types.ts'

/**
 * Observable behaviour a careful viewer could point at. Everything here comes from the
 * public game. How much each item says about a role is learned in `weights.ts`.
 */
export const SOLO = [
  'accuse_rate', 'question_rate', 'remark_rate', 'deny_rate', 'defend_no_reason',
  'gut_accuse_early', 'gut_accuse_late', 'nervous', 'defended_top_suspect',
  'claimed_result', 'claimed_wolf_result', 'claim_proved_false', 'claimed_guard', 'claimed_guard_no_save', 'hinted_at_save',
  'mismatch', 'consistent_vote', 'vote_with_crowd', 'lone_vote', 'vote_unheated',
  'killed_first_night', 'killed_later', 'killed_after_claim', 'died_after_save', 'voted_out', 'ended_game_by_vote',
  'victims_accused_them', 'they_targeted_victims', 'called_wolf_by_claimant', 'called_wolf_by_dead_claimant', 'counter_claimed', 'silent',
  'claimed_twice', 'claimed_older_night', 'claimed_first', 'claimed_early', 'claimed_jester', 'claimed_jester_unpressed',
  'press_rate', 'accept_rate', 'side_rate', 'dispute_rate', 'disputed_claimant', 'gut_vote', 'crowd_vote',
  'introduced_villager', 'introduced_seer', 'introduced_jester', 'introduced_guard', 'hid_role', 'changed_story', 'story_seer_after_villager',
  'moved_vote', 'moved_to_innocent', 'moved_when_threatened', 'attacked_rate',
  'wolf_claims', 'innocent_claims', 'claim_proved_true', 'cleared_a_wolf', 'voted_out_a_wolf', 'defended_a_wolf', 'threatened', 'was_threatened', 'dragged',
  'dodged', 'hounded', 'vouched', 'cosy', 'switched', 'asked_victim',
  'contested', 'was_contested', 'shared_role', 'shared_role_first', 'rival_was_killed', 'backed_down',
  'snapped', 'blurted_wolf', 'blurted_villager', 'slipped',
  'voted_with_wolf', 'crossed_real_seer', 'fake_after_proof', 'spared_after_claim', 'doubted_spared_seer', 'spoke_up_for_spared_seer', 'posed_after_backing', 'claimed_save_first', 'held_back_name', 'cleared_by_wolf', 'left_word', 'outlived_own_word', 'first_to_blame', 'dragged_somebody_in', 'double_act', 'threw_out_name', 'stung', 'sprang_trap', 'unmasked', 'odd_save', 'was_trapped', 'claimed_late', 'claimed_late_to_accuse', 'uncontested_seer', 'uncontested_guard', 'rival_was_innocent', 'warned_about_jester',
  'friend_was_wolf', 'friend_was_killed', 'shielded_friend', 'turned_on_friend', 'forsaken_by_friend', 'pleaded',
] as const
export const SEER_WOLF = [
  'claims_hit', 'claims_cleared', 'accused_wolf', 'defended_wolf', 'voted_wolf', 'passed_over_wolf_vote', 'late_accused_wolf', 'defended_others',
  'claimant_killed_by_wolf', 'pressed_wolf', 'sided_against_wolf', 'disputed_wolf',
] as const
/** What two wolves do to each other. */
export const PACK = ['defended', 'attacked', 'attacked_early', 'sided_with', 'voted_for', 'voted_alike', 'claimed_against', 'cleared', 'ignored', 'friends_defended', 'friends_attacked'] as const
export const GUARD_WOLF = ['save_hint_on_wolf', 'save_hint_on_other'] as const

export interface Features {
  /** [player][feature] */
  readonly solo: readonly (readonly number[])[]
  /** [seer][wolf][feature] */
  readonly seerWolf: readonly (readonly (readonly number[])[])[]
  /** [bodyguard][wolf][feature] */
  readonly guardWolf: readonly (readonly (readonly number[])[])[]
  /** [wolf][other wolf][feature], the same both ways round */
  readonly pack: readonly (readonly (readonly number[])[])[]
}

type SpeechEvent = Extract<PublicEvent, { type: 'speech' }>
type VoteEvent = Extract<PublicEvent, { type: 'vote' }>

export function featuresOf(game: PublicGame): Features {
  const facts = readFacts(game)
  const ids = game.players.map((p) => p.id)
  const speeches = game.events.filter((e): e is SpeechEvent => e.type === 'speech')
  const votes = game.events.filter((e): e is VoteEvent => e.type === 'vote')
  const quietNights = game.events.flatMap((e) => (e.type === 'dawn' && e.died === null ? [e.day] : []))
  return {
    solo: ids.map((id) => {
      const values = soloOf(id, game, facts, speeches, votes, quietNights)
      return SOLO.map((name) => Number(values[name]))
    }),
    seerWolf: ids.map((seer) =>
      ids.map((wolf) => {
        const values = seerWolfOf(seer, wolf, facts, speeches, votes)
        return SEER_WOLF.map((name) => Number(values[name]))
      }),
    ),
    pack: ids.map((a) =>
      ids.map((b) => {
        const values = packOf(a, b, speeches, votes, facts.friendOf.get(a) === b)
        return PACK.map((name) => Number(values[name]))
      }),
    ),
    guardWolf: ids.map((guard) =>
      ids.map((wolf) => {
        const hints = speeches.flatMap(({ speaker, intent }) =>
          speaker === guard && (intent.type === 'claim_guard' || (intent.type === 'defend' && intent.reason.kind === 'no_death'))
            ? [intent.target]
            : [],
        )
        const values = { save_hint_on_wolf: hints.includes(wolf), save_hint_on_other: hints.some((t) => t !== wolf) }
        return GUARD_WOLF.map((name) => Number(values[name]))
      }),
    ),
  }
}

function packOf(a: PlayerId, b: PlayerId, speeches: readonly SpeechEvent[], votes: readonly VoteEvent[], friends: boolean): Record<(typeof PACK)[number], number | boolean> {
  const between = speeches.filter(({ speaker, intent, day }) => {
    const other = speaker === a ? b : speaker === b ? a : null
    if (other === null || day === 0 || intent.type === 'vote') return false
    return ('target' in intent && intent.target === other) || (intent.type === 'side' && (intent.with === other || intent.against === other)) || (intent.type === 'deny' && intent.accuser === other)
  })
  const count = (test: (s: SpeechEvent) => boolean) => between.filter(test).length
  const attacks = (s: SpeechEvent) => attackedBy(s.intent) !== null && s.intent.type !== 'claim_result'
  let mutual = 0
  let alike = 0
  let both = 0
  for (const { votes: ballots } of votes) {
    const [mine, theirs] = [ballots.find((v) => v.voter === a), ballots.find((v) => v.voter === b)]
    if (mine?.target === b) mutual++
    if (theirs?.target === a) mutual++
    if (!mine || !theirs) continue
    both++
    if (mine.target === theirs.target) alike++
  }
  return {
    defended: count((s) => s.intent.type === 'defend'),
    attacked: count(attacks),
    attacked_early: count((s) => attacks(s) && s.day === 1),
    sided_with: count((s) => s.intent.type === 'side' && (s.intent.with === a || s.intent.with === b)),
    voted_for: mutual,
    voted_alike: both === 0 ? 0 : alike / both,
    claimed_against: count((s) => s.intent.type === 'claim_result' && s.intent.isWolf),
    cleared: count((s) => s.intent.type === 'claim_result' && !s.intent.isWolf),
    ignored: between.length === 0,
    // Friends do this whoever they are, so among them it means something else.
    friends_defended: friends ? count((s) => s.intent.type === 'defend') : 0,
    friends_attacked: friends ? count(attacks) : 0,
  }
}

function soloOf(
  id: PlayerId,
  game: PublicGame,
  facts: Facts,
  speeches: readonly SpeechEvent[],
  votes: readonly VoteEvent[],
  quietNights: readonly number[],
): Record<(typeof SOLO)[number], number | boolean> {
  const own = speeches.filter((s) => s.speaker === id && s.day > 0 && s.intent.type !== 'vote' && s.intent.type !== 'react')
  const ballotsSaid = speeches.flatMap((s) => (s.speaker === id && s.intent.type === 'vote' ? [s.intent] : []))
  const count = (test: (s: SpeechEvent) => boolean) => own.filter(test).length
  const rate = (test: (s: SpeechEvent) => boolean) => (own.length === 0 ? 0 : count(test) / own.length)
  const claims = facts.claims.filter((c) => c.speaker === id)
  const death = facts.victims.find((v) => v.victim === id)
  const claimedGuard = facts.guardClaimers.has(id)
  const claimsAgainst = facts.claims.filter((c) => c.target === id && c.isWolf && c.speaker !== id)
  const off = mismatches(facts, id)

  let crowd = 0
  let lone = 0
  let unheated = 0
  let ballots = 0
  for (const event of votes) {
    const target = event.votes.find((v) => v.voter === id)?.target
    if (target === undefined) continue
    ballots++
    const same = event.votes.filter((v) => v.target === target).length
    if (event.eliminated === target) crowd++
    if (same === 1) lone++
    if (accusersOf(facts, target, event.day).every((a) => a === id)) unheated++
  }
  const per = (n: number) => (ballots === 0 ? 0 : n / ballots)
  const lastVote = votes.at(-1)
  const alive = game.players.filter((p) => p.alive).length
  const lastBeforeEnd = game.events.at(-2)

  // Everything the victims did or suffered on the day before they were killed.
  const victimsAccusedThem = facts.victims.filter((v) => accusersOf(facts, id, v.day - 1).includes(v.victim)).length
  const targetedVictims = facts.victims.filter((v) => accusersOf(facts, v.victim, v.day - 1).includes(id)).length

  const habit = (kind: Reason['kind']) => habitsOf(facts, id).filter((h) => h.kind === kind).length
  const was = facts.introduced.get(id)
  const now = facts.story.get(id)
  const held = facts.held.get(id)
  const rivals = held && UNIQUE_ROLES.includes(held.role) ? [...facts.held].filter(([other, h]) => other !== id && h.role === held.role).map(([other]) => other) : []
  const friend = facts.friendOf.get(id)
  const firstClaim = own.find((s) => s.intent.type === 'claim_result')
  const jesterClaim = own.find((s) => s.intent.type === 'claim_role' && s.intent.role === 'jester')
  const moves = facts.moves.filter((m) => m.voter === id)
  const threatened = moves.filter((m) => speeches.filter((s) => s.day === m.day && s.round === 'ballot' && s.intent.type === 'vote' && s.intent.target === id).length >= 2)

  return {
    introduced_villager: was === 'villager',
    introduced_seer: was === 'seer',
    introduced_jester: was === 'jester',
    introduced_guard: was === 'bodyguard',
    hid_role: was === null,
    changed_story: was !== null && now !== undefined && was !== now,
    story_seer_after_villager: was === 'villager' && now === 'seer',
    wolf_claims: claims.filter((c) => c.isWolf).length,
    innocent_claims: claims.filter((c) => !c.isWolf).length,
    claim_proved_true: claims.some((c) => c.isWolf && facts.caught.has(c.target)),
    cleared_a_wolf: claims.some((c) => !c.isWolf && facts.caught.has(c.target)),
    voted_out_a_wolf: facts.votes.filter((v) => v.voter === id && facts.caught.get(v.target) === v.day).length,
    defended_a_wolf: own.filter((s) => (s.intent.type === 'defend' && facts.caught.has(s.intent.target)) || (s.intent.type === 'side' && facts.caught.has(s.intent.with))).length,
    threatened: facts.threats.has(id),
    was_threatened: [...facts.threats.values()].includes(id),
    dragged: facts.dragged.has(id),
    dodged: habit('dodged'),
    hounded: habit('hounded'),
    vouched: habit('vouched'),
    cosy: habit('cosy'),
    switched: habit('switched'),
    asked_victim: habit('asked_victim'),
    snapped: count((s) => s.intent.type === 'snap'),
    slipped: own.some((s) => s.intent.type === 'deny' && s.intent.slip !== undefined),
    blurted_wolf: own.some((s) => s.intent.type === 'snap' && s.intent.blurt === 'wolf'),
    blurted_villager: own.some((s) => s.intent.type === 'snap' && s.intent.blurt === 'villager'),
    contested: speeches.filter((s) => s.speaker === id && s.intent.type === 'contest').length,
    was_contested: speeches.filter((s) => s.intent.type === 'contest' && s.intent.target === id).length,
    shared_role: rivals.length > 0,
    shared_role_first: rivals.length > 0 && rivals.every((r) => facts.held.get(r)!.since > held!.since),
    rival_was_killed: rivals.some((r) => facts.victims.some((v) => v.victim === r)),
    voted_with_wolf: votesWithWolf(facts, id).length,
    crossed_real_seer: facts.provenSeer === null ? 0 : facts.votes.filter((v) => v.voter === id && v.target === facts.provenSeer).length + Number(stanceAgainstSeer(facts, id, facts.provenSeer) !== null),
    fake_after_proof: isShameless(facts, id),
    claimed_late: held?.role === 'seer' && rivals.some((r) => cameAfter(facts, id, r)),
    claimed_late_to_accuse: held?.role === 'seer' && rivals.some((r) => cameAfter(facts, id, r)) && claims.some((c) => c.isWolf),
    uncontested_seer: held?.role === 'seer' && rivals.length === 0,
    uncontested_guard: held?.role === 'bodyguard' && rivals.length === 0,
    rival_was_innocent: rivals.some((r) => facts.notWolf.has(r)),
    friend_was_wolf: friend !== undefined && facts.caught.has(friend),
    friend_was_killed: friend !== undefined && facts.victims.some((v) => v.victim === friend),
    shielded_friend: friend === undefined ? 0 : count((s) => speaksFor(s.intent, friend)),
    turned_on_friend: friend === undefined ? 0 : speeches.filter((s) => s.speaker === id && s.day > 0 && turnsOn(s.intent, friend)).length,
    forsaken_by_friend: friend === undefined ? 0 : speeches.filter((s) => s.speaker === friend && s.day > 0 && turnsOn(s.intent, id)).length,
    pleaded: own.some((s) => s.intent.type === 'plead'),
    spared_after_claim: firstClaim !== undefined && facts.expelled.get(id) !== firstClaim.day && facts.caught.get(id) !== firstClaim.day && death?.day !== firstClaim.day + 1 && facts.victims.some((v) => v.day === firstClaim.day + 1),
    doubted_spared_seer: count((s) => (s.intent.type === 'accuse' || s.intent.type === 'question') && s.intent.reason.kind === 'still_alive'),
    spoke_up_for_spared_seer: count((s) => s.intent.type === 'defend' && s.intent.reason.kind === 'still_alive'),
    posed_after_backing: posedAfterBacking(speeches, id) !== null,
    claimed_save_first: speeches.find((s) => s.intent.type === 'claim_guard')?.speaker === id,
    held_back_name: count((s) => s.intent.type === 'withhold'),
    threw_out_name: count((s) => s.intent.type === 'float'),
    stung: facts.said.some((s) => (s.intent.type === 'withhold' || s.intent.type === 'float') && bitesOn(facts, s.day).some((b) => b.by === id)),
    sprang_trap: count((s) => s.intent.type === 'spring' || s.intent.type === 'unmask'),
    unmasked: count((s) => s.intent.type === 'unmask'),
    cleared_by_wolf: facts.claims.some((c) => c.target === id && !c.isWolf && facts.caught.has(c.speaker)),
    left_word: count((s) => s.intent.type === 'bequeath'),
    outlived_own_word: own.some((s) => s.intent.type === 'bequeath' && facts.victims.some((v) => v.day === s.day + 1) && !cameTrue(facts, id, s.day)),
    first_to_blame: facts.victims.filter(({ day }) => {
      const push = pushOn(facts, day)
      return push !== null && push.by === id && isTooHandy(facts, push, day)
    }).length,
    dragged_somebody_in: count((s) => s.intent.type === 'question' && s.intent.reason.kind === 'meant_you'),
    double_act: actsOf(facts, id).length,
    odd_save: count((s) => (s.intent.type === 'accuse' || s.intent.type === 'question') && s.intent.reason.kind === 'odd_save'),
    was_trapped: speeches.some((s) => (s.intent.type === 'spring' || s.intent.type === 'unmask') && s.intent.target === id),
    warned_about_jester: count((s) => s.intent.type === 'warn'),
    backed_down: own.some((s) => s.intent.type === 'claim_role' && s.intent.role === 'villager'),
    claimed_twice: claims.length > 1,
    claimed_older_night: own.some((s) => s.intent.type === 'claim_result' && s.intent.night < s.day),
    claimed_first: claims.length > 0 && facts.claims[0]!.speaker === id,
    claimed_early: firstClaim?.day === 1,
    claimed_jester: jesterClaim !== undefined,
    claimed_jester_unpressed: jesterClaim !== undefined && new Set(accusersOf(facts, id, jesterClaim.day)).size < 2,
    press_rate: rate((s) => s.intent.type === 'press'),
    accept_rate: rate((s) => s.intent.type === 'accept'),
    side_rate: rate((s) => s.intent.type === 'side'),
    dispute_rate: rate((s) => s.intent.type === 'dispute'),
    disputed_claimant: claims.length > 0 && speeches.some((s) => s.intent.type === 'dispute' && s.intent.target === id),
    gut_vote: ballotsSaid.filter((b) => b.reason.kind === 'gut').length,
    crowd_vote: ballotsSaid.filter((b) => b.reason.kind === 'crowd').length,
    moved_vote: moves.length,
    moved_to_innocent: moves.filter((m) => facts.notWolf.has(m.to)).length,
    moved_when_threatened: threatened.length,
    attacked_rate: own.length === 0 ? 0 : speeches.filter((s) => strikes(s.intent, id)).length / own.length,
    accuse_rate: rate((s) => s.intent.type === 'accuse'),
    question_rate: rate((s) => s.intent.type === 'question'),
    remark_rate: rate((s) => s.intent.type === 'remark'),
    deny_rate: rate((s) => s.intent.type === 'deny'),
    defend_no_reason: count((s) => s.intent.type === 'defend' && s.intent.reason.kind === 'gut'),
    gut_accuse_early: count((s) => s.day === 1 && s.intent.type === 'accuse' && s.intent.reason.kind === 'gut'),
    gut_accuse_late: count((s) => s.day > 1 && s.intent.type === 'accuse' && s.intent.reason.kind === 'gut'),
    nervous: count((s) => s.intent.type === 'deny' && s.intent.accuser === null),
    defended_top_suspect: count(
      (s) => s.intent.type === 'defend' && accusersOf(facts, s.intent.target, s.day).length >= 2,
    ),
    claimed_result: claims.length > 0,
    claimed_wolf_result: claims.some((c) => c.isWolf),
    claim_proved_false: claims.some((c) => c.isWolf && facts.notWolf.has(c.target)),
    claimed_guard: claimedGuard,
    claimed_guard_no_save: claimedGuard && !own.some((s) => s.intent.type === 'claim_guard'),
    hinted_at_save: own.some((s) => s.intent.type === 'defend' && s.intent.reason.kind === 'no_death'),
    mismatch: off.length,
    consistent_vote: own.length === 0 ? 0 : per(ballots - off.length),
    vote_with_crowd: per(crowd),
    lone_vote: per(lone),
    vote_unheated: per(unheated),
    killed_first_night: death?.day === 1,
    killed_later: death !== undefined && death.day > 1,
    killed_after_claim: death !== undefined && claims.length > 0,
    died_after_save: death !== undefined && quietNights.some((night) => night < death.day),
    voted_out: votes.some((v) => v.eliminated === id),
    ended_game_by_vote: lastBeforeEnd?.type === 'vote' && lastVote?.eliminated === id && alive > 2,
    victims_accused_them: victimsAccusedThem,
    they_targeted_victims: targetedVictims,
    called_wolf_by_claimant: claimsAgainst.length > 0,
    called_wolf_by_dead_claimant: claimsAgainst.some((c) => facts.victims.some((v) => v.victim === c.speaker)),
    counter_claimed: claims.some((c) => c.isWolf && facts.claims.some((o) => o.speaker === c.target && o.target === id)),
    silent: own.length === 0,
  }
}

function seerWolfOf(
  seer: PlayerId,
  wolf: PlayerId,
  facts: Facts,
  speeches: readonly SpeechEvent[],
  votes: readonly VoteEvent[],
): Record<(typeof SEER_WOLF)[number], number | boolean> {
  const own = speeches.filter((s) => s.speaker === seer)
  const claims = facts.claims.filter((c) => c.speaker === seer)
  let votedWolf = 0
  let passedOver = 0
  for (const event of votes) {
    const target = event.votes.find((v) => v.voter === seer)?.target
    if (target === undefined) continue
    if (target === wolf) votedWolf++
    else if (event.votes.some((v) => v.target === wolf)) passedOver++
  }
  const accused = own.filter((s) => s.intent.type === 'accuse' && s.intent.target === wolf)
  return {
    claims_hit: claims.filter((c) => c.isWolf && c.target === wolf).length,
    claims_cleared: claims.filter((c) => !c.isWolf && c.target === wolf).length,
    accused_wolf: accused.length,
    late_accused_wolf: accused.filter((s) => s.day > 1).length,
    defended_wolf: own.some((s) => s.intent.type === 'defend' && s.intent.target === wolf),
    defended_others: own.filter((s) => s.intent.type === 'defend' && s.intent.target !== wolf).length,
    voted_wolf: votedWolf,
    passed_over_wolf_vote: passedOver,
    pressed_wolf: own.filter((s) => s.intent.type === 'press' && s.intent.target === wolf).length,
    sided_against_wolf: own.filter((s) => s.intent.type === 'side' && s.intent.against === wolf).length,
    disputed_wolf: own.some((s) => s.intent.type === 'dispute' && s.intent.target === wolf),
    claimant_killed_by_wolf: claims.some((c) => c.target === wolf && c.isWolf) && facts.victims.some((v) => v.victim === seer),
  }
}
