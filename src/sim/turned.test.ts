import { describe, expect, it } from 'vitest'
import { duelsOf } from '../app/duel.ts'
import { decideSpeech } from '../brain/decide.ts'
import { isMild, readFacts, reasonsAgainst } from '../brain/facts.ts'
import { bitesOn, calledOut, lureOn, openBites, pushesIn, sprungOn } from '../brain/lures.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endIntro, isWolf, NAMES, playerView, publicGame, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { TemplateRenderer, type Heard } from '../speech/renderer.ts'
import { playGame, type PlayedGame } from './play.ts'

/* A trap that somebody turns on a third player. */

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, , , JESTER, A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const [SMART, DULL, CUNNING] = [0.75, 0.3, 0.95]
const morning = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: E, guard: 3, inspect: A })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const temper = (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`l${i}`, 'normal')[id]!, wit })
const lines = (s: GameState, id: PlayerId, wit: number, n = 400): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), temper(i, id, wit), createRng(`l${i}`, 'mood')).value)
const share = (all: readonly SpeechIntent[], test: (i: SpeechIntent) => boolean) => all.filter(test).length / all.length
const facts = (s: GameState) => readFacts(publicGame(s))

const HELD: SpeechIntent = { type: 'withhold' }
const thrown = (target: PlayerId): SpeechIntent => ({ type: 'float', target })
const onto = (target: PlayerId, by: PlayerId, about: PlayerId | null = null): SpeechIntent => ({ type: 'question', target, reason: { kind: 'meant_you', day: 1, by, about } })
const stung = (accuser: PlayerId): SpeechIntent => ({ type: 'deny', accuser, stung: true })
const isPush = (i: SpeechIntent) => i.type === 'question' && i.reason.kind === 'meant_you'
const spring = (target: PlayerId, about: PlayerId | null = null): SpeechIntent => ({ type: 'spring', target, about })
/** C has been a little too eager this morning, and A says that they know who it is. */
const nervous = (setter: PlayerId = A) => talk(morning(), [C, { type: 'accuse', target: D, reason: { kind: 'gut' } }], [setter, HELD])

const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 250 }, (_, i) => playGame(`turned${i}`, level))
  cache.set(level, known)
  return known
}
const speechesOf = ({ state }: PlayedGame) => state.events.filter((e): e is Speech => e.type === 'speech')

describe('turning a trap on somebody else', () => {
  it('is something a sharp wolf does, to whoever looks shaky, and never to its partner or a friend', () => {
    const all = lines(nervous(), WOLF, SMART)
    expect(share(all, isPush)).toBeGreaterThan(0.1)
    expect(share(all, isPush)).toBeLessThan(0.6)
    const { friends } = nervous()
    const friend = friends.find((pair) => pair.includes(WOLF))?.find((id) => id !== WOLF)
    for (const i of all) if (isPush(i) && 'target' in i) expect([WOLF, PARTNER, A, friend]).not.toContain(i.target)
    expect(share(lines(nervous(), WOLF, DULL), isPush)).toBe(0)
    expect(share(lines(nervous(PARTNER), WOLF, SMART), isPush)).toBe(0)
  })

  it('happens with a name that was thrown out as well, and leaves that name alone', () => {
    const s = talk(morning(), [A, thrown(C)])
    const all = lines(s, WOLF, SMART).filter(isPush)
    expect(all.length).toBeGreaterThan(12)
    for (const i of all) expect(i).toMatchObject({ reason: { by: A, about: C } })
    for (const i of all) if ('target' in i) expect([A, C, WOLF, PARTNER]).not.toContain(i.target)
    // Asking what somebody makes of a name holds nothing against them.
    expect(all.every(isMild)).toBe(true)
  })

  it('is done once a day, before anyone has jumped, and not to someone who has had their say', () => {
    expect(share(lines(talk(nervous(), [B, onto(D, A)]), WOLF, SMART), isPush)).toBe(0)
    expect(share(lines(talk(nervous(), [B, { type: 'deny', accuser: null }]), WOLF, SMART), isPush)).toBe(0)
    const heard = lines(talk(nervous(), [C, { type: 'question', target: A, reason: { kind: 'withheld', day: 1 } }]), WOLF, SMART)
    for (const i of heard) if (isPush(i) && 'target' in i) expect(i.target).not.toBe(C)
  })

  it('comes from honest people too, so that it proves nothing', () => {
    let [wolves, chances, others, their] = [0, 0, 0, 0]
    for (const g of [...games('normal'), ...games('hard')]) {
      const f = readFacts(publicGame(g.state))
      for (let day = 1; day <= g.state.day; day++) {
        const lure = lureOn(f, day)
        if (lure === null) continue
        const pushers = pushesIn(f.said, day).map((p) => p.by)
        expect(pushers.length).toBeLessThanOrEqual(1)
        for (const p of g.state.players) {
          const isThere = f.said.some((s) => s.day === day && s.speaker === p.id && s.intent.type === 'vote')
          if (!isThere || g.personalities[p.id]!.wit < SHARP || p.id === lure.by || p.id === lure.about || p.role === 'jester' || (isWolf(p.role) && isWolf(g.state.players[lure.by]!.role))) continue
          if (isWolf(p.role)) [wolves, chances] = [wolves + Number(pushers.includes(p.id)), chances + 1]
          else [others, their] = [others + Number(pushers.includes(p.id)), their + 1]
        }
      }
    }
    expect(others).toBeGreaterThan(20)
    const ratio = wolves / chances / (others / their)
    expect(ratio).toBeGreaterThan(1.4)
    expect(ratio).toBeLessThan(3.4)
  })
})

