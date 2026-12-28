import { describe, expect, it } from 'vitest'
import { SHARP } from '../brain/personality.ts'
import { clashesBetween } from '../brain/rival.ts'
import { isWolf } from '../engine/game.ts'
import { playGame } from '../sim/play.ts'
import { feudOf } from './duel.ts'

const all = (['normal', 'hard'] as const).flatMap((level) => Array.from({ length: 80 }, (_, i) => playGame(`feud${i}`, level))).map((game) => ({ game, feud: feudOf(game) }))
const found = all.flatMap(({ game, feud }) => (feud ? [{ game, feud }] : []))

describe('the two who would not let go of each other', () => {
  it('are there in a good part of the games, though not in all, and never on easy', () => {
    expect(found.length / all.length).toBeGreaterThan(0.15)
    expect(found.length / all.length).toBeLessThan(0.6)
    for (let i = 0; i < 30; i++) expect(feudOf(playGame(`feud${i}`, 'easy'))).toBeNull()
  })

  it('went at each other on more than one day, and one of them at least has the wits to keep count', () => {
    for (const { game, feud } of found) {
      const [a, b] = feud.pair
      expect(new Set(feud.clashes.map((clash) => clash.day)).size).toBeGreaterThan(1)
      expect(Math.max(game.personalities[a]!.wit, game.personalities[b]!.wit)).toBeGreaterThanOrEqual(SHARP)
      expect(isWolf(game.state.players[a]!.role) && isWolf(game.state.players[b]!.role)).toBe(false)
      for (const { by, on } of feud.clashes) expect([by, on].sort()).toEqual([a, b].sort())
    }
  })

  it('did all of it for everyone to hear', () => {
    for (const { game, feud } of found) {
      const said = game.state.events.flatMap((e) => (e.type === 'speech' && e.intent.type !== 'react' ? [e] : []))
      expect(feud.clashes).toEqual(clashesBetween(said, ...feud.pair, game.state.day + 1))
      expect(feud.clashes.map((clash) => clash.day)).toEqual(feud.clashes.map((clash) => clash.day).sort((x, y) => x - y))
    }
  })
})
