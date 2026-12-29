import { describe, expect, it } from 'vitest'
import { decideArgument, decideSpeech, type Decision } from '../brain/decide.ts'
import { readFacts, reasonsAgainst, unanswered } from '../brain/facts.ts'
import { hunt } from '../brain/hunt.ts'
import { createPersonalities, SHARP, type Personality } from '../brain/personality.ts'
import { doubtersOfPush, frameLaid, frameOf, isTooHandy, pushOn, wordOn, wordSince } from '../brain/plans.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, SEER, GUARD, JESTER, A, B, C, D, E] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const [SMART, DULL, CUNNING] = [0.75, 0.3, 0.95]

const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
const night = (s: GameState, kill: PlayerId, guard: PlayerId = s.lastGuard === GUARD ? SEER : GUARD) => resolveNight(s, { kill, guard, inspect: s.players[A]!.alive ? A : B })
const morning = () => night(endIntro(createGameWithRoles('normal', ROLES)), E)
const accuse = (target: PlayerId): SpeechIntent => ({ type: 'accuse', target, reason: { kind: 'quiet' } })
const vote = (target: PlayerId): SpeechIntent => ({ type: 'vote', target, reason: { kind: 'gut' }, from: null })
/** Everyone has declared their vote, all of them against `out`, who votes for `other`. */
const declared = (s: GameState, out: PlayerId, other: PlayerId) =>
  s.players.filter((p) => p.alive).reduce((now, { id }) => say(now, id, 'ballot', vote(id === out ? other : out)), endDiscussion(s))
const counted = (s: GameState) =>
  resolveVote(s, s.events.flatMap((e) => (e.type === 'speech' && e.day === s.day && e.intent.type === 'vote' ? [{ voter: e.speaker, target: e.intent.target }] : [])))

const temper = (i: number, id: PlayerId, wit: number): Personality => ({ ...createPersonalities(`o${i}`, 'normal')[id]!, wit })
const often = (s: GameState, id: PlayerId, wit: number, decide = decideSpeech, n = 300): Decision<SpeechIntent>[] =>
  Array.from({ length: n }, (_, i) => decide(playerView(s, id), temper(i, id, wit), createRng(`o${i}`, 'mood')))
const share = <T>(all: readonly T[], test: (one: T) => boolean) => all.filter(test).length / all.length
const kindOf = ({ value }: Decision<SpeechIntent>) => ('reason' in value ? value.reason.kind : null)
const hunts = (s: GameState, wits: readonly [number, number], n = 150) =>
  Array.from({ length: n }, (_, i) =>
    hunt([WOLF, PARTNER].map((id, at) => ({ view: playerView(s, id), personality: temper(i, id, wits[at]!), rng: createRng(`o${i}`, `hunt${id}`) }))))

const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty, n = 260) => {
  const known = cache.get(level) ?? Array.from({ length: n }, (_, i) => playGame(`plan${i}`, level))
  cache.set(level, known)
  return known
}
const speechesOf = ({ state }: PlayedGame) => state.events.filter((e): e is Speech => e.type === 'speech')

/** C went after B on day 1, D was voted out, and the pack came for C. B is no wolf. */
const evening = () => counted(declared(talk(morning(), [C, accuse(B)]), D, A))
const framed = () => night(evening(), C)
const blame: SpeechIntent = { type: 'accuse', target: B, reason: { kind: 'victim_suspected', day: 2, victim: C } }

