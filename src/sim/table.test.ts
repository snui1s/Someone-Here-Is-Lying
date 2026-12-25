import { describe, expect, it } from 'vitest'
import { strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { stressOf } from '../brain/stress.ts'
import { MOODS, tableMoodOf, type TableMood } from '../brain/table.ts'
import { isNews } from '../brain/thread.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { PublicEvent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const seeds = Array.from({ length: 300 }, (_, i) => `table${i}`)
const games = seeds.map((seed) => ({ mood: tableMoodOf(seed), game: playGame(seed, 'normal') }))
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech')
const average = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / list.length
const inMood = (mood: TableMood, measure: (g: PlayedGame) => number) => average(games.filter((g) => g.mood === mood).map((g) => measure(g.game)))

describe('the mood of the table', () => {
  it('comes in every kind about equally often', () => {
    const drawn = Array.from({ length: 2000 }, (_, i) => tableMoodOf(`any${i}`))
    for (const mood of MOODS) expect(drawn.filter((m) => m === mood).length / drawn.length, mood).toBeCloseTo(1 / MOODS.length, 1)
  })

  it('makes for evenings that go differently', () => {
    const snaps = (g: PlayedGame) => speeches(g).filter((s) => s.intent.type === 'snap').length
    const firstDay = (g: PlayedGame) => speeches(g).filter((s) => s.day === 1).length
    const tension = (g: PlayedGame) => average(g.thoughts.filter((t) => t.day === 1 && t.kind === 'speech').map((t) => t.stress))
    expect(inMood('hot', snaps)).toBeGreaterThan(inMood('mellow', snaps) + 1)
    expect(inMood('hot', firstDay)).toBeGreaterThan(inMood('wary', firstDay) + 5)
    expect(inMood('hot', tension)).toBeGreaterThan(inMood('mellow', tension) * 1.5)
  })

  it('leaves people at one table different from each other', () => {
    for (const seed of seeds.slice(0, 100)) {
      const bold = createPersonalities(seed, 'normal').map((p) => p.boldness)
      expect(Math.max(...bold) - Math.min(...bold)).toBeGreaterThan(0.2)
    }
  })
})

describe('a word thrown in', () => {
  const reactions = games.flatMap(({ game }) => speeches(game).flatMap((s, at, all) => (s.intent.type === 'react' ? [{ game, s, intent: s.intent, before: all[at - 1], today: all.slice(0, at).filter((x) => x.day === s.day) }] : [])))

  it('about the night opens every day, and never comes from the friend of whoever died', () => {
    for (const { game } of games) {
      for (const dawn of game.state.events) {
        if (dawn.type !== 'dawn') continue
        const first = speeches(game).find((s) => s.day === dawn.day)
        if (!first) continue
        expect(first.intent).toEqual({ type: 'react', what: dawn.died === null ? 'nobody_died' : 'died', to: null })
        expect(game.state.friends.some((pair) => pair.includes(first.speaker) && pair.some((id) => id === dawn.died))).toBe(false)
      }
    }
  })

  it('comes right after what it is about, from someone it was not aimed at', () => {
    let gasps = 0
    let jokes = 0
    for (const { game, s, intent, before, today } of reactions) {
      if (intent.to === null) continue
      expect(before!.speaker).toBe(intent.to)
      expect(s.speaker).not.toBe(intent.to)
      expect(strikes(before!.intent, s.speaker)).toBe(false)
      if (intent.what === 'news') {
        gasps++
        expect(isNews(before!.intent)).toBe(true)
        continue
      }
      jokes++
      expect(game.state.friends.some((pair) => pair.includes(s.speaker) && pair.includes(before!.speaker))).toBe(true)
      expect(today.some((x) => (x.speaker === s.speaker && strikes(x.intent, before!.speaker)) || (x.speaker === before!.speaker && strikes(x.intent, s.speaker)))).toBe(false)
    }
    expect(gasps).toBeGreaterThan(100)
    expect(jokes).toBeGreaterThan(10)
  })

  it('stays rare: two in the morning and three more a day at most, and nobody speaks right after their own', () => {
    for (const { game } of games) {
      const all = speeches(game)
      for (const day of new Set(all.map((s) => s.day))) {
        const words = all.flatMap((s) => (s.day === day && s.intent.type === 'react' ? [s.intent] : []))
        expect(words.filter((w) => w.to === null).length).toBeLessThanOrEqual(2)
        expect(words.filter((w) => w.to !== null).length).toBeLessThanOrEqual(3)
      }
      all.forEach((s, i) => {
        if (s.intent.type === 'react' && all[i + 1]?.round === s.round) expect(all[i + 1]!.speaker).not.toBe(s.speaker)
      })
    }
  })

  it('says nothing about who anyone is', () => {
    const wolves = reactions.filter(({ game, s }) => isWolf(game.state.players[s.speaker]!.role)).length / reactions.length
    const lines = games.flatMap(({ game }) => speeches(game).flatMap((s) => (s.day > 0 && s.intent.type !== 'react' ? [isWolf(game.state.players[s.speaker]!.role)] : [])))
    // Over 900 games: 22.8% of the words thrown in, and 23.2% of all the others.
    expect(Math.abs(wolves - lines.filter(Boolean).length / lines.length)).toBeLessThan(0.05)
  })

  it('leaves everyone as calm as they were', () => {
    for (const { game } of games.slice(0, 40)) {
      const shown = publicGame(game.state)
      const silent = { ...shown, events: shown.events.filter((e) => e.type !== 'speech' || e.intent.type !== 'react') }
      for (const { id } of shown.players) expect(stressOf(silent, id, game.personalities[id]!)).toBe(stressOf(shown, id, game.personalities[id]!))
    }
  })
})
