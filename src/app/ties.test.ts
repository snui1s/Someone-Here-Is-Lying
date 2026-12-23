import { describe, expect, it } from 'vitest'
import type { PublicEvent, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { feelingOf, strongest, tiesOf, type Tie } from './ties.ts'

const says = (speaker: number, intent: SpeechIntent, day = 1): PublicEvent => ({ type: 'speech', day, round: 1, speaker, intent })
const between = (ties: readonly Tie[], from: number, to: number) => ties.find((t) => t.from === from && t.to === to)
const accuse = (target: number): SpeechIntent => ({ type: 'accuse', target, reason: { kind: 'quiet' } })
const vouch = (target: number): SpeechIntent => ({ type: 'defend', target, reason: { kind: 'gut' } })

describe('the web of doubt and trust', () => {
  it('starts out empty', () => {
    expect(tiesOf([])).toEqual([])
  })

  it('runs one way, from whoever spoke to whomever they spoke about', () => {
    const ties = tiesOf([says(0, accuse(1)), says(2, vouch(1))])
    expect(feelingOf(between(ties, 0, 1)!)).toMatchObject({ kind: 'doubt' })
    expect(feelingOf(between(ties, 2, 1)!)).toMatchObject({ kind: 'trust' })
    expect(between(ties, 1, 0)).toBeUndefined()
  })

  it('takes both sides of a quarrel into account', () => {
    const ties = tiesOf([says(0, { type: 'side', with: 1, against: 2 })])
    expect(feelingOf(between(ties, 0, 1)!)!.kind).toBe('trust')
    expect(feelingOf(between(ties, 0, 2)!)!.kind).toBe('doubt')
  })

  it('grows with every attack, and a vote weighs more than a word', () => {
    const doubt = (...events: PublicEvent[]) => between(tiesOf(events), 0, 1)!.doubt
    expect(doubt(says(0, accuse(1)), says(0, accuse(1)))).toBeGreaterThan(doubt(says(0, accuse(1))))
    expect(doubt(says(0, { type: 'vote', target: 1, reason: { kind: 'gut' }, from: null }))).toBeGreaterThan(doubt(says(0, accuse(1))))
  })

  it('moves along when a vote does', () => {
    const vote = (target: number, from: number | null) => says(0, { type: 'vote', target, reason: { kind: 'gut' }, from })
    const ties = tiesOf([vote(1, null), vote(2, 1)])
    expect(between(ties, 0, 1)?.doubt ?? 0).toBeCloseTo(0)
    expect(between(ties, 0, 2)!.doubt).toBeGreaterThan(1)
  })

  it('fades overnight, so what people say today counts most', () => {
    const night: PublicEvent = { type: 'dawn', day: 2, died: null }
    expect(between(tiesOf([says(0, accuse(1)), night]), 0, 1)!.doubt).toBeLessThan(between(tiesOf([says(0, accuse(1))]), 0, 1)!.doubt)
    const turned = tiesOf([says(0, accuse(1)), night, says(0, vouch(1), 2)])
    expect(feelingOf(between(turned, 0, 1)!)!.kind).toBe('trust')
  })

  it('shows each living player’s strongest feelings only, and never a tie to someone who has left', () => {
    for (let i = 0; i < 20; i++) {
      const { state } = playGame(`ties${i}`, 'normal')
      const living = state.players.filter((p) => p.alive).map((p) => p.id)
      const shown = strongest(tiesOf(state.events), living)
      for (const { from, to } of shown) expect(living.includes(from) && living.includes(to)).toBe(true)
      for (const id of living) for (const kind of ['doubt', 'trust']) expect(shown.filter((t) => t.from === id && feelingOf(t)!.kind === kind).length).toBeLessThanOrEqual(1)
    }
  })

  it('knows only what everyone heard: swapping every role changes nothing', () => {
    const { state } = playGame('blind', 'normal')
    const roles = state.players.map((p) => p.role).reverse()
    const other = { ...state, players: state.players.map((p, id) => ({ ...p, role: roles[id]! })) }
    expect(tiesOf(other.events)).toEqual(tiesOf(state.events))
    expect(tiesOf.length).toBe(1)
  })
})
