import { describe, expect, it } from 'vitest'
import { isWolf } from '../engine/game.ts'
import type { PlayerId } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { duelsOf } from './duel.ts'
import { plansOf } from './plan.ts'

const found = (['normal', 'hard'] as const).flatMap((level) => Array.from({ length: 200 }, (_, i) => playGame(`tale${i}`, level))).flatMap((game) => plansOf(game).map((plan) => ({ game, plan })))
const of = (kind: string) => found.filter(({ plan }) => plan.kind === kind)
type Game = (typeof found)[number]['game']
const outOn = ({ state }: Game, day: number) => state.events.flatMap((e) => (e.type === 'vote' && e.day === day ? [e.eliminated] : []))[0]
const diedOn = ({ state }: Game, day: number) => state.events.flatMap((e) => (e.type === 'dawn' && e.day === day ? [e.died] : []))[0]
const wolf = ({ state }: Game, id: PlayerId) => isWolf(state.players[id]!.role)

describe('plans over two days, told afterwards', () => {
  it('has some of both to tell, and none on easy', () => {
    expect(of('framed').length).toBeGreaterThan(20)
    expect(of('word').length).toBeGreaterThan(30)
    for (let i = 0; i < 40; i++) expect(plansOf(playGame(`tale${i}`, 'easy'))).toEqual([])
  })

  it('shows every line with the thought behind it, on the day it was said', () => {
    for (const { game, plan } of found) for (const { player, text, thought, when, move } of plan.beats) {
      expect(thought.length).toBeGreaterThan(0)
      if (!when) throw new Error('a plan over two days says when')
      if (when.atNight) expect(game.thoughts.some((t) => t.kind === 'kill' && t.day === when.day && t.player === player && t.text === thought)).toBe(true)
      else expect(game.lines.some((l) => l.day === when.day && l.speaker === player && l.text === text), text).toBe(true)
      if (move === 'push') expect(wolf(game, player)).toBe(true)
    }
  })

  it('tells a framed kill from what gave the idea to what came of it', () => {
    for (const { game, plan } of of('framed')) {
      const [spark, kill, ...rest] = plan.beats
      if (plan.ending.how !== 'blamed' || plan.about === null) throw new Error('a framed kill has a victim and someone to blame')
      expect(spark).toMatchObject({ move: 'spark', player: plan.ending.victim, when: { day: plan.day - 1, atNight: false } })
      expect(kill).toMatchObject({ move: 'set', player: plan.by, when: { day: plan.day, atNight: true } })
      expect(rest.some((b) => b.move === 'push' || b.move === 'follow')).toBe(true)
      expect(wolf(game, plan.by)).toBe(true)
      expect(wolf(game, plan.about)).toBe(false)
      expect(diedOn(game, plan.day)).toBe(plan.ending.victim)
      expect(plan.ending.out).toBe(outOn(game, plan.day) === plan.about)
    }
    expect(new Set(of('framed').map(({ plan }) => plan.ending.how === 'blamed' && plan.ending.out))).toEqual(new Set([true, false]))
    expect(of('framed').some(({ plan }) => plan.beats.some((b) => b.move === 'smell'))).toBe(true)
  })

  it('tells what became of whoever left a word, and whether the name was right', () => {
    for (const { game, plan } of of('word')) {
      if (plan.ending.how !== 'heeded' || plan.about === null) throw new Error('a word names somebody')
      expect(plan.beats[0]).toMatchObject({ move: 'set', player: plan.by, when: { day: plan.day, atNight: false } })
      expect(plan.ending.wolf).toBe(wolf(game, plan.about))
      if (plan.ending.died !== null) expect(plan.ending.died).toBe(diedOn(game, plan.day + 1) === plan.by)
      if (plan.ending.out !== null) expect(plan.ending.out).toBe(outOn(game, plan.day + 1) === plan.about)
      if (plan.ending.died === null) expect(plan.beats).toHaveLength(1)
    }
    expect(new Set(of('word').map(({ plan }) => plan.ending.how === 'heeded' && plan.ending.died))).toEqual(new Set([true, false, null]))
  })

  it('tells the same thing only once', () => {
    for (const { game, plan } of of('word')) {
      const same = plansOf(game).filter((other) => other.kind === 'framed' && other.ending.how === 'blamed' && other.ending.victim === plan.by && other.day === plan.day + 1)
      expect(same).toEqual([])
      expect(duelsOf(game).some((duel) => duel.beats.some((b) => b.text === plan.beats[0]!.text))).toBe(false)
    }
  })
})
