import { describe, expect, it } from 'vitest'
import { decideBallot, decideSpeech } from '../brain/decide.ts'
import { attackedBy, claimedIn, heldRoles, readFacts } from '../brain/facts.ts'
import { stressOf } from '../brain/stress.ts'
import { createPersonalities } from '../brain/personality.ts'
import { putTo } from '../brain/thread.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame } from './play.ts'
import { gamesOf } from '../testing.ts'

const seeds = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)
const speeches = (events: readonly PublicEvent[]) => events.flatMap((e) => (e.type === 'speech' ? [e] : []))

describe('full games', () => {
  it('same seed and difficulty replay identically', () => {
    expect(playGame('again', 'hard')).toEqual(playGame('again', 'hard'))
  })

  it('every living player speaks exactly once in each round and ballot, and in a round again only to answer a question just put to them', () => {
    for (const seed of seeds(50)) {
      const { state } = playGame(seed, 'normal')
      const dead = new Set<number>()
      const spoken = new Map<string, number[]>()
      const replies = new Map<string, number>()
      for (const [at, e] of state.events.entries()) {
        if (e.type === 'dawn' && e.died !== null) dead.add(e.died)
        if (e.type === 'vote' && e.eliminated !== null) dead.add(e.eliminated)
        if (e.type === 'drag') dead.add(e.victim)
        // An outburst or a gasp comes on top of one's turn.
        if (e.type === 'speech' && e.intent.type !== 'snap' && e.intent.type !== 'react' && (e.round === 1 || e.round === 2 || e.round === 'ballot')) {
          expect(dead.has(e.speaker)).toBe(false)
          const key = `${e.day}:${e.round}`
          const before = spoken.get(key) ?? []
          if (e.round !== 'ballot' && before.includes(e.speaker)) {
            const last = state.events[at - 1]
            expect(last?.type === 'speech' && putTo(last.intent)).toBe(e.speaker)
            replies.set(key, (replies.get(key) ?? 0) + 1)
          } else spoken.set(key, [...before, e.speaker])
        }
      }
      for (const [key, ids] of spoken) {
        const day = Number(key.split(':')[0])
        const before = state.events.slice(0, state.events.findIndex((e) => e.type === 'speech' && e.day === day))
        const gone = before.filter((e) => (e.type === 'dawn' && e.died !== null) || (e.type === 'vote' && e.eliminated !== null) || e.type === 'drag')
        expect(new Set(ids).size).toBe(ids.length)
        expect(ids).toHaveLength(state.players.length - gone.length)
        expect(replies.get(key) ?? 0).toBeLessThanOrEqual(3)
      }
    }
  })

  it('never repeats a line within a game', () => {
    for (const seed of seeds(200)) {
      const lines = playGame(seed, 'easy').lines.map((l) => l.text)
      expect(new Set(lines).size).toBe(lines.length)
    }
  })

  it('records a thought for every speech and vote', () => {
    const { state, thoughts } = playGame('think', 'normal')
    const said = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
    expect(said.map((t) => [t.player, t.day, t.round, t.kind === 'vote'])).toEqual(
      speeches(state.events).map((s) => [s.speaker, s.day, s.round, s.intent.type === 'vote']),
    )
    expect(thoughts.every((t) => t.text.length > 0)).toBe(true)
  })

  it('cites only events that really happened', () => {
    for (const seed of seeds(200)) {
      const { state } = playGame(seed, 'hard')
      state.events.forEach((event, index) => {
        if (event.type !== 'speech' || !('reason' in event.intent)) return
        const { reason, target } = event.intent
        if (event.intent.type === 'press') {
          // Pressing repeats a point this speaker already made, and that point was checked when it was made.
          const made = speeches(state.events.slice(0, index)).filter((s) => s.day === event.day && s.speaker === event.speaker && attackedBy(s.intent) === target)
          expect(made.some((s) => ('reason' in s.intent ? JSON.stringify(s.intent.reason) === JSON.stringify(reason) : reason.kind === 'seer_said'))).toBe(true)
          return
        }
        const past = state.events.slice(0, index)
        const votes = past.flatMap((e) => (e.type === 'vote' ? e.votes.map((v) => ({ ...v, day: e.day })) : []))
        const said = speeches(past)
        const has = (speaker: number, type: SpeechIntent['type'], who: number, day: number) =>
          said.some((s) => s.day === day && s.speaker === speaker && s.intent.type === type && 'target' in s.intent && s.intent.target === who)
        switch (reason.kind) {
          case 'voted_for':
            expect(votes).toContainEqual({ day: reason.day, voter: target, target: reason.against })
            break
          case 'voted_me':
            expect(votes).toContainEqual({ day: reason.day, voter: target, target: event.speaker })
            break
          case 'accused_me':
            // Being reported as a wolf is an accusation too.
            expect(has(target, 'accuse', event.speaker, reason.day) || said.some((s) => s.speaker === target && s.day === reason.day && s.intent.type === 'claim_result' && s.intent.isWolf && s.intent.target === event.speaker)).toBe(true)
            break
          case 'victim_suspected':
            expect(past).toContainEqual({ type: 'dawn', day: reason.day, died: reason.victim })
            expect(said.some((s) => s.speaker === reason.victim && (s.intent.type === 'accuse' || s.intent.type === 'spring' || s.intent.type === 'unmask') && s.intent.target === target)).toBe(true)
            break
          case 'mismatch':
            expect(has(target, 'accuse', reason.said, reason.day)).toBe(true)
            expect(votes).toContainEqual({ day: reason.day, voter: target, target: reason.voted })
            break
          case 'seer_said':
            expect(said.some((s) => s.speaker === reason.by && s.intent.type === 'claim_result' && s.intent.target === target)).toBe(true)
            break
          case 'no_death':
            expect(past).toContainEqual({ type: 'dawn', day: reason.day, died: null })
            break
          case 'no_reason':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'accuse' && s.intent.target === reason.against && s.intent.reason.kind === 'gut')).toBe(true)
            break
          case 'nervous':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'deny' && s.intent.accuser === null)).toBe(true)
            break
          case 'followed': {
            const same = said.filter((s) => s.day === reason.day && s.intent.type === 'accuse' && s.intent.reason.kind !== 'chose' && s.intent.target === reason.against)
            expect(same.findIndex((s) => s.speaker === target)).toBeGreaterThanOrEqual(2)
            break
          }
          case 'quiet': {
            // One empty remark is not yet a habit.
            const own = said.filter((s) => s.speaker === target && s.day > 0 && s.intent.type !== 'vote')
            expect(own.length).toBeGreaterThanOrEqual(2)
            expect(own.every((s) => s.intent.type === 'remark')).toBe(true)
            break
          }
          case 'defended_wolf':
            expect(past.some((e) => e.type === 'vote' && e.eliminated === reason.wolf && e.wolf)).toBe(true)
            expect(said.some((s) => s.day === reason.day && s.speaker === target && ((s.intent.type === 'defend' && s.intent.target === reason.wolf) || (s.intent.type === 'side' && s.intent.with === reason.wolf)))).toBe(true)
            break
          case 'same_role': {
            const held = heldRoles(said)
            expect([held.get(target)?.role, held.get(reason.with)?.role]).toEqual([reason.role, reason.role])
            expect(['seer', 'bodyguard', 'jester', 'cub']).toContain(reason.role)
            break
          }
          case 'snapped':
          case 'blurted_wolf':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'snap' && (s.intent.blurt === 'wolf') === (reason.kind === 'blurted_wolf'))).toBe(true)
            break
          case 'still_alive':
            expect(said.find((s) => s.speaker === target && claimedIn(s.intent) === 'seer')?.day).toBe(reason.day)
            expect(past.some((e) => e.type === 'dawn' && e.day === event.day && e.died !== null && e.died !== target)).toBe(true)
            break
          case 'withheld':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'withhold')).toBe(true)
            break
          case 'misquote': {
            // The speaker knows that it is not so, and anyone who looks it up can tell.
            expect(said.some((s) => s.speaker === target && s.intent.type === 'defend' && s.intent.target === reason.about)).toBe(false)
            break
          }
          case 'sounding':
          case 'how_saved':
          case 'went_along':
          case 'made_up':
          case 'choose':
          case 'chose':
          case 'spared_wolf':
            // Held against the talk in tricks.test.ts
            break
          case 'read_bait':
            expect(said.find((s) => s.day === reason.day && s.intent.type === 'question' && s.intent.reason.kind === 'withheld' && s.intent.target === reason.by)?.speaker).toBe(target)
            break
          case 'took_bait':
            expect(said.some((s) => s.day === reason.day && s.speaker === reason.by && ((s.intent.type === 'spring' && s.intent.target === target && s.intent.about === reason.about) || (s.intent.type === 'unmask' && s.intent.target === target && reason.about === null)))).toBe(true)
            break
          case 'odd_save':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'claim_guard' && s.intent.target === reason.whom)).toBe(true)
            break
          case 'unchecked': {
            const cleared = said.flatMap((s) => (s.speaker === reason.seer && s.intent.type === 'claim_result' && !s.intent.isWolf ? [s.intent.target] : []))
            expect(cleared).toContain(event.speaker)
            expect(cleared).not.toContain(target)
            break
          }
          case 'cleared_by_wolf':
            expect(past.some((e) => e.type === 'vote' && e.eliminated === reason.wolf && e.wolf)).toBe(true)
            expect(said.some((s) => s.speaker === reason.wolf && s.intent.type === 'claim_result' && !s.intent.isWolf && s.intent.target === target)).toBe(true)
            break
          case 'took_their_word':
            expect(said.some((s) => s.speaker === reason.seer && claimedIn(s.intent) === 'seer')).toBe(true)
            expect(said.some((s) => s.speaker === target && s.intent.type === 'claim_result')).toBe(true)
            break
          case 'left_word':
            expect(has(reason.by, 'bequeath', target, reason.day)).toBe(true)
            break
          case 'outlived_word':
            expect(has(target, 'bequeath', reason.about, reason.day)).toBe(true)
            break
          case 'quick_to_blame':
            expect(past).toContainEqual({ type: 'dawn', day: reason.day, died: reason.victim })
            expect(has(target, 'accuse', reason.against, reason.day) || has(target, 'question', reason.against, reason.day)).toBe(true)
            break
          case 'claimed_cub':
            expect(said.some((s) => s.speaker === target && s.intent.type === 'threaten')).toBe(true)
            break
          case 'dodged': {
            const asked = said.findIndex((s) => s.day === reason.day && s.intent.type === 'question' && s.intent.target === target && s.intent.reason.kind === 'gut')
            expect(asked).toBeGreaterThanOrEqual(0)
            const since = said.slice(asked).filter((s) => s.speaker === target)
            expect(since.some((s) => s.intent.type === 'deny')).toBe(true)
            expect(since.some((s) => s.day === reason.day && s.intent.type === 'accuse')).toBe(false)
            break
          }
          case 'hounded': {
            const attacks = said.filter((s) => s.day === reason.day && s.speaker === target && ['accuse', 'question', 'press'].includes(s.intent.type))
            expect(attacks.length).toBeGreaterThanOrEqual(3)
            expect(attacks.every((s) => 'target' in s.intent && s.intent.target === reason.against)).toBe(true)
            break
          }
          case 'vouched':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'defend' && s.intent.target === reason.for)).toBe(true)
            break
          case 'cosy': {
            const favours = (a: number, b: number) =>
              said.some((s) => s.speaker === a && ((s.intent.type === 'defend' && s.intent.target === b) || (s.intent.type === 'side' && s.intent.with === b)))
            expect(favours(target, reason.with) && favours(reason.with, target)).toBe(true)
            break
          }
          case 'switched': {
            const accused = said.flatMap((s) => (s.day === reason.day && s.speaker === target && s.intent.type === 'accuse' ? [s.intent.target] : []))
            expect(accused.indexOf(reason.from)).toBeGreaterThanOrEqual(0)
            expect(accused.lastIndexOf(reason.to)).toBeGreaterThan(accused.indexOf(reason.from))
            break
          }
          case 'asked_victim':
            expect(past.some((e) => e.type === 'dawn' && e.day === 1 && e.died === reason.victim)).toBe(true)
            expect(said.some((s) => s.day === 0 && s.speaker === target && 'target' in s.intent && s.intent.target === reason.victim)).toBe(true)
            break
          case 'hid_role':
            expect(said.some((s) => s.speaker === target && s.intent.type === 'introduce' && s.intent.role === null)).toBe(true)
            break
          case 'changed_story':
            expect(said.some((s) => s.speaker === target && s.intent.type === 'introduce' && s.intent.role === reason.was)).toBe(true)
            break
          case 'crowd':
            expect(new Set(said.flatMap((s) => (s.day === event.day && s.speaker !== event.speaker && s.intent.type !== 'vote' && attackedBy(s.intent) === target ? [s.speaker] : []))).size).toBeGreaterThanOrEqual(2)
            break
          case 'moved_vote':
            expect(said.some((s) => s.day === reason.day && s.speaker === target && s.intent.type === 'vote' && s.intent.from === reason.from && s.intent.target === reason.to)).toBe(true)
            break
          case 'false_claim':
            expect(said.some((s) => s.speaker === target && s.intent.type === 'claim_result' && s.intent.isWolf && s.intent.target === reason.about)).toBe(true)
            expect(past.some((e) => (e.type === 'dawn' && e.died === reason.about) || (e.type === 'vote' && e.eliminated === reason.about && !e.wolf) || (e.type === 'drag' && e.victim === reason.about))).toBe(true)
            break
          case 'voted_with_wolf': {
            expect(past.some((e) => e.type === 'vote' && e.day === reason.day && e.eliminated === reason.wolf && e.wolf)).toBe(true)
            const choice = (voter: number) => votes.find((v) => v.day === reason.day && v.voter === voter)?.target
            expect(choice(target)).toBe(choice(reason.wolf))
            break
          }
          case 'voted_seer':
            expect(readFacts({ ...state, events: past }).provenSeer).toBe(reason.seer)
            expect(votes).toContainEqual({ day: reason.day, voter: target, target: reason.seer })
            break
          case 'doubted_seer':
            expect(readFacts({ ...state, events: past }).provenSeer).toBe(reason.seer)
            expect(said.some((s) => s.day === reason.day && s.speaker === target && ((s.intent.type === 'dispute' && s.intent.target === reason.seer) || (s.intent.type === 'side' && s.intent.against === reason.seer)))).toBe(true)
            break
          case 'fake_seer':
            expect(readFacts({ ...state, events: past }).provenSeer).toBe(reason.seer)
            expect(heldRoles(said).get(target)?.role).toBe('seer')
            break
          case 'late_claim': {
            const { leftAt, held } = readFacts({ ...state, events: past })
            expect([held.get(target)?.role, held.get(reason.after)?.role]).toEqual([reason.role, reason.role])
            expect(leftAt.get(reason.after)!).toBeLessThanOrEqual(held.get(target)!.since)
            break
          }
          case 'retracted': {
            const own = said.filter((s) => s.speaker === target)
            expect(own.some((s) => s.intent.type === 'claim_role' && s.intent.role === 'villager') || own.some((s) => s.intent.type === 'snap' && s.intent.blurt === 'villager')).toBe(true)
            expect(own.map((s) => claimedIn(s.intent))).toContain(reason.role)
            break
          }
          case 'cleared':
            expect(said.some((s) => s.speaker === reason.seer && s.intent.type === 'claim_result' && s.intent.target === target && !s.intent.isWolf)).toBe(true)
            break
          case 'gut':
            break
        }
      })
    }
  })
})

