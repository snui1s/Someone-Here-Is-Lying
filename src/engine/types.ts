/** The cub is a wolf in every way, and takes someone along when it is voted out. */
export type Role = 'wolf' | 'cub' | 'seer' | 'bodyguard' | 'jester' | 'villager'
export type Difficulty = 'easy' | 'normal' | 'hard'
export type Mode = Difficulty
type Phase = 'intro' | 'night' | 'discussion' | 'vote' | 'drag' | 'over'
export type Winner = 'wolf' | 'village' | 'jester'
export type PlayerId = number
/** Two people who knew each other before the game. Everyone at the table knows it too. */
export type FriendPair = readonly [PlayerId, PlayerId]

export interface Vote {
  readonly voter: PlayerId
  readonly target: PlayerId
}

/** Why a speaker says something about `target`. Every kind cites public facts only. */
export type Reason =
  | { readonly kind: 'gut' }
  | { readonly kind: 'quiet' }
  /** `ousted` when that very vote put them out. Somebody who only voted for them had no part in how they left. */
  | { readonly kind: 'voted_for'; readonly day: number; readonly against: PlayerId; readonly ousted?: boolean }
  | { readonly kind: 'voted_me'; readonly day: number }
  | { readonly kind: 'accused_me'; readonly day: number }
  | { readonly kind: 'victim_suspected'; readonly day: number; readonly victim: PlayerId }
  /** The last vote of `victim` went to them, and the wolves killed `victim` that very night. */
  | { readonly kind: 'victim_voted'; readonly day: number; readonly victim: PlayerId }
  /** For them: `wolf` had been after them before a vote showed what `wolf` was. The pack seldom bites its own. */
  | { readonly kind: 'hunted'; readonly wolf: PlayerId }
  /** Whoever votes was won over by what `by` had pieced together that day. */
  | { readonly kind: 'convinced'; readonly by: PlayerId }
  | { readonly kind: 'mismatch'; readonly day: number; readonly said: PlayerId; readonly voted: PlayerId }
  | { readonly kind: 'no_reason'; readonly day: number; readonly against: PlayerId }
  | { readonly kind: 'followed'; readonly day: number; readonly against: PlayerId }
  | { readonly kind: 'nervous'; readonly day: number }
  | { readonly kind: 'seer_said'; readonly by: PlayerId }
  | { readonly kind: 'no_death'; readonly day: number }
  | { readonly kind: 'crowd' }
  | { readonly kind: 'moved_vote'; readonly day: number; readonly from: PlayerId; readonly to: PlayerId }
  | { readonly kind: 'hid_role' }
  | { readonly kind: 'changed_story'; readonly was: ClaimedRole; readonly now: ClaimedRole }
  | { readonly kind: 'defended_wolf'; readonly day: number; readonly wolf: PlayerId }
  | { readonly kind: 'claimed_cub' }
  /** Was asked what they think, answered without an answer, and named nobody since. */
  | { readonly kind: 'dodged'; readonly day: number }
  /** Went after one player all day and nobody else. */
  | { readonly kind: 'hounded'; readonly day: number; readonly against: PlayerId }
  | { readonly kind: 'vouched'; readonly day: number; readonly for: PlayerId }
  /** These two keep standing up for each other. */
  | { readonly kind: 'cosy'; readonly with: PlayerId }
  | { readonly kind: 'switched'; readonly day: number; readonly from: PlayerId; readonly to: PlayerId }
  /** Went after the first victim before the first night. */
  | { readonly kind: 'asked_victim'; readonly day: number; readonly victim: PlayerId }
  /** Lays claim to a role only one player can hold, and so does `with`. */
  | { readonly kind: 'same_role'; readonly role: ClaimedRole; readonly with: PlayerId }
  | { readonly kind: 'snapped'; readonly day: number }
  /** Said something under fire that sounded like more than they meant to say. */
  | { readonly kind: 'slipped'; readonly day: number; readonly what: Slip }
  /** Shouted that they are the wolf. Sarcasm or a slip, nobody can tell. */
  | { readonly kind: 'blurted_wolf'; readonly day: number }
  | { readonly kind: 'false_claim'; readonly about: PlayerId }
  /** Voted for the same player as `wolf`, on the day everyone else voted that wolf out. */
  | { readonly kind: 'voted_with_wolf'; readonly day: number; readonly wolf: PlayerId }
  /** Voted for, or spoke up against, the seer a later vote proved right. */
  | { readonly kind: 'voted_seer'; readonly day: number; readonly seer: PlayerId }
  | { readonly kind: 'doubted_seer'; readonly day: number; readonly seer: PlayerId }
  /** Took up a role only after `after`, who claimed it first, had left the game. */
  | { readonly kind: 'late_claim'; readonly role: ClaimedRole; readonly after: PlayerId }
  /** Took back a role only one player can hold. */
  | { readonly kind: 'retracted'; readonly role: ClaimedRole }
  /** Claims to be the seer although `seer` has been proven right. */
  | { readonly kind: 'fake_seer'; readonly seer: PlayerId }
  /**
   * Has called themself the seer since that day, and last night the wolves killed someone else.
   * Held against them it says that they cannot be the real one. Said for them, that the wolves want people to think so.
   */
  | { readonly kind: 'still_alive'; readonly day: number }
  /** Says they know who the wolf is, and has given no name since. */
  | { readonly kind: 'withheld'; readonly day: number }
  /** Was the first to ask for the name when `by` had held one back. Whoever fears a trap sees one sooner. */
  | { readonly kind: 'read_bait'; readonly day: number; readonly by: PlayerId }
  /** Is asked what they make of `about`, by somebody who may know more than they let on. */
  | { readonly kind: 'sounding'; readonly day: number; readonly about: PlayerId }
  /** Says they saved `whom`, and is asked, in all kindness, how they came to pick that one. */
  | { readonly kind: 'how_saved'; readonly day: number; readonly whom: PlayerId }
  /** Is asked about having stood by `about`, which they never did. Whoever says so knows that it is not true. */
  | { readonly kind: 'misquote'; readonly day: number; readonly about: PlayerId }
  /** `by` had put a word for `about` in their mouth, and they went along with it. */
  | { readonly kind: 'went_along'; readonly day: number; readonly by: PlayerId; readonly about: PlayerId }
  /** Told `whom` that they had stood by `about`, which was not so. */
  | { readonly kind: 'made_up'; readonly day: number; readonly whom: PlayerId; readonly about: PlayerId }
  /** Is asked which of the two should go. */
  | { readonly kind: 'choose'; readonly day: number; readonly one: PlayerId; readonly other: PlayerId }
  /** `by` asked the speaker to choose between this one and `over`. It is no more than that. */
  | { readonly kind: 'chose'; readonly day: number; readonly by: PlayerId; readonly over: PlayerId }
  /** Was asked to choose on that day, and named `chosen` where the other one, `wolf`, turned out to be a wolf. */
  | { readonly kind: 'spared_wolf'; readonly day: number; readonly wolf: PlayerId; readonly chosen: PlayerId }
  /** Says they saved `whom`. Who would the wolves have wanted with that one? */
  | { readonly kind: 'odd_save'; readonly day: number; readonly whom: PlayerId }
  /** `seer` found the speaker to be no wolf, which the speaker knows to be true, and once everyone else that seer cleared is set aside no more people are left than wolves. */
  | { readonly kind: 'unchecked'; readonly seer: PlayerId }
  /** An inspection by `wolf`, who turned out to be one, said that they were none. */
  | { readonly kind: 'cleared_by_wolf'; readonly wolf: PlayerId }
  /** Claims to be the seer after having gone by what `seer` said they had seen. */
  | { readonly kind: 'took_their_word'; readonly seer: PlayerId }
  /** Gave themself away over something `by` said on purpose, or so `by` says. `pushedBy` had turned it on them first. */
  | { readonly kind: 'took_bait'; readonly day: number; readonly by: PlayerId; readonly about: PlayerId | null; readonly pushedBy?: PlayerId }
  /** Told everyone that `about` had walked into a trap of theirs, and that one was no wolf. */
  | { readonly kind: 'false_alarm'; readonly day: number; readonly about: PlayerId }
  /** `by` said on that day that, if they died in the night, this was the one to look at. */
  | { readonly kind: 'left_word'; readonly day: number; readonly by: PlayerId }
  /** Said on that day that they might not live through the night, named `about` as the one to look at, and the wolves left them alone. */
  | { readonly kind: 'outlived_word'; readonly day: number; readonly about: PlayerId }
  /** Was the first to hold the death of `victim` against `against`, which is what the killers would have wanted. */
  | { readonly kind: 'quick_to_blame'; readonly day: number; readonly victim: PlayerId; readonly against: PlayerId }
  /** `by` held a name back, and it sounds as if they were meant. Or `by` threw out `about`, and they are asked whether they go along. */
  | { readonly kind: 'meant_you'; readonly day: number; readonly by: PlayerId; readonly about: PlayerId | null }
  /** Turned on `whom` what `by` had said to nobody in particular. */
  | { readonly kind: 'dragged_in'; readonly day: number; readonly whom: PlayerId; readonly by: PlayerId }
  /** Took the other side from `with` over `over`, never had a word against them, and voted as they did in the end. */
  | { readonly kind: 'double_act'; readonly day: number; readonly with: PlayerId; readonly over: PlayerId }
  /** `seer` says an inspection found them to be no wolf. */
  | { readonly kind: 'cleared'; readonly seer: PlayerId }
  /** The speaker is their friend, and goes by that alone. */
  | { readonly kind: 'friend' }
  /** Stood up for a friend of theirs. */
  | { readonly kind: 'shielded'; readonly day: number; readonly for: PlayerId }
  /** Their friend was voted out and was a wolf. */
  | { readonly kind: 'friend_was_wolf'; readonly wolf: PlayerId }
  /** Not even their friend `by` stands by them. */
  | { readonly kind: 'friend_doubts'; readonly day: number; readonly by: PlayerId }
  /** They are the speaker's friend, and went after the speaker all the same. */
  | { readonly kind: 'betrayed_me'; readonly day: number }
  /** Helped to vote out the speaker's friend, who was no wolf. */
  | { readonly kind: 'voted_out_friend'; readonly day: number; readonly friend: PlayerId }

