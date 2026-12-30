import { describe, expect, it } from 'vitest'
import { isWolf } from '../engine/game.ts'
import { playGame } from '../sim/play.ts'
import { duelsOf } from './duel.ts'

const all = (['normal', 'hard'] as const).flatMap((level) => Array.from({ length: 150 }, (_, i) => playGame(`duel${i}`, level))).map((game) => ({ game, duels: duelsOf(game) }))
const found = all.flatMap(({ game, duels }) => duels.map((duel) => ({ game, duel })))
const roleOf = (game: (typeof all)[number]['game'], id: number) => game.state.players[id]!.role

describe('the war of wits, told afterwards', () => {
  it('has something of every kind to tell, and nothing on easy', () => {
    expect(new Set(found.map(({ duel }) => duel.kind))).toEqual(new Set(['withheld', 'floated', 'saved', 'cops']))
    for (let i = 0; i < 60; i++) expect(duelsOf(playGame(`duel${i}`, 'easy'))).toEqual([])
  })

  it('starts with whoever laid the trap, and says so when something came later', () => {
    for (const { game, duel } of found) {
      const first = duel.beats[duel.kind === 'cops' ? 1 : 0]!
      expect(first).toMatchObject({ player: duel.by, move: 'set' })
      for (const beat of duel.beats) {
        const at = game.lines.findIndex((l) => l.day === (beat.when?.day ?? duel.day) && l.speaker === beat.player && l.text === beat.text)
        expect(at, beat.text).toBeGreaterThanOrEqual(0)
        expect(beat.thought.length).toBeGreaterThan(0)
      }
    }
  })

  it('counts everyone who jumped, planned or not', () => {
    const jumps = found.flatMap(({ duel }) => duel.beats.filter((b) => b.move === 'bite'))
    expect(jumps.length).toBeGreaterThan(40)
    for (const { duel } of found) if (duel.ending.how === 'sprung') expect(duel.beats.some((b) => b.move === 'bite' && b.player === (duel.ending.how === 'sprung' ? duel.ending.target : null))).toBe(true)
  })

  it('ends with the truth', () => {
    const sprung = found.flatMap(({ game, duel }) => (duel.ending.how === 'sprung' ? [{ game, duel, ending: duel.ending }] : []))
    expect(sprung.length).toBeGreaterThan(25)
    for (const { game, duel, ending } of sprung) {
      expect(ending.wolf).toBe(isWolf(roleOf(game, ending.target)))
      const vote = game.state.events.find((e) => e.type === 'vote' && e.day === duel.day)
      expect(ending.out).toBe(vote?.type === 'vote' && vote.eliminated === ending.target)
    }
    expect(new Set(sprung.map(({ ending }) => ending.wolf))).toEqual(new Set([true, false]))
  })

  it('shows two wolves on opposite sides of one victim', () => {
    for (const { game, duel } of found.filter((f) => f.duel.kind === 'cops')) {
      const [bad, good] = duel.beats
      expect(isWolf(roleOf(game, bad!.player)) && isWolf(roleOf(game, good!.player))).toBe(true)
      expect(isWolf(roleOf(game, duel.about!))).toBe(false)
    }
  })
})