describe('renderer', () => {
  it('is handed only the intent, the personality and what everyone has heard', () => {
    const calls: unknown[][] = []
    const spy = { render: (...args: unknown[]) => String(calls.push(args)) }
    const { state } = playGame('spy', 'normal', spy)
    expect(calls).toHaveLength(speeches(state.events).length)
    for (const [index, [intent, context, ...rest]] of calls.entries()) {
      expect(rest).toEqual([])
      expect(intent).toEqual(speeches(state.events)[index]!.intent)
      expect(Object.keys(context as object).sort()).toEqual(['caught', 'day', 'died', 'gone', 'heard', 'living', 'names', 'personality', 'speaker', 'stress', 'wolves'])
      expect((context as { heard: unknown }).heard).toEqual(speeches(state.events).slice(0, index).filter((s) => s.intent.type !== 'react'))
    }
  })
})

describe('first-day talk', () => {
  it('mostly rests on something that was said, not on gut feeling', () => {
    let gut = 0
    let total = 0
    for (const seed of seeds(300)) {
      for (const s of speeches(playGame(seed, 'normal').state.events)) {
        if (s.day !== 1 || s.round !== 2 || s.intent.type !== 'accuse') continue
        total++
        if (s.intent.reason.kind === 'gut') gut++
      }
    }
    expect(gut / total).toBeLessThan(0.5)
  })
})