/** Everyone but the plain villagers. */
export type KeyRole = Exclude<Role, 'villager'>

/** Roles people say out loud that they hold, true or not. */
export type ClaimedRole = Exclude<Role, 'wolf'>

/** How a friend left: killed at night, voted out as innocent or as a wolf, or taken along by the cub. */
export type Loss = 'killed' | 'innocent' | 'wolf' | 'dragged'

/**
 * What slips out of someone who cannot take the pressure: "we" where it should be "I", a plan
 * nobody knew of, or losing track of their own story. Innocent people do it too.
 */
export type Slip = 'we' | 'plan' | 'lost_track'

/**
 * What anyone who counts can work out from the votes and deaths: the cub is still in, the cub is
 * gone, the bodyguard cannot save anyone else and live, or one more wrong vote loses the game.
 */
export type Deduction = 'cub_left' | 'cub_gone' | 'guard_spent' | 'last_chance'

/** What a word thrown in is about: someone found dead, a night without a death, big news, or a friend who said nothing much. */
export type Reaction = 'died' | 'nobody_died' | 'news' | 'tease'

/** What a speaker means. It never says whether the content is true. */
export type SpeechIntent =
  /** Before the first night. Null keeps the role to oneself. */
  | { readonly type: 'introduce'; readonly role: ClaimedRole | null }
  /** `betrays` marks an attack on the speaker's own friend. `answers` is whoever had just asked what the speaker thinks. */
  /** `links` are further facts about the same player, pieced together with the reason into one story. */
  | { readonly type: 'accuse'; readonly target: PlayerId; readonly reason: Reason; readonly betrays?: true; readonly answers?: PlayerId; readonly links?: readonly Reason[] }
  | { readonly type: 'question'; readonly target: PlayerId; readonly reason: Reason }
  /** `answers` is whoever had asked about `target`. */
  | { readonly type: 'defend'; readonly target: PlayerId; readonly reason: Reason; readonly answers?: PlayerId }
  /**
   * `also` holds others who said something against the speaker and are answered in the same breath.
   * `clearedBy` is the seer, proven or not yet caught lying, who inspected the speaker and found no wolf. `slip` is what came out instead of an answer.
   * `stung` marks an answer that takes a name somebody else held back for the speaker's own.
   */
  | { readonly type: 'deny'; readonly accuser: PlayerId | null; readonly also?: readonly PlayerId[]; readonly clearedBy?: PlayerId; readonly slip?: Slip; readonly stung?: true }
  | { readonly type: 'claim_role'; readonly role: ClaimedRole }
  /** `rival` is someone who already claims to be the seer, and is called a fake in the same breath. */
  | { readonly type: 'claim_result'; readonly night: number; readonly target: PlayerId; readonly isWolf: boolean; readonly rival?: PlayerId }
  /** `exposes` is someone who took credit for it, whom the speaker had only praised to see who would go along. */
  | { readonly type: 'claim_guard'; readonly night: number; readonly target: PlayerId; readonly exposes?: PlayerId }
  | { readonly type: 'remark'; readonly note?: Deduction }
  /** Not satisfied with the answer to an earlier attack. */
  | { readonly type: 'press'; readonly target: PlayerId; readonly reason: Reason }
  /** Satisfied with it. */
  | { readonly type: 'accept'; readonly target: PlayerId }
  /** Claims to be the cub, and names who will die with it. True or not. */
  | { readonly type: 'threaten'; readonly target: PlayerId }
  /** "That role is mine, and you are a fake." True or not. */
  | { readonly type: 'contest'; readonly target: PlayerId; readonly role: ClaimedRole }
  /** Loses control. `target` pushed them over the edge, and `blurt` is what slips out, true or not. */
  | { readonly type: 'snap'; readonly target: PlayerId; readonly blurt: ClaimedRole | 'wolf' | null }
  /** Takes a side in someone else's quarrel. */
  | { readonly type: 'side'; readonly with: PlayerId; readonly against: PlayerId }
  /** Does not believe the role someone claimed. */
  | { readonly type: 'dispute'; readonly target: PlayerId; readonly role: ClaimedRole }
  /** Says that `target` was right about `wolf`, and so is the real seer. */
  | { readonly type: 'credit'; readonly target: PlayerId; readonly wolf: PlayerId }
  /** "I know who it is, and I am not saying yet." It may be the truth, a guess or a trap, and nothing here tells which. */
  | { readonly type: 'withhold' }
  /** "Suppose it were `target` today. Any objections?" Gives no reason. */
  | { readonly type: 'float'; readonly target: PlayerId }
  /** "That was only to see who would jump, and `target` did." `about` is the name that was thrown out, null when one was held back. Whether it was planned, nobody can check. */
  | { readonly type: 'spring'; readonly target: PlayerId; readonly about: PlayerId | null }
  /** "I named `said` on purpose. It was `real` I saved." Nobody had taken it up. */
  | { readonly type: 'set_right'; readonly night: number; readonly said: PlayerId; readonly real: PlayerId }
  /** "I named the wrong one on purpose. It was `real` I saved, and `target` was quick to say that something was off." */
  | { readonly type: 'unmask'; readonly target: PlayerId; readonly said: PlayerId; readonly real: PlayerId }
  /** "If I die tonight, look at `target` first." It may be a bet, a guess or a bluff, and nothing here tells which. */
  | { readonly type: 'bequeath'; readonly target: PlayerId }
  /** Points out that voting for someone who may be the jester would lose the game. */
  | { readonly type: 'warn'; readonly target: PlayerId }
  /** Under attack, and begs a friend to speak up. */
  | { readonly type: 'plead'; readonly target: PlayerId }
  /** Tells a friend who begged for help that there will be none. */
  | { readonly type: 'refuse'; readonly target: PlayerId }
  /** Speaks of a friend who has left the game since everyone last met. */
  | { readonly type: 'mourn'; readonly target: PlayerId; readonly how: Loss }
  /** `by`, who has been voted out, had sworn to take `whom` along, and `whom` is still here. */
  | { readonly type: 'debunk'; readonly by: PlayerId; readonly whom: PlayerId }
  /** A word or two on top of anyone's turn. It takes no side and nobody takes it up. `to` is whoever it is said to, if anyone. */
  | { readonly type: 'react'; readonly what: Reaction; readonly to: PlayerId | null }
  /** A vote declared out loud. `from` is the earlier choice when it is a change of mind. */
  | { readonly type: 'vote'; readonly target: PlayerId; readonly reason: Reason; readonly from: PlayerId | null; readonly betrays?: true }