describe('a kill that points at somebody else', () => {
  it('comes to the same thing at night and in the morning, and only for the pack', () => {
    expect(frameOf(readFacts(playerView(evening(), WOLF)), playerView(evening(), WOLF), C)).toBe(B)
    for (const wolf of [WOLF, PARTNER]) expect(frameLaid(readFacts(playerView(framed(), wolf)), playerView(framed(), wolf))).toEqual({ victim: C, onto: B, reason: { kind: 'victim_suspected', day: 2, victim: C } })
    for (const id of [SEER, GUARD, A, B]) expect(frameLaid(readFacts(playerView(framed(), id)), playerView(framed(), id))).toBeNull()
  })

  it('is no plan when the one who died was after the pack as well', () => {
    const s = night(counted(declared(talk(morning(), [C, accuse(WOLF)], [C, accuse(B)]), D, A)), C)
    expect(frameLaid(readFacts(playerView(s, WOLF)), playerView(s, WOLF))).toBeNull()
  })

  it('is what a sharp pack goes for, and says so', () => {
    const [sharp, dull] = [hunts(evening(), [SMART, SMART]), hunts(evening(), [DULL, DULL])]
    expect(share(sharp, (h) => h.target === C)).toBeGreaterThan(share(dull, (h) => h.target === C) + 0.15)
    for (const h of sharp.filter((one) => one.target === C)) {
      expect(h.ploy).toEqual({ move: 'set', with: B })
      expect(h.thought).toMatch(/มอง/)
    }
    for (const h of dull) expect(h.ploy).toBeUndefined()
  })

  it('is brought up the next morning by a sharp wolf, as the plan it was', () => {
    const said = often(framed(), WOLF, SMART).filter((d) => kindOf(d) === 'victim_suspected')
    expect(said.length).toBeGreaterThan(90)
    for (const d of said) {
      expect(d.value).toMatchObject({ target: B })
      expect(d.ploy).toEqual({ move: 'spring', with: B })
    }
  })

  it('is left by a cunning wolf for somebody else to raise, and then helped along', () => {
    expect(share(often(framed(), WOLF, CUNNING), (d) => kindOf(d) === 'victim_suspected')).toBe(0)
    const raised = talk(framed(), [A, blame], [B, { type: 'deny', accuser: A }])
    const fed = often(raised, WOLF, CUNNING).filter((d) => d.ploy?.move === 'spring')
    expect(fed.length).toBeGreaterThan(50)
    for (const d of fed) expect(d.value).toMatchObject({ type: 'accuse', target: B, reason: blame.type === 'accuse' ? blame.reason : null })
  })

  it('is not raised twice by the pack', () => {
    expect(share(often(talk(framed(), [PARTNER, blame], [B, { type: 'deny', accuser: PARTNER }]), WOLF, SMART), (d) => d.ploy?.move === 'spring')).toBe(0)
  })

  it('is seen through by some of the sharp, who speak up for the one it points at or turn on whoever was so quick', () => {
    const s = talk(framed(), [WOLF, blame], [B, { type: 'deny', accuser: WOLF }])
    const doubts = (wit: number) => often(s, A, wit).filter((d) => d.ploy?.move === 'smell')
    expect(doubts(SMART).length).toBeGreaterThan(50)
    expect(doubts(DULL)).toHaveLength(0)
    const kinds = new Set(doubts(SMART).map((d) => d.value.type))
    expect(kinds.has('defend')).toBe(true)
    expect(kinds.has('accuse') || kinds.has('question')).toBe(true)
    for (const { value } of doubts(SMART)) {
      if (value.type === 'defend') expect(value).toMatchObject({ target: B, reason: { kind: 'victim_suspected', victim: C } })
      else expect(value).toMatchObject({ target: WOLF, reason: { kind: 'quick_to_blame', day: 2, victim: C, against: B } })
    }
  })

  it('says nothing about whoever was first when the victim had claimed to see', () => {
    const s = night(counted(declared(talk(morning(), [C, accuse(B)], [C, { type: 'claim_result', night: 1, target: A, isWolf: false }]), D, A)), C)
    const facts = readFacts(publicGame(talk(s, [WOLF, blame])))
    expect(isTooHandy(facts, pushOn(facts, 2)!, 2)).toBe(false)
  })

  it('makes the sharp a little wary of whoever was first', () => {
    const doubt = (state: GameState, wit: number) => {
      const view = playerView(state, A)
      return Array.from({ length: 100 }, (_, i) => suspicionOf(view, readFacts(view), temper(i, A, wit))[WOLF]!).reduce((a, b) => a + b, 0) / 100
    }
    const gain = (wit: number) => doubt(talk(framed(), [WOLF, blame]), wit) - doubt(framed(), wit)
    expect(gain(SMART)).toBeGreaterThan(0.2)
    expect(gain(SMART)).toBeGreaterThan(gain(0.1) + 0.15)
  })
})

