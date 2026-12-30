import { describe, expect, it } from 'vitest'
import type { PublicEvent, PublicGame, SpeechIntent } from '../engine/types.ts'
import { NAMES } from '../engine/game.ts'
import { playGame } from '../sim/play.ts'
import type { Personality } from './personality.ts'
import { stressOf } from './stress.ts'

const calm: Personality = { boldness: 0.5, paranoia: 0.5, talkative: 0.5, deceit: 0.5, wit: 0.5, temper: 1, quirk: 0.5 }
const said = (speaker: number, intent: SpeechIntent, day = 1): PublicEvent => ({ type: 'speech', day, round: 1, speaker, intent })
const dawn = (day: number, died: number | null): PublicEvent => ({ type: 'dawn', day, died })
const accuse = (target: number): SpeechIntent => ({ type: 'accuse', target, reason: { kind: 'gut' } })
const game = (events: PublicEvent[]): PublicGame => {
  const gone = events.flatMap((e) => (e.type === 'dawn' ? [e.died] : e.type === 'vote' ? [e.eliminated] : []))
  return { mode: 'normal', friends: [], events, players: NAMES.slice(0, 8).map((name, id) => ({ id, name, alive: !gone.includes(id) })) }
}
const stress = (events: PublicEvent[], p = calm, id = 0) => stressOf(game(events), id, p)

describe('stress', () => {
  it('climbs with every accusation and stays between 0 and 1', () => {
    const start = stress([dawn(1, 7)])
    const once = stress([dawn(1, 7), said(1, accuse(0))])
    const thrice = stress([dawn(1, 7), said(1, accuse(0)), said(2, accuse(0)), said(3, accuse(0))])
    expect(once).toBeGreaterThan(start)
    expect(thrice).toBeGreaterThan(once)
    const swarm = stress([dawn(1, 7), ...Array.from({ length: 60 }, (_, i) => said(1 + (i % 6), accuse(0)))])
    expect(swarm).toBeLessThanOrEqual(1)
    expect(stress([])).toBeGreaterThanOrEqual(0)
  })

  it('ignores accusations against others', () => {
    expect(stress([dawn(1, 7), said(1, accuse(2))])).toBe(stress([dawn(1, 7), said(1, { type: 'remark' })]))
  })

  it('eases when someone stands up for the character, and only partly overnight', () => {
    const hot = [dawn(1, 7), said(1, accuse(0)), said(2, accuse(0)), said(3, accuse(0))]
    expect(stress([...hot, said(4, { type: 'defend', target: 0, reason: { kind: 'gut' } })])).toBeLessThan(stress(hot))
    expect(stress([...hot, dawn(2, 6)])).toBeGreaterThan(stress([dawn(1, 7), dawn(2, 6)]))
  })

  it('takes being pressed on harder than a question, and easier than a charge', () => {
    const [asked, pressed, charged] = (['question', 'press', 'accuse'] as const).map((type) => stress([said(1, { type, target: 0, reason: { kind: 'hid_role' } })]))
    expect(pressed!).toBeGreaterThan(asked! + 0.02)
    expect(charged!).toBeGreaterThan(pressed! + 0.03)
  })

  it('wears off while people talk about something else, down to the weight of who is gone', () => {
    const chatter = (lines: number) => Array.from({ length: lines }, (_, i) => said(1 + (i % 6), accuse(((i + 1) % 6) + 1)))
    const hot = [dawn(1, 7), said(1, accuse(0)), said(2, accuse(0)), said(3, accuse(0))]
    const levels = [0, 5, 15, 30, 200].map((lines) => stress([...hot, ...chatter(lines)]))
    expect(levels).toEqual([...levels].sort((a, b) => b - a))
    expect(new Set(levels).size).toBe(levels.length)
    const quiet = stress([dawn(1, 7)])
    expect(levels[2]! - quiet).toBeLessThan((levels[0]! - quiet) * 0.6)
    expect(levels.at(-1)).toBeCloseTo(quiet, 2)
    // Whoever is gone stays gone.
    expect(stress([dawn(1, 7), ...chatter(200)])).toBe(quiet)
    // Someone a friend has already calmed does not get worse for being left alone.
    const eased = [dawn(1, 7), said(1, { type: 'defend', target: 0, reason: { kind: 'gut' } })]
    expect(stress([...eased, ...chatter(30)])).toBe(stress(eased))
    // One's own words do not calm anybody down.
    expect(stress([...hot, said(0, { type: 'remark' })])).toBe(levels[0])
  })

  it('climbs as fewer players are left', () => {
    const days = [stress([dawn(1, 7)]), stress([dawn(1, 7), dawn(2, 6)]), stress([dawn(1, 7), dawn(2, 6), dawn(3, 5)]), stress([dawn(1, 7), dawn(2, 6), dawn(3, 5), dawn(4, 4)])]
    expect(days).toEqual([...days].sort((a, b) => a - b))
    expect(new Set(days).size).toBe(days.length)
  })

  it('jumps when someone who claimed to be the seer dies', () => {
    const claim = said(6, { type: 'claim_result', night: 1, target: 2, isWolf: false })
    expect(stress([dawn(1, 7), claim, dawn(2, 6)])).toBeGreaterThan(stress([dawn(1, 7), claim, dawn(2, 5)]) + 0.05)
  })

  it('hits a paranoid character harder than a bold one', () => {
    const events = [dawn(1, 7), said(1, accuse(0)), said(2, accuse(0))]
    expect(stress(events, { ...calm, paranoia: 1, boldness: 0 })).toBeGreaterThan(stress(events, { ...calm, paranoia: 0, boldness: 1 }))
  })
})

