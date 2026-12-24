import { describe, expect, it } from 'vitest'
import { attackedBy, mayBeSeer, readFacts, strikes } from '../brain/facts.ts'
import { putTo } from '../brain/thread.ts'
import type { Difficulty, PublicEvent, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 400 }, (_, i) => playGame(`topic${i}`, level))
  cache.set(level, known)
  return known
}
/** Everything said, apart from a gasp or a joke here and there: nobody takes those up. */
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
const mentions = (i: SpeechIntent): (number | null | undefined)[] => [
  'target' in i ? i.target : null, 'against' in i ? i.against : null, 'with' in i ? i.with : null,
  ...(i.type === 'deny' ? [i.accuser, ...(i.also ?? [])] : []),
]
const claims = (i: SpeechIntent) => i.type === 'claim_result' || i.type === 'claim_role' || i.type === 'claim_guard' || i.type === 'contest' || i.type === 'snap' || i.type === 'threaten'
/** Whether `s` is `target` dealing with what `attacker` said. */
const answers = (s: Speech, target: number, attacker: number) =>
  s.speaker === target &&
  ((s.intent.type === 'deny' && mentions(s.intent).includes(attacker)) || (s.intent.type === 'accuse' && s.intent.answers === attacker) || (s.intent.type !== 'vote' && attackedBy(s.intent) === attacker) || claims(s.intent))
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length

describe('keeping to the subject', () => {
  it.each(LEVELS)('people answer what is said against them the same day in %s', (level) => {
    const answered = games(level).flatMap((g) => {
      const all = speeches(g)
      return all.flatMap((s, i) => {
        const { intent } = s
        if ((intent.type !== 'accuse' && intent.type !== 'question') || s.day === 0) return []
        return [all.slice(i + 1).some((later) => later.day === s.day && answers(later, intent.target, s.speaker))]
      })
    })
    expect(share(answered)).toBeGreaterThan(0.9)
  })

  it.each(LEVELS)('an inspection that names a wolf stops everything else in %s', (level) => {
    const next: boolean[] = []
    const reply: boolean[] = []
    const settled: boolean[] = []
    for (const g of games(level)) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const { intent } = s
        if (intent.type !== 'claim_result' || !intent.isWolf) return
        const later = all.slice(i + 1).filter((l) => l.day === s.day && l.round !== 'ballot' && l.round !== 'recount')
        const subject = [intent.target, s.speaker]
        if (later[0]) next.push(mentions(later[0].intent).some((id) => subject.includes(id!)) || (subject.includes(later[0].speaker) && claims(later[0].intent)))
        const own = later.findIndex((l) => l.speaker === intent.target)
        if (own < 0) return
        // Whoever has just asked them about it is answered first, and the one who said it later the same day.
        const asked = own > 0 && putTo(later[own - 1]!.intent) === intent.target
        reply.push(answers(later[own]!, intent.target, asked ? later[own - 1]!.speaker : s.speaker))
        if (asked && later.length > own + 6) settled.push(later.some((l) => answers(l, intent.target, s.speaker)))
      })
    }
    expect(share(next)).toBeGreaterThan(0.9)
    expect(share(reply)).toBeGreaterThan(0.95)
    expect(settled.length).toBeGreaterThan(5)
    expect(share(settled)).toBeGreaterThan(0.9)
  })

  it.each(LEVELS)('nobody forgets overnight who was called a wolf in %s', (level) => {
    const remembered = games(level).flatMap((g) => {
      const all = speeches(g)
      return all.flatMap(({ intent, speaker, day }) => {
        if (intent.type !== 'claim_result' || !intent.isWolf) return []
        // Once the one who said it is exposed as a liar, repeating it would be the odd thing to do.
        const known = g.state.events.slice(0, g.state.events.findIndex((e) => e.type === 'dawn' && e.day === day + 1) + 1)
        if (!mayBeSeer(readFacts({ ...g.state, events: known }), speaker)) return []
        const morning = all.filter((l) => l.day === day + 1 && l.round === 1)
        if (!morning.some((l) => l.speaker === intent.target)) return []
        return [morning.some((l) => mentions(l.intent).includes(intent.target) || (l.speaker === intent.target && mentions(l.intent).includes(speaker)))]
      })
    })
    expect(share(remembered)).toBeGreaterThan(0.9)
  })

  it.each(LEVELS)('still leaves room for more than one suspect in %s', (level) => {
    const accused: number[] = []
    const split: boolean[] = []
    const agreed: boolean[] = []
    for (const g of games(level)) {
      for (const e of g.state.events) {
        if (e.type !== 'vote') continue
        const talk = speeches(g).filter((s) => s.day === e.day && (s.intent.type === 'accuse' || s.intent.type === 'question'))
        accused.push(new Set(talk.map((s) => ('target' in s.intent ? s.intent.target : -1))).size)
        const top = Math.max(...e.votes.map((v) => e.votes.filter((o) => o.target === v.target).length))
        agreed.push(top >= e.votes.length - 1)
        split.push(new Set(e.votes.map((v) => v.target)).size > 2)
      }
    }
    expect(accused.reduce((a, b) => a + b, 0) / accused.length).toBeGreaterThan(2.2)
    // Two players fighting over one role draw most votes to themselves, so many days come down to a pair.
    expect(share(split)).toBeGreaterThan(0.18)
    expect(share(agreed)).toBeLessThan(0.65)
  })

  it.each(LEVELS)('moves on from a small matter instead of circling it all day in %s', (level) => {
    const largest: number[] = []
    for (const g of games(level)) {
      const all = speeches(g)
      const named = new Set(all.flatMap((s) => (s.intent.type === 'claim_result' && s.intent.isWolf ? [`${s.day}`, `${s.day + 1}`] : [])))
      for (const day of new Set(all.map((s) => s.day))) {
        // A named wolf is worth a whole day.
        if (day === 0 || named.has(`${day}`)) continue
        const against = all.filter((s) => s.day === day && s.intent.type !== 'vote').map((s) => attackedBy(s.intent)).filter((id) => id !== null)
        if (against.length < 6) continue
        largest.push(Math.max(...against.map((id) => against.filter((o) => o === id).length)) / against.length)
      }
    }
    expect(largest.reduce((a, b) => a + b, 0) / largest.length).toBeLessThan(0.6)
  })

  it.each(LEVELS)('nobody stands up for someone they went after earlier the same day in %s', (level) => {
    for (const g of games(level)) {
      const all = speeches(g)
      all.forEach((s, i) => {
        // An inspection is news, and news may change a mind.
        if (s.intent.type !== 'defend' || s.intent.reason.kind === 'cleared') return
        const { target } = s.intent
        const before = all.slice(0, i).filter((e) => e.day === s.day && e.speaker === s.speaker && attackedBy(e.intent) === target)
        expect(before.filter((e) => !(e.intent.type === 'question' && e.intent.reason.kind === 'gut'))).toEqual([])
      })
    }
  })

  it('answers a crowd in one go, naming only people who really spoke against them', () => {
    let crowds = 0
    for (const g of games('normal')) {
      const all = speeches(g)
      all.forEach((s, i) => {
        if (s.intent.type !== 'deny' || !s.intent.also?.length) return
        crowds++
        const everyone = [s.intent.accuser, ...s.intent.also]
        expect(new Set(everyone).size).toBe(everyone.length)
        for (const id of s.intent.also) expect(all.slice(0, i).some((e) => e.day === s.day && e.speaker === id && strikes(e.intent, s.speaker))).toBe(true)
      })
    }
    expect(crowds).toBeGreaterThan(50)
  })
})