/** The votes are in, D is on the way out, and the seer has called `target` a wolf. */
const lateDay = (target: PlayerId = WOLF) => declared(talk(morning(), [SEER, { type: 'claim_result', night: 1, target, isWolf: true }], [target, { type: 'deny', accuser: SEER }]), D, B)
const word = (target: PlayerId): SpeechIntent => ({ type: 'bequeath', target })
/** C left a word about `target`, and then the pack came for `kill`. */
const afterWord = (target: PlayerId, kill: PlayerId, guard?: PlayerId) => night(counted(say(declared(morning(), D, B), C, 'rebuttal', word(target))), kill, guard)
const beforeNight = (target: PlayerId | null) => {
  const s = declared(morning(), D, B)
  return counted(target === null ? s : say(s, C, 'rebuttal', word(target)))
}

describe('a word left behind', () => {
  const leaves = (d: Decision<SpeechIntent>) => d.value.type === 'bequeath'

  it('comes from the sharp when the votes are in, from either side, and never from the slow', () => {
    const said = often(lateDay(), A, SMART, decideArgument).filter(leaves)
    expect(said.length).toBeGreaterThan(60)
    for (const d of said) {
      expect(d.value).toEqual({ type: 'bequeath', target: WOLF })
      expect(d.ploy).toEqual({ move: 'set', with: WOLF })
    }
    expect(share(often(lateDay(), A, DULL, decideArgument), leaves)).toBe(0)
    expect(share(often(lateDay(), JESTER, SMART, decideArgument), leaves)).toBe(0)
    expect(share(often(talk(morning(), [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }]), A, SMART), leaves)).toBe(0)
  })

  it('is a bluff from a wolf, about someone who is none', () => {
    const said = often(lateDay(B), WOLF, SMART, decideArgument, 1500).filter(leaves)
    expect(said.length).toBeGreaterThan(15)
    for (const { value } of said) if (value.type === 'bequeath') expect([WOLF, PARTNER]).not.toContain(value.target)
  })

  it('is said once, and not on a day that has had its trap', () => {
    expect(share(often(say(lateDay(), C, 'rebuttal', word(B)), A, SMART, decideArgument), leaves)).toBe(0)
    const lured = declared(talk(morning(), [C, { type: 'withhold' }], [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }], [WOLF, { type: 'deny', accuser: SEER }]), D, B)
    expect(share(often(lured, A, SMART, decideArgument), leaves)).toBe(0)
  })

  it('asks for an answer from the one it names', () => {
    const s = say(declared(morning(), D, B), C, 'rebuttal', word(A))
    expect(unanswered(readFacts(publicGame(s)), A, 1).map((x) => x.intent.type)).toContain('bequeath')
  })

  it('keeps a sharp pack away when it names one of them, and draws a slow one in', () => {
    const goes = (target: PlayerId | null, wits: readonly [number, number]) => share(hunts(beforeNight(target), wits), (h) => h.target === C)
    expect(goes(WOLF, [SMART, SMART])).toBe(0)
    expect(goes(WOLF, [DULL, DULL])).toBeGreaterThan(goes(null, [DULL, DULL]) + 0.3)
    // An innocent name is a gift.
    expect(goes(B, [SMART, SMART])).toBeGreaterThan(goes(null, [SMART, SMART]) + 0.3)
    const away = hunts(beforeNight(WOLF), [SMART, SMART]).filter((h) => h.ploy)
    for (const h of away) expect(h.ploy).toEqual({ move: 'smell', with: C })
    for (const h of hunts(beforeNight(B), [SMART, SMART])) if (h.target === C) expect(h.ploy).toEqual({ move: 'set', with: B })
  })

  it('is remembered when whoever left it has died: the slow go for the name, and the sharp ask who else heard it', () => {
    const s = afterWord(B, C)
    expect(wordSince(readFacts(publicGame(s)), 2)).toEqual({ by: C, about: B, day: 1, died: true })
    const follows = (wit: number) => share(often(s, A, wit), (d) => d.value.type === 'accuse' && d.value.target === B && kindOf(d) === 'left_word')
    expect(follows(DULL)).toBeGreaterThan(0.35)
    expect(follows(SMART)).toBeLessThan(follows(DULL) - 0.2)
    const pushed = talk(s, [WOLF, { type: 'accuse', target: B, reason: { kind: 'left_word', day: 1, by: C } }], [B, { type: 'deny', accuser: WOLF }])
    expect(share(often(pushed, A, SMART), (d) => d.ploy?.move === 'smell')).toBeGreaterThan(0.2)
    expect(reasonsAgainst(readFacts(publicGame(s)), A, B)).toContainEqual({ kind: 'left_word', day: 1, by: C })
  })

  it('is no reason against anyone while whoever left it is alive, though they may come back to it themselves', () => {
    const s = afterWord(WOLF, A)
    const facts = readFacts(publicGame(s))
    expect(reasonsAgainst(facts, B, WOLF).some((r) => r.kind === 'left_word')).toBe(false)
    const back = often(s, C, SMART).filter((d) => kindOf(d) === 'left_word')
    expect(back.length).toBeGreaterThan(70)
    for (const d of back) expect(d.value).toMatchObject({ type: 'accuse', target: WOLF, reason: { kind: 'left_word', day: 1, by: C } })
  })

  it('makes some of the sharp wonder why the wolves left them alone, once a day', () => {
    const s = afterWord(WOLF, A)
    const wonders = (d: Decision<SpeechIntent>) => 'target' in d.value && d.value.target === C && kindOf(d) === 'outlived_word'
    expect(share(often(s, B, SMART), wonders)).toBeGreaterThan(0.03)
    expect(share(often(s, B, DULL), wonders)).toBe(0)
    // The one it named has the most to gain by asking.
    expect(share(often(s, WOLF, SMART), wonders)).toBeGreaterThan(share(often(s, B, SMART), wonders))
    const asked = talk(s, [WOLF, { type: 'question', target: C, reason: { kind: 'outlived_word', day: 1, about: WOLF } }], [C, { type: 'deny', accuser: WOLF }])
    expect(share(often(asked, B, SMART), wonders)).toBe(0)
  })

  it('proves nothing on a night when nobody died', () => {
    const s = afterWord(WOLF, A, A)
    expect(share(often(s, C, SMART), (d) => kindOf(d) === 'left_word')).toBe(0)
    expect(share(often(s, WOLF, SMART), (d) => kindOf(d) === 'outlived_word')).toBe(0)
  })
})