describe('someone who has been singled out', () => {
  const falls = (i: SpeechIntent) => i.type === 'deny' && i.stung === true
  const jumps = (i: SpeechIntent) => (i.type === 'deny' && i.accuser === null) || (i.type === 'accuse' && i.reason.kind === 'withheld')

  it('loses their nerve more easily than alone, a slow wolf sooner than a slow villager, and nobody for certain', () => {
    const [pushed, alone] = [share(lines(talk(nervous(), [D, onto(B, A)]), B, DULL), falls), share(lines(nervous(), B, DULL), jumps)]
    const wolf = share(lines(talk(nervous(), [D, onto(WOLF, A)]), WOLF, DULL), falls)
    expect(pushed).toBeGreaterThan(alone + 0.05)
    expect(wolf).toBeGreaterThan(pushed * 1.3)
    expect(wolf).toBeLessThan(0.8)
  })

  it('is asked about a name, and may go along with it only because of that', () => {
    const s = talk(morning(), [A, thrown(C)], [D, onto(B, A, C)])
    const along = (i: SpeechIntent) => i.type === 'accuse' && i.target === C && i.reason.kind === 'gut' && i.answers === D
    expect(share(lines(s, B, DULL), along)).toBeGreaterThan(0.1)
    expect(share(lines(s, B, DULL), along)).toBeLessThan(0.6)
    // Everyone else gives an answer that takes no side.
    expect(share(lines(s, B, SMART), (i) => i.type === 'deny' && i.accuser === D)).toBeGreaterThan(0.4)
    const after = facts(talk(s, [B, { type: 'accuse', target: C, reason: { kind: 'gut' }, answers: D }]))
    expect(bitesOn(after, 1)).toMatchObject([{ by: B, pushedBy: D }])
    expect(reasonsAgainst(after, E, B).map((r) => r.kind)).not.toContain('no_reason')
  })

  it('never falls for it when cunning, and may ask why they were dragged into it', () => {
    const s = talk(nervous(), [D, onto(WOLF, A)])
    expect(share(lines(s, WOLF, CUNNING), falls)).toBe(0)
    expect(share(lines(s, WOLF, CUNNING), (i) => calledOut(i) === D)).toBeGreaterThan(0.25)
    expect(share(lines(talk(nervous(), [D, onto(JESTER, A)]), JESTER, SMART), falls)).toBeGreaterThan(0.2)
  })
})

