import type { Difficulty, Role } from '../engine/types.ts'
import type { Notes } from './Notebook.tsx'

/** Where the viewer is in an unanswered game. Holds only what they typed and the name of the game. */
export interface SavedGame {
  readonly seed: string
  readonly difficulty: Difficulty
  readonly count: number
  readonly notes: Notes
}

/** Change the number whenever old codes start to give different games. */
const KEY = 'watched-game-2'
const DIFFICULTIES: readonly unknown[] = ['easy', 'normal', 'hard'] satisfies Difficulty[]
const GUESSES: readonly unknown[] = [null, 'wolf', 'seer', 'bodyguard', 'jester', 'villager'] satisfies (Role | null)[]

const isListOf8 = (value: unknown, accepts: (item: unknown) => boolean) =>
  Array.isArray(value) && value.length === 8 && value.every(accepts)

function parse(text: string): SavedGame | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const { seed, difficulty, count, guesses, texts } = data as Record<string, unknown>
  const valid =
    typeof seed === 'string' &&
    DIFFICULTIES.includes(difficulty) &&
    Number.isInteger(count) &&
    (count as number) >= 1 &&
    isListOf8(guesses, (g) => GUESSES.includes(g)) &&
    isListOf8(texts, (t) => typeof t === 'string')
  if (!valid) return null
  return {
    seed,
    difficulty: difficulty as Difficulty,
    count: count as number,
    notes: { guesses: guesses as Notes['guesses'], texts: texts as Notes['texts'] },
  }
}

// Browsers can block storage or run out of room. The game still plays, it just cannot be resumed.
export function loadGame(): SavedGame | null {
  try {
    const text = localStorage.getItem(KEY)
    return text === null ? null : parse(text)
  } catch {
    return null
  }
}

export function saveGame({ seed, difficulty, count, notes }: SavedGame): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ seed, difficulty, count, ...notes }))
  } catch {
    return
  }
}

export function clearGame(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    return
  }
}