describe('reaching 100 percent', () => {
  const swarm = [dawn(1, 7), ...Array.from({ length: 40 }, (_, i) => said(1 + (i % 6), accuse(0)))]
  const outburst: SpeechIntent = { type: 'snap', target: 1, blurt: null }

  it('takes words, and stays there however kind people are', () => {
    expect(stress(swarm)).toBe(1)
    expect(stress([...swarm, said(2, { type: 'defend', target: 0, reason: { kind: 'gut' } })])).toBe(1)
    const deaths = Array.from({ length: 6 }, (_, i) => dawn(i + 1, 7 - i))
    expect(stress(deaths, { ...calm, paranoia: 1, boldness: 0 })).toBeLessThan(1)
  })

  it('passes overnight', () => {
    expect(stress([...swarm, said(0, outburst), dawn(2, null)])).toBe(0.5)
  })

  it('rattles everyone who had to watch', () => {
    const quiet = [dawn(1, 7), said(3, { type: 'remark' })]
    const loud = [dawn(1, 7), said(3, outburst)]
    expect(stress(loud)).toBeGreaterThan(stress(quiet))
    expect(stress(loud, calm, 1)).toBeGreaterThan(stress(loud))
  })
})

describe('stress in real games', () => {
  // 300 games take a slow machine longer than one test may run, so they are played a hundred at a time and judged together.
  const PARTS = [0, 100, 200]
  const played = new Map<number, { day: number; stress: number }[]>()
  const speeches = (from: number) => {
    const known = played.get(from)
    if (known) return known
    const found = Array.from({ length: 100 }, (_, i) => playGame(`stress${from + i}`, 'normal').thoughts.filter((t) => t.kind === 'speech')).flat()
    played.set(from, found)
    return found
  }

  it.each(PARTS)('has speeches to measure in the hundred games from %i', (from) => {
    expect(speeches(from).length).toBeGreaterThan(0)
  })

  it('rises over the days and reaches both calm and boiling', () => {
    const spoken = PARTS.flatMap(speeches)
    const mean = (day: number) => {
      const that = spoken.filter((t) => t.day === day)
      return that.reduce((sum, t) => sum + t.stress, 0) / that.length
    }
    expect(mean(2)).toBeGreaterThan(mean(1) + 0.05)
    expect(mean(3)).toBeGreaterThan(mean(2) + 0.03)
    const all = spoken.map((t) => t.stress)
    expect(all.filter((s) => s < 0.35).length / all.length).toBeGreaterThan(0.25)
    expect(all.filter((s) => s > 0.65).length / all.length).toBeGreaterThan(0.06)
  })

  it('goes down within a day as well as up', () => {
    let up = 0
    let down = 0
    for (let i = 0; i < 100; i++) {
      const last = new Map<string, number>()
      for (const { kind, day, player, stress: now } of playGame(`calm${i}`, 'normal').thoughts) {
        if (kind !== 'speech' && kind !== 'vote') continue
        const before = last.get(`${day}:${player}`)
        if (before !== undefined && now > before + 0.02) up++
        if (before !== undefined && now < before - 0.02) down++
        last.set(`${day}:${player}`, now)
      }
    }
    expect(down / up).toBeGreaterThan(0.25)
  })
})