describe('the one who laid the trap', () => {
  const fallen = () => talk(nervous(), [WOLF, onto(C, A)], [C, stung(WOLF)])
  const springs = (i: SpeechIntent) => i.type === 'spring' && i.target === C

  it('can read from the talk that whoever bit had been pushed', () => {
    expect(bitesOn(facts(fallen()), 1)).toMatchObject([{ by: C, pushedBy: WOLF }])
    expect(bitesOn(facts(talk(nervous(), [C, { type: 'deny', accuser: null }])), 1)).toMatchObject([{ by: C, pushedBy: null }])
    // A calm answer is no bite.
    expect(bitesOn(facts(talk(nervous(), [WOLF, onto(C, A)], [C, { type: 'deny', accuser: WOLF }])), 1)).toEqual([])
  })

  it('springs it all the same when sharp, and mostly looks at the other one when cunning', () => {
    expect(share(lines(fallen(), A, SMART), springs)).toBeGreaterThan(0.5)
    expect(share(lines(fallen(), A, CUNNING), (i) => calledOut(i) === WOLF)).toBeGreaterThan(0.5)
    expect(share(lines(fallen(), A, CUNNING), springs)).toBeLessThan(0.35)
    // A wolf hardly gives its partner away, apart from the little it always does to keep its distance.
    expect(share(lines(talk(nervous(PARTNER), [WOLF, onto(C, PARTNER)], [C, stung(WOLF)]), PARTNER, CUNNING), (i) => calledOut(i) === WOLF)).toBeLessThan(0.02)
  })

  it('has let the one who fell go by doing so', () => {
    const s = talk(fallen(), [A, { type: 'accuse', target: WOLF, reason: { kind: 'dragged_in', day: 1, whom: C, by: A } }], [WOLF, { type: 'accuse', target: A, reason: { kind: 'withheld', day: 1 } }])
    expect(openBites(facts(s), 1)).toEqual([])
    expect(share(lines(s, A, SMART), (i) => i.type === 'spring')).toBe(0)
    expect(sprungOn(facts(s), 1)).toBeNull()
  })
})

describe('being fair to someone who was pushed', () => {
  const doubt = (state: GameState, id: PlayerId, about: PlayerId, wit = SMART) => {
    const view = playerView(state, id)
    return Array.from({ length: 100 }, (_, i) => suspicionOf(view, readFacts(view), temper(i, id, wit))[about]!).reduce((a, b) => a + b, 0) / 100
  }
  const pushed = () => talk(nervous(), [WOLF, onto(C, A)], [C, stung(WOLF)])
  const alone = () => talk(nervous(), [C, { type: 'deny', accuser: null }])

  it('holds less against them than against someone who jumped alone', () => {
    const cost = (s: GameState, id: PlayerId) => doubt(talk(s, [A, spring(C)]), id, C) - doubt(s, id, C)
    for (const id of [A, B]) expect(cost(pushed(), id)).toBeLessThan(cost(alone(), id) * 0.6)
    expect(cost(pushed(), A)).toBeGreaterThan(0.2)
    const reasons = reasonsAgainst(facts(talk(pushed(), [A, spring(C)])), B, C)
    expect(reasons).toContainEqual({ kind: 'took_bait', day: 1, by: A, about: null, pushedBy: WOLF })
    expect(reasons.map((r) => r.kind)).not.toContain('nervous')
  })

  it('leaves something to hold against the other one, and only the sharp make much of it', () => {
    const before = nervous()
    expect(reasonsAgainst(facts(pushed()), B, WOLF)).toContainEqual({ kind: 'dragged_in', day: 1, whom: C, by: A })
    const gain = (wit: number) => doubt(pushed(), B, WOLF, wit) - doubt(before, B, WOLF, wit)
    expect(gain(CUNNING)).toBeGreaterThan(gain(DULL) + 0.2)
    expect(gain(CUNNING)).toBeLessThan(1)
  })

  /** One line after some others, in many voices and moods. */
  const words = (heard: readonly (readonly [PlayerId, SpeechIntent])[]) =>
    Array.from({ length: 80 }, (_, i) => {
      const renderer = new TemplateRenderer(createRng(`w${i}`, 'speech'))
      const past: Heard[] = []
      let text = ''
      for (const [speaker, intent] of heard) {
        text = renderer.render(intent, { speaker, personality: createPersonalities(`w${i}`, 'normal')[speaker]!, names: NAMES, day: 1, heard: [...past], stress: 0, living: 9, wolves: 2, died: E, gone: [E], caught: [] })
        past.push({ day: 1, speaker, intent })
      }
      return text
    })
  /** That nobody had said a name, or anything at all, before they jumped. */
  const CLAIMS_ALONE = /ไม่มีใคร(พูดชื่อ|ว่า|ถาม)|ยังไม่มีชื่อ|ไม่ได้พูดชื่อใคร|สะดุ้งเอง|ร้อนตัวขึ้นมาเอง(?!สักหน่อย)|นั่งไม่ติดเอง|ยังไม่ได้บอกเลยว่าเป็นใคร|ไม่ได้ระบุชื่อ/

  it('never tells them that nobody had mentioned them', () => {
    const start = [[A, HELD], [WOLF, onto(C, A)], [C, stung(WOLF)], [A, spring(C)]] as const
    const reason = { kind: 'took_bait', day: 1, by: A, about: null, pushedBy: WOLF } as const
    const followUps: readonly (readonly [PlayerId, SpeechIntent])[] = [
      [B, { type: 'accuse', target: C, reason }], [A, { type: 'accuse', target: C, reason }], [B, { type: 'question', target: C, reason }], [B, { type: 'vote', target: C, reason, from: null }], [C, { type: 'deny', accuser: A }],
    ]
    for (const text of [...words(start), ...followUps.flatMap((line) => words([...start, line]))]) expect(text).not.toMatch(CLAIMS_ALONE)
    // Whoever does jump alone still hears it.
    expect(words([[A, HELD], [C, { type: 'deny', accuser: null }], [A, spring(C)]]).some((text) => CLAIMS_ALONE.test(text))).toBe(true)
  })
})