/**
 * Day 0 has introductions and a chat. Every later day has two rounds where everyone speaks, an open argument, one declared vote each, an argument
 * about those votes, then a last chance to change.
 */
export type Round = 'intro' | 'chat' | 1 | 2 | 'clash' | 'ballot' | 'rebuttal' | 'recount'

/** Something said out loud. */
export type Speech = { readonly type: 'speech'; readonly day: number; readonly round: Round; readonly speaker: PlayerId; readonly intent: SpeechIntent }

export type PublicEvent =
  | Speech
  | { readonly type: 'dawn'; readonly day: number; readonly died: PlayerId | null }
  | {
      readonly type: 'vote'
      readonly day: number
      readonly votes: readonly Vote[]
      readonly eliminated: PlayerId | null
      /** Whether the one voted out was a wolf. Everyone is told that much, and nothing more. */
      readonly wolf: boolean | null
    }
  /** The cub was voted out and took someone along. */
  | { readonly type: 'drag'; readonly day: number; readonly by: PlayerId; readonly victim: PlayerId }
  | { readonly type: 'gameOver'; readonly day: number }

export interface Player {
  readonly id: PlayerId
  readonly name: string
  readonly role: Role
  readonly alive: boolean
}

interface SeerResult {
  readonly day: number
  readonly target: PlayerId
  readonly isWolf: boolean
}