describe('things to argue about on the first day', () => {
  const reasons = (level: Difficulty) =>
    games(level).flatMap((g) =>
      speeches(g).flatMap(({ day, intent }) =>
        day === 1 && (intent.type === 'accuse' || intent.type === 'question' || intent.type === 'press') ? [intent.reason.kind] : [],
      ),
    )

  it.each(LEVELS)('does not circle around who kept their role to themselves in %s', (level) => {
    expect(share(reasons(level).map((kind) => kind === 'hid_role'))).toBeLessThan(0.15)
  })

  it.each(LEVELS)('offers many different reasons in %s', (level) => {
    const all = reasons(level)
    const common = [...new Set(all)].filter((kind) => kind !== 'gut' && share(all.map((k) => k === kind)) > 0.02)
    expect(common.length).toBeGreaterThanOrEqual(8)
  })

  it.each(LEVELS)('drops a hidden role or a vague answer once it was explained, apart from whoever asked, in %s', (level) => {
    for (const kind of ['hid_role', 'dodged']) for (const g of games(level)) {
      const all = speeches(g)
      all.forEach(({ speaker, intent }, i) => {
        if (!('reason' in intent) || intent.reason.kind !== kind) return
        const { target } = intent
        const asked = all.findIndex((s) => 'reason' in s.intent && s.intent.reason.kind === kind && s.intent.target === target)
        const answered = all.findIndex((s, k) => k > asked && s.speaker === target && s.intent.type === 'deny')
        if (asked < 0 || answered < 0 || answered > i) return
        const before = all.slice(0, i).some((s) => s.speaker === speaker && 'reason' in s.intent && s.intent.reason.kind === kind && s.intent.target === target)
        expect(before).toBe(true)
      })
    }
  })
})