describe('in real games', () => {
  it('there is none of it on easy, and enough of it elsewhere', () => {
    for (const g of games('easy').slice(0, 80)) expect(speechesOf(g).some((e) => isPush(e.intent) || calledOut(e.intent) !== null)).toBe(false)
    const count = (level: Difficulty) => games(level).flatMap(speechesOf).filter((e) => isPush(e.intent)).length
    expect(count('normal')).toBeGreaterThan(8)
    expect(count('hard')).toBeGreaterThan(30)
  })

  it('every word about it is backed by the talk of that day', () => {
    for (const g of [...games('normal'), ...games('hard')]) {
      const all = speechesOf(g)
      all.forEach((e, at) => {
        if (!('reason' in e.intent)) return
        const { reason, target } = e.intent
        const before = all.slice(0, at)
        if (isPush(e.intent) && reason.kind === 'meant_you') {
          expect(g.personalities[e.speaker]!.wit).toBeGreaterThanOrEqual(SHARP)
          expect(before.some((x) => x.day === e.day && x.speaker === reason.by && (reason.about === null ? x.intent.type === 'withhold' : x.intent.type === 'float' && x.intent.target === reason.about))).toBe(true)
          // Whoever said it had not brought this player up.
          expect(before.some((x) => x.day === e.day && x.speaker === reason.by && 'target' in x.intent && x.intent.target === target)).toBe(false)
        }
        if (reason.kind === 'dragged_in') expect(before.some((x) => x.day === reason.day && x.speaker === target && isPush(x.intent) && 'target' in x.intent && x.intent.target === reason.whom)).toBe(true)
        if (reason.kind === 'took_bait' && reason.pushedBy !== undefined) expect(before.some((x) => x.day === reason.day && x.speaker === reason.pushedBy && isPush(x.intent) && 'target' in x.intent && x.intent.target === target)).toBe(true)
      })
    }
  })

  it('the reveal tells who pushed, who fell and who saw it, as part of the same trap', () => {
    const told = [...games('normal'), ...games('hard')].flatMap((g) => duelsOf(g).map((duel) => ({ g, duel })))
    const pushed = told.filter(({ duel }) => duel.beats.some((b) => b.move === 'turn'))
    expect(pushed.length).toBeGreaterThan(30)
    for (const { g, duel } of pushed) {
      const push = duel.beats.findIndex((b) => b.move === 'turn')
      expect(duel.beats[0]).toMatchObject({ player: duel.by, move: 'set' })
      const f = readFacts(publicGame(g.state))
      expect(duel.beats[push]!.player).toBe(pushesIn(f.said, duel.day)[0]!.by)
      for (const see of duel.beats.filter((b) => b.move === 'see')) expect(duel.beats.indexOf(see)).toBeGreaterThan(push)
      if (duel.ending.how === 'turned') {
        const { target, wolf, spared } = duel.ending
        expect(duel.beats.some((b) => b.move === 'bite' && b.player === spared)).toBe(true)
        expect(duel.beats.some((b) => b.move === 'see' && b.player === duel.by)).toBe(true)
        expect(target).toBe(duel.beats[push]!.player)
        expect(wolf).toBe(isWolf(g.state.players[target]!.role))
      }
    }
    expect(pushed.some(({ duel }) => duel.beats.some((b) => b.move === 'see'))).toBe(true)
    expect(pushed.some(({ duel }) => duel.ending.how === 'sprung' && duel.ending.pushedBy !== null)).toBe(true)
  })
})
