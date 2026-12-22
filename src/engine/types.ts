/** The cub is a wolf in every way, and takes someone along when it is voted out. */
export type Role = 'wolf' | 'cub' | 'seer' | 'bodyguard' | 'jester' | 'villager'
export type Difficulty = 'easy' | 'normal' | 'hard'
export type Mode = Difficulty
type Phase = 'intro' | 'night' | 'discussion' | 'vote' | 'drag' | 'over'
export type Winner = 'wolf' | 'village' | 'jester'
export type PlayerId = number

export interface Vote {
  readonly voter: PlayerId
  readonly target: PlayerId
}

/** Why a speaker says something about `target`. Every kind cites public facts only. */
export type Reason =
  | { readonly kind: 'gut' }
  | { readonly kind: 'quiet' }
  | { readonly kind: 'voted_for'; readonly day: number; readonly against: PlayerId }
  | { readonly kind: 'voted_me'; readonly day: number }
  | { readonly kind: 'accused_me'; readonly day: number }
  | { readonly kind: 'victim_suspected'; readonly day: number; readonly victim: PlayerId }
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
  | { readonly kind: 'false_claim'; readonly about: PlayerId }

/** Roles people say out loud that they hold, true or not. */
export type ClaimedRole = Exclude<Role, 'wolf'>

/** What a speaker means. It never says whether the content is true. */
export type SpeechIntent =
  /** Before the first night. Null keeps the role to oneself. */
  | { readonly type: 'introduce'; readonly role: ClaimedRole | null }
  | { readonly type: 'accuse'; readonly target: PlayerId; readonly reason: Reason }
  | { readonly type: 'question'; readonly target: PlayerId; readonly reason: Reason }
  | { readonly type: 'defend'; readonly target: PlayerId; readonly reason: Reason }
  /** `also` holds others who said something against the speaker and are answered in the same breath. */
  | { readonly type: 'deny'; readonly accuser: PlayerId | null; readonly also?: readonly PlayerId[] }
  | { readonly type: 'claim_role'; readonly role: ClaimedRole }
  | { readonly type: 'claim_result'; readonly night: number; readonly target: PlayerId; readonly isWolf: boolean }
  | { readonly type: 'claim_guard'; readonly night: number; readonly target: PlayerId }
  | { readonly type: 'remark' }
  /** Not satisfied with the answer to an earlier attack. */
  | { readonly type: 'press'; readonly target: PlayerId; readonly reason: Reason }
  /** Satisfied with it. */
  | { readonly type: 'accept'; readonly target: PlayerId }
  /** Claims to be the cub, and names who will die with it. True or not. */
  | { readonly type: 'threaten'; readonly target: PlayerId }
  /** Takes a side in someone else's quarrel. */
  | { readonly type: 'side'; readonly with: PlayerId; readonly against: PlayerId }
  /** Does not believe the role someone claimed. */
  | { readonly type: 'dispute'; readonly target: PlayerId; readonly role: ClaimedRole }
  /** A vote declared out loud. `from` is the earlier choice when it is a change of mind. */
  | { readonly type: 'vote'; readonly target: PlayerId; readonly reason: Reason; readonly from: PlayerId | null }

/**
 * Day 0 has introductions and a chat. Every later day has two rounds where everyone speaks, an open argument, one declared vote each, an argument
 * about those votes, then a last chance to change.
 */
export type Round = 'intro' | 'chat' | 1 | 2 | 'clash' | 'ballot' | 'rebuttal' | 'recount'

export type PublicEvent =
  | { readonly type: 'speech'; readonly day: number; readonly round: Round; readonly speaker: PlayerId; readonly intent: SpeechIntent }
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
  readonly day: number
  readonly phase: Phase
  readonly events: readonly PublicEvent[]
  readonly seerResults: readonly SeerResult[]
  readonly lastGuard: PlayerId | null
  readonly guardSave: GuardSave | null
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
  readonly seerResults?: readonly SeerResult[]
  readonly bodyguard?: { readonly lastGuard: PlayerId | null; readonly save: GuardSave | null }
}
