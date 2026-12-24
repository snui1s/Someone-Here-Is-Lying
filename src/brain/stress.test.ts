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
  it('rises over the days and reaches both calm and boiling', () => {
    const byDay = new Map<number, number[]>()
    for (let i = 0; i < 300; i++) for (const t of playGame(`stress${i}`, 'normal').thoughts) {
      if (t.kind === 'speech') byDay.set(t.day, [...(byDay.get(t.day) ?? []), t.stress])
    }
    const mean = (day: number) => byDay.get(day)!.reduce((a, b) => a + b, 0) / byDay.get(day)!.length
    expect(mean(2)).toBeGreaterThan(mean(1) + 0.05)
    expect(mean(3)).toBeGreaterThan(mean(2) + 0.03)
    const all = [...byDay.values()].flat()
    expect(all.filter((s) => s < 0.35).length / all.length).toBeGreaterThan(0.25)
    expect(all.filter((s) => s > 0.65).length / all.length).toBeGreaterThan(0.1)
  })
})