interface GuardSave {
  readonly day: number
  readonly target: PlayerId
}

/** Full secret state. Only the engine and the reveal screen may read it. */
export interface GameState {
  readonly mode: Mode
  readonly players: readonly Player[]
  readonly friends: readonly FriendPair[]
  readonly day: number
  readonly phase: Phase
  readonly events: readonly PublicEvent[]
  readonly seerResults: readonly SeerResult[]
  readonly lastGuard: PlayerId | null
  readonly guardSave: GuardSave | null
  /** Whom the wolves went for on the latest night, dead or not. */
  readonly lastAttack: PlayerId | null
  readonly winner: Winner | null
}

export interface NightActions {
  readonly kill: PlayerId
  readonly guard?: PlayerId
  readonly inspect?: PlayerId
}

interface PublicPlayer {
  readonly id: PlayerId
  readonly name: string
  readonly alive: boolean
}

/** What the audience and the solver see. */
export interface PublicGame {
  readonly mode: Mode
  readonly players: readonly PublicPlayer[]
  readonly friends: readonly FriendPair[]
  readonly events: readonly PublicEvent[]
}

/** What one character brain sees. */
export interface PlayerView extends PublicGame {
  readonly self: PlayerId
  readonly role: Role
  readonly day: number
  readonly phase: Phase
  /** The other wolves, dead or alive. Only wolves see this. */
  readonly pack?: readonly PlayerId[]
  /** Whom the pack went for last night, dead or not. Only wolves see this. */
  readonly lastAttack?: PlayerId | null
  readonly seerResults?: readonly SeerResult[]
  readonly bodyguard?: { readonly lastGuard: PlayerId | null; readonly save: GuardSave | null }
}
