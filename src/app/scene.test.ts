import { describe, expect, it } from 'vitest'
import { sceneAhead, scenesOf } from './scene.ts'
import { openCase } from './session.ts'

const played = (['easy', 'normal', 'hard'] as const).flatMap((level) =>
  ['one', 'two', 'three', 'four'].map((seed) => {
    const opened = openCase(seed, level)
    if (!opened.found) throw new Error('expected a game')
    const { feed, players } = opened.session
    return { feed, players, scenes: scenesOf(feed, players.length) }
  }),
)

describe('the scenes of a game', () => {
  it('burns somebody on the way into every night but the first', () => {
    for (const { feed, scenes } of played) {
      const nights = feed.flatMap((item, index) => (item.kind === 'whisper' && feed[index - 1]?.kind !== 'whisper' ? [index + 1] : []))
      const [first, ...later] = nights.map((at) => [scenes.get(at)?.scene.kind, feed.slice(0, at).findLast((item) => item.kind === 'vote')] as const)
      expect(first![0]).toBeUndefined()
      for (const [kind, vote] of later) expect(kind).toBe(vote!.eliminated === null ? undefined : 'vote')
    }
  })

  it('burns nobody after a tie, even if somebody was voted out the day before', () => {
    const { feed, players } = played.find(({ scenes }) => [...scenes.values()].filter(({ scene }) => scene.kind === 'vote').length > 1)!
    const second = feed.flatMap((item, index) => (item.kind === 'vote' ? [index] : []))[1]
    const tied = feed.map((item, index) => (item.kind === 'vote' && index === second ? { ...item, eliminated: null, guilty: null } : item))
    const nights = (of: typeof feed) => [...scenesOf(of, players.length)].flatMap(([at, { scene }]) => (scene.kind === 'vote' ? [at] : []))
    expect(nights(tied)).toEqual(nights(feed).filter((_, i) => i !== 1))
  })

  it('counts whoever is left and the votes that were cast, and knows when a cub took somebody along', () => {
    let dragged = 0
    for (const { feed, players, scenes } of played)
      for (const [at, { scene }] of scenes) {
        if (scene.kind !== 'vote') continue
        const before = feed.slice(0, at - 1)
        const gone = before.filter((item) => item.kind === 'drag' || (item.kind === 'dawn' && item.died !== null) || (item.kind === 'vote' && item.eliminated !== null)).length
        const vote = before.findLast((item) => item.kind === 'vote')!
        expect(scene.living).toBe(players.length - gone)
        expect(scene.votes).toBe(vote.votes.filter(({ target }) => target === vote.eliminated).length)
        expect(scene.guilty).toBe(vote.guilty)
        expect(scene.dragged).toBe(before.some((item) => item.kind === 'drag' && item.day === vote.day))
        // The drawing has room for nine around the fire.
        expect(scene.living + (scene.dragged ? 1 : 0)).toBeLessThanOrEqual(9)
        if (scene.dragged) dragged++
      }
    expect(dragged).toBeGreaterThan(0)
  })

  it('tells of a night only whether somebody died, never who', () => {
    let spared = 0
    for (const { feed, scenes } of played)
      feed.forEach((item, index) => {
        if (item.kind !== 'dawn' || feed[index - 1]?.kind !== 'whisper') return
        expect(scenes.get(index + 1)?.scene).toEqual({ kind: 'night', spared: item.died === null })
        if (item.died === null) spared++
      })
    expect(spared).toBeGreaterThan(0)
  })

  it('ends every game alike, whoever won', () => {
    for (const { feed, players, scenes } of played) expect(scenes.get(feed.length)).toEqual({ scene: { kind: 'end', seats: players.length }, again: false })
  })

  it('shows each kind in full only once', () => {
    for (const { scenes } of played)
      for (const kind of ['vote', 'night']) {
        const all = [...scenes.values()].filter(({ scene }) => scene.kind === kind)
        expect(all.map(({ again }) => again)).toEqual(all.map((_, i) => i > 0))
      }
  })

  it('is painted once the talk before it is over, and never for a turn that is further off', () => {
    for (const { feed, scenes } of played)
      for (const at of scenes.keys()) {
        expect(sceneAhead(feed, scenes, at - 1)).toBe(at)
        const talk = feed.slice(0, at - 1).findLastIndex((item) => item.kind === 'speech')
        if (talk >= 0) expect(sceneAhead(feed, scenes, talk)).toBeNull()
      }
  })
})