describe('denying before being accused', () => {
  const unprompted = (difficulty: 'normal' | 'hard') =>
    seeds(400).flatMap((seed) => {
      const { state } = playGame(seed, difficulty)
      return state.events.flatMap((e, index) =>
        e.type === 'speech' && e.intent.type === 'deny' && e.intent.accuser === null
          ? [{ role: state.players[e.speaker]!.role, speaker: e.speaker, day: e.day, past: speeches(state.events.slice(0, index)) }]
          : [],
      )
    })

  it('happens only when nobody has pointed at the speaker that day', () => {
    for (const { speaker, day, past } of unprompted('normal')) {
      const pointed = past.filter(
        ({ day: d, intent: i }) =>
          d === day &&
          i.type !== 'vote' && i.type !== 'dispute' && attackedBy(i) === speaker,
      )
      expect(pointed).toEqual([])
    }
  })

  it('suggests the jester without proving it', () => {
    const found = unprompted('normal')
    const jesters = found.filter((f) => f.role === 'jester').length
    expect(jesters / found.length).toBeGreaterThan(0.3)
    expect(jesters / found.length).toBeLessThan(0.8)
    expect(new Set(found.map((f) => f.role)).size).toBe(5)
  })
})

describe('brains', () => {
  // The thousand games of completes.hard.test.ts, in as many parts.
  it.each([0, 250, 500, 750])('a real bodyguard never thinks the role is a bluff, in 250 games from %i on', (from) => {
    for (const { state, thoughts } of gamesOf('t', 250, from)('hard')) {
      const guard = state.players.find((p) => p.role === 'bodyguard')!.id
      expect(thoughts.some((t) => t.player === guard && t.text.includes('ทั้งที่ไม่ได้เป็น'))).toBe(false)
    }
  }, 120_000)

  const roles: Role[] = ['wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager']
  const swapped: Role[] = ['jester', 'bodyguard', 'seer', 'wolf', 'villager', 'villager', 'villager', 'villager']
  const personality = createPersonalities('p', 'normal')[4]!
  const rng = () => createRng('p', 'brain')

  it('decides the same way whatever the hidden roles are', () => {
    const at = (r: Role[]) => resolveNight(endIntro(createGameWithRoles('normal', r)), { kill: 7, guard: 6, inspect: 5 })
    const a = at(roles)
    const b = at(swapped)
    expect(decideSpeech(playerView(a, 4), personality, rng())).toEqual(decideSpeech(playerView(b, 4), personality, rng()))
    for (const id of [0, 1, 2, 3, 4]) expect(stressOf(playerView(a, id), id, personality)).toBe(stressOf(playerView(b, id), id, personality))
    const vote = (s: typeof a) => decideBallot(playerView(endDiscussion(s), 4), personality, rng())
    expect(vote(a)).toEqual(vote(b))
  })

  it('a seer who found the wolf votes for them', () => {
    const s = resolveNight(endIntro(createGameWithRoles('normal', roles)), { kill: 7, guard: 6, inspect: 0 })
    expect(decideBallot(playerView(endDiscussion(s), 1), personality, rng()).value.target).toBe(0)
  })

  it('the bodyguard never repeats last night’s guard', () => {
    for (const seed of seeds(100)) {
      let previous: number | null = null
      for (const t of playGame(seed, 'normal').thoughts) {
        if (t.kind !== 'guard') continue
        expect(t.target!).not.toBe(previous)
        previous = t.target!
      }
    }
  })

  it('refuses speech from the dead or outside discussion', () => {
    const night = endIntro(createGameWithRoles('normal', roles))
    expect(() => say(night, 1, 1, { type: 'remark' })).toThrow()
    const day = resolveNight(night, { kill: 7, guard: 6, inspect: 0 })
    expect(() => say(day, 7, 1, { type: 'remark' })).toThrow()
  })

  it('personalities depend on seed and difficulty only, and hard liars lie better', () => {
    expect(createPersonalities('x', 'normal')).toEqual(createPersonalities('x', 'normal'))
    const mean = (d: 'normal' | 'hard') =>
      seeds(200).flatMap((s) => createPersonalities(s, d)).reduce((sum, p) => sum + p.deceit, 0) / 1600
    expect(mean('hard')).toBeGreaterThan(mean('normal') + 0.15)
  })
})
