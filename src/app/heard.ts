import type { FeedItem } from './session.ts'
import type { Effect } from './sound.ts'

/** The question marks come up a moment after the line they belong to. */
const DOUBT_AFTER = 0.35

/** What is heard when this comes up in the chat, and how many seconds later. */
export function heardWith(item: FeedItem): readonly (readonly [Effect, number])[] {
  switch (item.kind) {
    case 'speech':
      return [[item.vote === null ? 'message' : 'vote', 0], ...(item.doubts ? [['doubt', DOUBT_AFTER] as const] : [])]
    case 'whisper':
      return [['message', 0]]
    case 'dawn':
      return item.died === null ? [] : [['gone', 0]]
    case 'vote':
      return item.eliminated === null ? [] : [['gone', 0]]
    case 'drag':
      return [['gone', 0]]
    case 'meeting':
    case 'over':
      return []
  }
}