describe('plans over two days in real games', () => {
  const PLAY = ['normal', 'hard'] as const
  const NEW = ['left_word', 'outlived_word', 'quick_to_blame']

  it('do not exist on easy', () => {
    for (const g of games('easy', 120)) {
      expect(speechesOf(g).some((e) => e.intent.type === 'bequeath' || ('reason' in e.intent && NEW.includes(e.intent.reason.kind)))).toBe(false)
      expect(g.thoughts.some((t) => t.kind === 'kill' && t.ploy)).toBe(false)
    }
  })

  it.each(PLAY)('are rare enough to stay special in %s', (level) => {
    const kills = games(level).map((g) => g.thoughts.filter((t) => t.kind === 'kill' && t.ploy?.move === 'set').length)
    const words = games(level).map((g) => speechesOf(g).filter((e) => e.intent.type === 'bequeath').length)
    for (const counts of [kills, words]) {
      expect(share(counts, (n) => n > 0)).toBeGreaterThan(0.08)
      expect(share(counts, (n) => n > 0)).toBeLessThan(0.6)
      expect(share(counts, (n) => n > 1)).toBeLessThan(0.1)
    }
  })

  it.each(PLAY)('quote only what was really said, in %s', (level) => {
    let seen = 0
    for (const g of games(level)) {
      const all = speechesOf(g)
      const facts = readFacts(publicGame(g.state))
      all.forEach((e, at) => {
        if (e.intent.type === 'bequeath') {
          expect(Object.keys(e.intent).sort()).toEqual(['target', 'type'])
          expect(g.personalities[e.speaker]!.wit).toBeGreaterThanOrEqual(SHARP)
          expect([e.round, e.day > 0]).toEqual(['rebuttal', true])
          expect(all.slice(0, at).some((x) => x.day === e.day && (x.intent.type === 'withhold' || x.intent.type === 'float'))).toBe(false)
        }
        if (!('reason' in e.intent) || !NEW.includes(e.intent.reason.kind)) return
        seen++
        const { reason, target } = e.intent
        const before = all.slice(0, at)
        const died = g.state.events.find((x) => x.type === 'dawn' && x.day === e.day)
        if (reason.kind === 'left_word') {
          expect(before.some((x) => x.day === reason.day && x.speaker === reason.by && x.intent.type === 'bequeath' && x.intent.target === target)).toBe(true)
          // Nobody but the one who left it brings it up while they are alive.
          if (e.speaker !== reason.by) expect(g.state.events.some((x) => x.type === 'dawn' && x.day === reason.day + 1 && x.died === reason.by)).toBe(true)
        }
        if (reason.kind === 'outlived_word') {
          expect(before.some((x) => x.day === reason.day && x.speaker === target && x.intent.type === 'bequeath' && x.intent.target === reason.about)).toBe(true)
          expect(died?.type === 'dawn' && died.died !== null).toBe(true)
        }
        if (reason.kind === 'quick_to_blame') {
          expect(isTooHandy(facts, pushOn(facts, e.day)!, e.day)).toBe(true)
          expect(pushOn(facts, e.day)).toMatchObject({ by: target, victim: reason.victim, onto: reason.against })
          expect(before.some((x) => x.day === e.day && x.speaker === target && 'target' in x.intent && x.intent.target === reason.against)).toBe(true)
        }
      })
    }
    expect(seen).toBeGreaterThan(15)
  })

  it('are no wolf detector: a wolf is only somewhat likelier to be the first to blame someone for a death', () => {
    const first = { wolf: [0, 0], other: [0, 0] }
    // It happens in one game out of three, so it takes many of them to tell.
    const more = (level: Difficulty) => Array.from({ length: 200 }, (_, i) => playGame(`blame${i}`, level))
    for (const level of PLAY) for (const g of [...games(level), ...more(level)]) {
      const facts = readFacts(publicGame(g.state))
      for (const { day } of facts.victims) {
        const push = pushOn(facts, day)
        if (push === null || !isTooHandy(facts, push, day)) continue
        const start = facts.said.findIndex((s) => s.day === day)
        for (const { id, role } of g.state.players) {
          if (id === push.onto || (facts.leftAt.get(id) ?? Infinity) <= start) continue
          const side = first[isWolf(role) ? 'wolf' : 'other']
          side[1]!++
          if (push.by === id) side[0]!++
        }
      }
    }
    const [wolf, other] = [first.wolf, first.other].map(([said, of]) => said! / of!) as [number, number]
    expect(wolf).toBeGreaterThan(other * 1.2)
    expect(wolf).toBeLessThan(other * 3)
  }, 400_000)

  it('are doubted by a few people at most, and only once somebody has pushed them', () => {
    let doubted = 0
    for (const level of PLAY) for (const g of games(level)) {
      const facts = readFacts(publicGame(g.state))
      for (const { day } of facts.victims) {
        const doubters = doubtersOfPush(facts, day)
        doubted += doubters.length
        expect(doubters.length).toBeLessThanOrEqual(2)
        for (const id of doubters) expect(g.personalities[id]!.wit).toBeGreaterThanOrEqual(SHARP)
      }
    }
    expect(doubted).toBeGreaterThan(15)
  })

  it('leave a name that is worth a look and no more', () => {
    const names = PLAY.flatMap((level) => games(level)).flatMap((g) => {
      const facts = readFacts(publicGame(g.state))
      return Array.from({ length: g.state.day }, (_, d) => wordOn(facts, d + 1)).flatMap((w) => (w ? [isWolf(g.state.players[w.about]!.role)] : []))
    })
    expect(names.length).toBeGreaterThan(50)
    expect(share(names, Boolean)).toBeGreaterThan(0.2)
    expect(share(names, Boolean)).toBeLessThan(0.55)
  })
})
