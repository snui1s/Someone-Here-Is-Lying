import type { PlayerId, Role } from '../engine/types.ts'

/** What the viewer has written down about each player. */
export interface Notes {
  readonly guesses: readonly (Role | null)[]
  readonly texts: readonly string[]
}

const replace = <T,>(list: readonly T[], index: number, value: T) => list.map((old, i) => (i === index ? value : old))

export const withGuess = (notes: Notes, id: PlayerId, role: Role | null): Notes => ({ ...notes, guesses: replace(notes.guesses, id, role) })
export const withText = (notes: Notes, id: PlayerId, text: string): Notes => ({ ...notes, texts: replace(notes.texts, id, text) })
