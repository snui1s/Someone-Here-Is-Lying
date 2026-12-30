import type { PlayerId, Reason, SpeechIntent } from '../engine/types.ts'
import { reliesOn, settles, speaksFor, type Facts, type Said } from './facts.ts'

/*
 * Ways to try somebody out in front of everyone. Words put in their mouth, which anybody can check against the
 * talk, and a choice between two names, which only counts once a vote has shown what one of the two was.
 */

/** `whom` was told that they had stood by `about`, which they never did. */
export interface Misquote {
  readonly by: PlayerId
  readonly whom: PlayerId
  readonly about: PlayerId
  readonly day: number
  /** Position in the talk. */
  readonly at: number
  /** Went along with it, or put it right. Null while they have done neither. */
  readonly answer: 'along' | 'corrected' | null
}

const isAnswerTo = (intent: SpeechIntent, by: PlayerId) => (intent.type === 'deny' && intent.accuser === by) || (intent.type === 'question' && intent.target === by && intent.reason.kind === 'made_up')

export const misquotesIn = (said: readonly Said[]): Misquote[] =>
  said.flatMap(({ day, speaker: by, intent }, at): Misquote[] => {
    if (intent.type !== 'question' || intent.reason.kind !== 'misquote') return []
    const whom = intent.target
    const reply = said.slice(at + 1).find((s) => s.day === day && s.speaker === whom && isAnswerTo(s.intent, by))?.intent
    return [{ by, whom, about: intent.reason.about, day, at, answer: reply === undefined ? null : reply.type === 'deny' && reply.stung ? 'along' : 'corrected' }]
  })

/** `whom` was asked which of two names should go. */
export interface Choice {
  readonly by: PlayerId
  readonly whom: PlayerId
  readonly names: readonly [PlayerId, PlayerId]
  readonly day: number
  readonly at: number
  /** The name they gave, or null when they would not say. */
  readonly pick: PlayerId | null
}

export const choicesIn = (said: readonly Said[]): Choice[] =>
  said.flatMap(({ day, speaker: by, intent }, at): Choice[] => {
    if (intent.type !== 'question' || intent.reason.kind !== 'choose') return []
    const { one, other } = intent.reason
    const reply = said.slice(at + 1).find((s) => s.day === day && s.speaker === intent.target && s.intent.type === 'accuse' && s.intent.reason.kind === 'chose' && s.intent.reason.by === by)?.intent
    return [{ by, whom: intent.target, names: [one, other], day, at, pick: reply?.type === 'accuse' ? reply.target : null }]
  })

/** `whom` was asked what they make of `about`. */
export interface Sounding {
  readonly by: PlayerId
  readonly whom: PlayerId
  readonly about: PlayerId
  readonly day: number
  readonly at: number
  /** Spoke up for them, went after them, or had nothing to say. Null while they have not answered. */
  readonly answer: 'for' | 'against' | 'nothing' | null
}

export const soundingsIn = (said: readonly Said[]): Sounding[] =>
  said.flatMap(({ day, speaker: by, intent }, at): Sounding[] => {
    if (intent.type !== 'question' || intent.reason.kind !== 'sounding') return []
    const { about } = intent.reason
    const reply = said.slice(at + 1).find((s) => s.day === day && s.speaker === intent.target && settles(s.intent, by))?.intent
    const answer = reply === undefined ? null : speaksFor(reply, about) ? 'for' : reply.type === 'accuse' && reply.target === about ? 'against' : 'nothing'
    return [{ by, whom: intent.target, about, day, at, answer }]
  })

/** `whom`, who says they saved somebody, was asked how they came to do so. */
export interface Bait {
  readonly by: PlayerId
  readonly whom: PlayerId
  readonly day: number
  readonly at: number
}
export const baitsIn = (said: readonly Said[]): Bait[] => said.flatMap(({ day, speaker: by, intent }, at) => (intent.type === 'question' && intent.reason.kind === 'how_saved' ? [{ by, whom: intent.target, day, at }] : []))

const TRIES: readonly Reason['kind'][] = ['misquote', 'choose', 'sounding', 'how_saved']
/** Whoever has already tried somebody out today. */
export const triedOn = (said: readonly Said[], day: number): boolean => said.some((s) => s.day === day && s.intent.type === 'question' && TRIES.includes(s.intent.reason.kind))

/** Whether this player has ever said a word for that one, or gone by theirs. */
export const everStoodBy = (facts: Facts, id: PlayerId, about: PlayerId): boolean => facts.said.some((s) => s.speaker === id && (speaksFor(s.intent, about) || reliesOn(s.intent, about)))
