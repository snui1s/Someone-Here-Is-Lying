import type { FeedItem } from './session.ts'

/** What a scene shows. It holds nothing that the chat has not said, or is about to say in the very next line. */
export type Scene =
  /** Somebody was voted out. Whoever is left stands around the fire. */
  | { readonly kind: 'vote'; readonly guilty: boolean; readonly votes: number; readonly living: number }
  /** The wolves went hunting. Who died, or who stood guard, is not part of the picture. */
  | { readonly kind: 'night'; readonly spared: boolean }

export interface Staged {
  readonly scene: Scene
  /** One of its kind has been shown before in this game. */
  readonly again: boolean
}

/**
 * The scenes of a game, by how much of the feed has been shown when each one begins. The first night
 * and the night after a tie have none, since nobody was voted out.
 */
export function scenesOf(feed: readonly FeedItem[], players: number): ReadonlyMap<number, Staged> {
  const scenes = new Map<number, Staged>()
  const seen = new Set<Scene['kind']>()
  let living = players
  let fire: { readonly guilty: boolean; readonly votes: number } | null = null
  feed.forEach((item, index) => {
    const isNight = item.kind === 'whisper'
    const wasNight = feed[index - 1]?.kind === 'whisper'
    const scene: Scene | null =
      isNight && !wasNight && fire !== null ? { kind: 'vote', ...fire, living }
      : item.kind === 'dawn' && wasNight ? { kind: 'night', spared: item.died === null }
      : null
    if (scene) {
      scenes.set(index + 1, { scene, again: seen.has(scene.kind) })
      seen.add(scene.kind)
    }
    if (item.kind === 'dawn') fire = null
    if (item.kind === 'vote' && item.eliminated !== null) fire = { guilty: item.guilty === true, votes: item.votes.filter((v) => v.target === item.eliminated).length }
    if ((item.kind === 'dawn' && item.died !== null) || (item.kind === 'vote' && item.eliminated !== null) || item.kind === 'drag') living--
  })
  return scenes
}

/** When the next scene begins, once nobody says anything more before it. Null while people are still talking. */
export function sceneAhead(feed: readonly FeedItem[], scenes: ReadonlyMap<number, Staged>, count: number): number | null {
  for (let at = count + 1; at <= feed.length; at++) {
    if (scenes.has(at)) return at
    if (feed[at - 1]!.kind === 'speech') return null
  }
  return null
}
