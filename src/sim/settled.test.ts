import { describe, expect, it } from 'vitest'
import { decideBallot, decideRecount, decideSpeech, type Decision } from '../brain/decide.ts'
import { attackedBy, claimedIn, heldRoles, mayBeSeer, readFacts, reasonsAgainst, stanceOn } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { suspicionOf } from '../brain/suspicion.ts'
import { topicsOf } from '../brain/topic.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, playerView, resolveDrag, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, PublicEvent, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`settled${i}`, level))
  cache.set(level, known)
  return known
}

const [WOLF, FRIEND, SEER, GUARD, JESTER, DOUBTER, ALLY, OTHER, QUIET, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((state, [who, intent]) => say(state, who, 1, intent), s)
const ballots = (s: GameState, votes: Readonly<Record<number, PlayerId>>) => {
  const open = endDiscussion(s)
  const list = Object.entries(votes).map(([voter, target]) => ({ voter: Number(voter), target }))
  return resolveVote(list.reduce((state, { voter, target }) => say(state, voter, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), open), list)
}

/** The seer names the wolf, the wolf claims to be the seer instead, and the village votes the wolf out. */
function exposed(roles = ROLES, mode: Difficulty = 'normal'): GameState {
  const met = roles.reduce((s, _, id) => say(s, id, 'intro', { type: 'introduce', role: 'villager' }), createGameWithRoles(mode, roles))
  const morning = resolveNight(endIntro(met), { kill: VICTIM, guard: GUARD, inspect: WOLF })
  const talked = talk(morning, [
    [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
    [WOLF, { type: 'claim_result', night: 1, target: SEER, isWolf: true }],
    [DOUBTER, { type: 'dispute', target: SEER, role: 'seer' }],
    [ALLY, { type: 'side', with: SEER, against: WOLF }],
  ])
  return ballots(talked, { [SEER]: WOLF, [GUARD]: WOLF, [ALLY]: WOLF, [OTHER]: WOLF, [QUIET]: WOLF, [WOLF]: SEER, [FRIEND]: SEER, [DOUBTER]: SEER, [JESTER]: SEER })
}
/** The morning after, with the seer dead or alive. */
const after = (seerLives: boolean) => resolveNight(exposed(), { kill: seerLives ? QUIET : SEER, guard: OTHER, inspect: JESTER })
const facts = (s: GameState) => readFacts(playerView(s, OTHER))
/** What one character would do in the same spot, over many moods and temperaments. */
function often<T>(s: GameState, id: PlayerId, decide: (view: ReturnType<typeof playerView>, p: ReturnType<typeof createPersonalities>[number], rng: ReturnType<typeof createRng>) => T, n = 120): T[] {
  return Array.from({ length: n }, (_, i) => decide(playerView(s, id), createPersonalities(`m${i}`, 'normal')[id]!, createRng(`m${i}`, 'mood')))
}
const intents = (list: readonly (Decision<SpeechIntent> | null)[]) => list.flatMap((d) => (d ? [d.value] : []))
const about = (i: SpeechIntent, id: PlayerId) =>
  ('target' in i && i.target === id) || (i.type === 'side' && (i.with === id || i.against === id)) || ('reason' in i && 'seer' in i.reason && i.reason.seer === id)

describe('once a vote has shown who was telling the truth', () => {
  it('everyone knows who the real seer was, and whose word is worthless', () => {
    for (const lives of [true, false]) {
      expect(facts(after(lives)).provenSeer).toBe(SEER)
      expect([...facts(after(lives)).discredited]).toEqual([WOLF])
    }
  })

  it('naming a wolf who was already exposed proves nothing', () => {
    const late = talk(after(true), [[JESTER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }]])
    expect(facts(late).provenSeer).toBe(SEER)
    const roles: Role[] = ['wolf', 'wolf', 'villager', 'bodyguard', 'jester', 'seer', 'villager', 'villager', 'villager', 'villager']
    const quiet = resolveNight(endIntro(createGameWithRoles('normal', roles)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
    const out = ballots(quiet, { 1: 2, 0: 2, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 })
    const next = talk(resolveNight(out, { kill: QUIET, guard: OTHER, inspect: 1 }), [[2, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }]])
    expect(readFacts(playerView(next, 6)).provenSeer).toBeNull()
  })

  it('nobody repeats what the exposed wolf said about the seer', () => {
    const s = after(true)
    expect(reasonsAgainst(facts(s), OTHER, SEER).map((r) => r.kind)).not.toContain('seer_said')
    expect(topicsOf(facts(s), 2).some((t) => t.subject === SEER && t.kind === 'wolf_claim')).toBe(false)
    for (const id of [GUARD, DOUBTER, ALLY, OTHER]) for (const i of intents(often(s, id, decideSpeech))) expect(attackedBy(i), JSON.stringify(i)).not.toBe(SEER)
    for (const id of [GUARD, DOUBTER, ALLY, OTHER]) for (const d of often(endDiscussion(s), id, decideBallot)) expect(d.value.target).not.toBe(SEER)
  })

  it.each([true, false])('the table talks about it first thing in the morning, seer alive: %s', (lives) => {
    const s = after(lives)
    expect(topicsOf(facts(s), 2)[0]).toMatchObject({ kind: 'seer_proved', subject: SEER, by: WOLF })
    for (const id of [GUARD, DOUBTER, ALLY, OTHER, FRIEND]) {
      const first = intents(often(s, id, decideSpeech))
      expect(share(first.map((i) => about(i, SEER)))).toBeGreaterThan(0.8)
    }
  })

  it('asks the people who voted for the real seer to explain themselves', () => {
    const s = after(false)
    for (const id of [FRIEND, DOUBTER]) expect(reasonsAgainst(facts(s), OTHER, id)).toContainEqual({ kind: 'voted_seer', day: 1, seer: SEER })
    expect(reasonsAgainst(facts(s), OTHER, DOUBTER)).toContainEqual({ kind: 'doubted_seer', day: 1, seer: SEER })
    const talked = talk(s, [[ALLY, { type: 'credit', target: SEER, wolf: WOLF }]])
    const said = intents(often(talked, OTHER, decideSpeech))
    expect(share(said.map((i) => i.type === 'accuse' && i.reason.kind === 'voted_seer'))).toBeGreaterThan(0.3)
  })

  it('makes them more suspect than those who voted the wolf out', () => {
    const s = after(false)
    for (let i = 0; i < 20; i++) {
      const view = playerView(s, OTHER)
      const score = suspicionOf(view, readFacts(view), { ...createPersonalities(`v${i}`, 'normal')[OTHER]!, wit: 0.5 })
      expect(Math.min(score[FRIEND]!, score[DOUBTER]!)).toBeGreaterThan(Math.max(score[GUARD]!, score[ALLY]!))
    }
  })

  it('knows a later claim to the same role is false', () => {
    for (const lives of [true, false]) {
      const s = talk(after(lives), [
        [ALLY, { type: 'credit', target: SEER, wolf: WOLF }],
        [OTHER, { type: 'credit', target: SEER, wolf: WOLF }],
        [JESTER, { type: 'claim_result', night: 2, target: ALLY, isWolf: false }],
      ])
      const reasons = reasonsAgainst(facts(s), OTHER, JESTER)
      expect(reasons).toContainEqual({ kind: 'fake_seer', seer: SEER })
      expect(reasons.map((r) => r.kind)).not.toContain('same_role')
      for (const id of [GUARD, DOUBTER, ALLY]) for (const i of intents(often(s, id, decideSpeech))) {
        expect(i.type === 'defend' && i.target === JESTER, JSON.stringify(i)).toBe(false)
        expect(i.type === 'side' && i.with === JESTER, JSON.stringify(i)).toBe(false)
      }
    }
  })

  it('a wolf does not pose as the seer once the real one is known', () => {
    for (const lives of [true, false]) for (const i of intents(often(after(lives), FRIEND, decideSpeech, 400))) expect(i.type).not.toBe('claim_result')
  })
})

describe('someone who says they are the jester', () => {
  /** Everyone has voted for the jester, who only then says so. */
  const late = (speaks: boolean): GameState => {
    const morning = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: OTHER })
    const votes: Record<number, PlayerId> = { 1: JESTER, 2: JESTER, 3: JESTER, 5: JESTER, 6: JESTER, 7: JESTER, 8: JESTER, 0: DOUBTER, 4: DOUBTER }
    const open = Object.entries(votes).reduce((s, [voter, target]) => say(s, Number(voter), 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), endDiscussion(morning))
    return speaks ? say(open, JESTER, 'rebuttal', { type: 'claim_role', role: 'jester' }) : open
  }
  const moves = (s: GameState, id: PlayerId) => share(often(s, id, decideRecount, 200).map((d) => d !== null))

  it('makes some voters think again even when nobody else has many votes', () => {
    for (const id of [GUARD, ALLY, OTHER]) {
      expect(moves(late(true), id)).toBeGreaterThan(0.3)
      expect(moves(late(true), id)).toBeLessThan(0.95)
    }
  })

  it('scares the wolves most, since they lose as well', () => {
    expect(moves(late(true), FRIEND)).toBeGreaterThan(0.6)
    const morning = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: OTHER })
    const s = talk(morning, [
      [JESTER, { type: 'claim_role', role: 'jester' }],
      [ALLY, { type: 'accuse', target: JESTER, reason: { kind: 'gut' } }],
      [OTHER, { type: 'accuse', target: JESTER, reason: { kind: 'gut' } }],
      [DOUBTER, { type: 'accuse', target: ALLY, reason: { kind: 'gut' } }],
    ])
    expect(share(often(endDiscussion(s), FRIEND, decideBallot, 200).map((d) => d.value.target === JESTER))).toBeLessThan(0.15)
  })
})

describe('lies that came out', () => {
  const morning = () => resolveNight(exposed(), { kill: QUIET, guard: OTHER, inspect: JESTER })

  it('holds it against whoever admits to a false role, and lets their rival off', () => {
    const s = talk(morning(), [
      [GUARD, { type: 'claim_role', role: 'bodyguard' }],
      [FRIEND, { type: 'contest', target: GUARD, role: 'bodyguard' }],
      [FRIEND, { type: 'claim_role', role: 'villager' }],
    ])
    expect(reasonsAgainst(facts(s), OTHER, FRIEND)).toContainEqual({ kind: 'retracted', role: 'bodyguard' })
    expect(reasonsAgainst(facts(s), OTHER, GUARD).map((r) => r.kind)).not.toContain('same_role')
    for (const d of often(endDiscussion(s), OTHER, decideBallot)) expect(d.value.target).not.toBe(GUARD)
  })

  it('chasing a player who turned out to be a wolf is nothing to be blamed for', () => {
    const before = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: OTHER })
    const chased = talk(before, [
      [ALLY, { type: 'accuse', target: WOLF, reason: { kind: 'gut' } }],
      [ALLY, { type: 'press', target: WOLF, reason: { kind: 'gut' } }],
      [ALLY, { type: 'accuse', target: WOLF, reason: { kind: 'gut' } }],
    ])
    const out = ballots(chased, { 0: 5, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 })
    const s = resolveNight(out, { kill: QUIET, guard: OTHER, inspect: GUARD })
    const kinds = reasonsAgainst(facts(s), OTHER, ALLY).map((r) => r.kind)
    for (const kind of ['hounded', 'no_reason', 'followed']) expect(kinds).not.toContain(kind)
  })

  it('someone who claims to be the seer never leans on another one', () => {
    const before = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
    const s = talk(before, [
      [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
      [JESTER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }],
    ])
    expect(reasonsAgainst(readFacts(playerView(s, JESTER)), JESTER, WOLF).map((r) => r.kind)).not.toContain('seer_said')
  })

  it('two proven liars are not two candidates for the role', () => {
    const before = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
    const lies = talk(before, [
      [WOLF, { type: 'claim_result', night: 1, target: QUIET, isWolf: true }],
      [JESTER, { type: 'claim_result', night: 1, target: QUIET, isWolf: true }],
    ])
    const s = resolveNight(ballots(lies, { 0: 8, 1: 8, 2: 8, 3: 8, 4: 8, 5: 8, 6: 8, 7: 0, 8: 0 }), { kill: ALLY, guard: OTHER, inspect: WOLF })
    expect(topicsOf(facts(s), 2).map((t) => t.kind)).toEqual(['false_claim', 'false_claim'])
  })

  it('a player the proven seer cleared says so when accused', () => {
    const s = talk(resolveNight(exposed(), { kill: SEER, guard: OTHER, inspect: JESTER }), [])
    const cleared = talk(exposedAfterClearing(), [[ALLY, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }]])
    expect(facts(s).provenSeer).toBe(SEER)
    const answers = intents(often(cleared, OTHER, decideSpeech)).filter((i) => i.type === 'deny')
    expect(answers.length).toBeGreaterThan(20)
    for (const i of answers) expect(i).toMatchObject({ clearedBy: SEER })
  })

  /** The same story, but the seer also cleared one villager before dying. */
  function exposedAfterClearing(): GameState {
    const met = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
    const talked = talk(met, [
      [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
      [SEER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }],
    ])
    return resolveNight(ballots(talked, { 0: 2, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }), { kill: SEER, guard: OTHER, inspect: JESTER })
  }
})

describe('who believes which seer', () => {
  const morning = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: OTHER })
  const scores = (s: GameState, id: PlayerId) => Array.from({ length: 20 }, (_, i) => suspicionOf(playerView(s, id), readFacts(playerView(s, id)), { ...createPersonalities(`b${i}`, 'normal')[id]!, wit: 0.5 }))
  /** Two people claim to be the seer. One cleared `OTHER`, who knows that much is true. */
  const claimed = () => talk(morning(), [
    [FRIEND, { type: 'claim_result', night: 1, target: SEER, isWolf: true }],
    [SEER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }],
  ])

  it('people lean towards whoever was right about them', () => {
    const plain = scores(talk(morning(), [[SEER, { type: 'claim_result', night: 1, target: ALLY, isWolf: false }]]), OTHER)
    const mine = scores(talk(morning(), [[SEER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }]]), OTHER)
    for (const [i, score] of mine.entries()) expect(score[SEER]!).toBeLessThan(plain[i]![SEER]!)
  })

  it('two wolves never claim to be the seer at the same time', () => {
    const s = talk(claimed(), [[SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }]])
    for (const i of intents(often(s, WOLF, decideSpeech, 400))) expect(i.type === 'claim_result' || (i.type === 'contest' && i.role === 'seer'), JSON.stringify(i)).toBe(false)
  })

  it('nobody backs a rival after standing by the first one the same day', () => {
    const s = talk(claimed(), [
      [ALLY, { type: 'side', with: SEER, against: FRIEND }],
      [FRIEND, { type: 'claim_result', night: 1, target: SEER, isWolf: true }],
    ])
    for (const i of intents(often(s, ALLY, decideSpeech, 300))) expect('reason' in i && i.reason.kind === 'seer_said' && i.reason.by === FRIEND, JSON.stringify(i)).toBe(false)
  })

  it('a seer who cleared their own rival is not blamed when that rival dies', () => {
    const story = (clears: boolean) => resolveNight(ballots(talk(morning(), [
      [JESTER, { type: 'claim_result', night: 1, target: ALLY, isWolf: false }],
      [SEER, { type: 'claim_result', night: 1, target: clears ? JESTER : ALLY, isWolf: false }],
    ]), { 0: 8, 1: 8, 2: 8, 3: 8, 4: 8, 5: 8, 6: 8, 7: 0, 8: 0 }), { kill: JESTER, guard: OTHER, inspect: WOLF })
    const [blamed, trusted] = [scores(story(false), OTHER), scores(story(true), OTHER)]
    for (const [i, score] of trusted.entries()) expect(score[SEER]!).toBeLessThan(blamed[i]![SEER]! - 0.5)
  })

  it('a claim counts for more once whoever made it is known to be no wolf', () => {
    const named = talk(morning(), [[SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }]])
    const s = resolveNight(ballots(named, { 0: 2, 1: 2, 2: 0, 3: 2, 4: 2, 5: 2, 6: 0, 7: 0, 8: 2 }), { kill: QUIET, guard: OTHER })
    for (const [i, score] of scores(s, OTHER).entries()) expect(score[WOLF]!).toBeGreaterThan(scores(named, OTHER)[i]![WOLF]! + 0.4)
    const said = intents(often(s, OTHER, decideSpeech, 200)).filter((i) => 'target' in i && i.target === WOLF)
    expect(share(said.map((i) => i.type === 'defend'))).toBeLessThan(0.1)
  })

  it('whoever takes up a role only after its first holder has gone is asked why', () => {
    const first = talk(morning(), [[SEER, { type: 'claim_result', night: 1, target: ALLY, isWolf: false }]])
    const gone = resolveNight(ballots(first, { 0: 8, 1: 8, 2: 8, 3: 8, 4: 8, 5: 8, 6: 8, 7: 0, 8: 0 }), { kill: SEER, guard: OTHER, inspect: WOLF })
    const s = talk(gone, [[WOLF, { type: 'claim_result', night: 2, target: ALLY, isWolf: true }]])
    const reasons = reasonsAgainst(facts(s), OTHER, WOLF)
    expect(reasons).toContainEqual({ kind: 'late_claim', role: 'seer', after: SEER })
    expect(reasons.map((r) => r.kind)).not.toContain('same_role')
    for (const score of scores(s, OTHER)) expect(score[WOLF]!).toBeGreaterThan(score[ALLY]! + 1)
  })

  it('nobody votes for a seer they stood by an hour ago', () => {
    const s = talk(claimed(), [[ALLY, { type: 'side', with: SEER, against: FRIEND }]])
    expect(share(often(endDiscussion(s), ALLY, decideBallot, 300).map((d) => d.value.target === SEER))).toBe(0)
  })

  it('two people do not go on bickering while others fight over who the seer is', () => {
    const s = talk(morning(), [
      [ALLY, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }],
      [OTHER, { type: 'accuse', target: ALLY, reason: { kind: 'gut' } }],
      [SEER, { type: 'claim_result', night: 1, target: QUIET, isWolf: false }],
      [FRIEND, { type: 'claim_result', night: 1, target: GUARD, isWolf: false }],
      [ALLY, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }],
    ])
    const next = intents(often(s, OTHER, decideSpeech, 200))
    expect(share(next.map((i) => about(i, SEER) || about(i, FRIEND)))).toBeGreaterThan(0.5)
  })

  it('an inspection that clears someone under fire gets an answer from the table', () => {
    const fire = talk(morning(), [
      [ALLY, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }],
      [DOUBTER, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }],
      [GUARD, { type: 'accuse', target: OTHER, reason: { kind: 'gut' } }],
      [SEER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }],
    ])
    expect(topicsOf(facts(fire), 1)[0]).toMatchObject({ kind: 'clearing', subject: OTHER, by: SEER })
    for (const id of [ALLY, DOUBTER, GUARD, QUIET]) {
      const next = intents(often(fire, id, decideSpeech))
      expect(share(next.map((i) => (i.type === 'defend' && i.target === OTHER && i.reason.kind === 'cleared') || (i.type === 'dispute' && i.target === SEER)))).toBeGreaterThan(0.7)
      expect(next.some((i) => i.type === 'defend')).toBe(true)
    }
  })

  it('someone who goes on after the real seer is known looks like a jester, not a wolf', () => {
    const s = talk(after(false), [
      [ALLY, { type: 'credit', target: SEER, wolf: WOLF }],
      [JESTER, { type: 'claim_result', night: 2, target: ALLY, isWolf: true }],
    ])
    const votes = often(endDiscussion(s), OTHER, decideBallot, 200).map((d) => d.value.target === JESTER)
    expect(share(votes)).toBeLessThan(0.35)
  })
})

describe('voting the way an exposed wolf did', () => {
  /** The wolf is voted out. `JESTER` voted with the wolf, `QUIET` went their own way. */
  const story = (speakerToo = false) => {
    const before = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: OTHER })
    return resolveNight(ballots(before, { 0: DOUBTER, 1: 0, 2: 0, 3: 0, 4: DOUBTER, 5: 0, 6: 0, 7: speakerToo ? DOUBTER : 0, 8: ALLY }), { kill: DOUBTER, guard: OTHER, inspect: GUARD })
  }

  it('is something to be asked about, and voting for anyone else is not', () => {
    const kinds = (id: PlayerId) => reasonsAgainst(facts(story()), OTHER, id).map((r) => r.kind)
    expect(reasonsAgainst(facts(story()), OTHER, JESTER)).toContainEqual({ kind: 'voted_with_wolf', day: 1, wolf: WOLF })
    for (const id of [SEER, ALLY, QUIET]) expect(kinds(id)).not.toContain('voted_with_wolf')
  })

  it('is not something to hold against others after doing it too', () => {
    expect(reasonsAgainst(facts(story(true)), OTHER, JESTER).map((r) => r.kind)).not.toContain('voted_with_wolf')
  })

  it('looks worse than a vote that merely missed', () => {
    const view = playerView(story(), OTHER)
    for (let i = 0; i < 20; i++) {
      const p = createPersonalities(`w${i}`, 'normal')[OTHER]!
      const bare = (id: PlayerId) => suspicionOf(view, readFacts(view), p)[id]!
      const before = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: OTHER })
      const start = suspicionOf(playerView(before, OTHER), readFacts(playerView(before, OTHER)), p)
      expect(bare(JESTER) - start[JESTER]!).toBeGreaterThan(bare(QUIET) - start[QUIET]! + 0.5)
    }
  })

  it.each(['normal', 'hard'] as const)('is brought up the next day more often than not, in %s', (level) => {
    const raised: boolean[] = []
    for (const { state } of games(level)) {
      for (const e of state.events) {
        if (e.type !== 'vote' || !e.wolf) continue
        const choice = e.votes.find((v) => v.voter === e.eliminated)!.target
        const next = state.events.filter((s): s is Speech => s.type === 'speech' && s.day === e.day + 1)
        for (const v of e.votes) {
          if (v.voter === e.eliminated || v.target !== choice || !next.some((s) => s.speaker === v.voter)) continue
          raised.push(next.some(({ intent }) => 'reason' in intent && intent.target === v.voter && (intent.reason.kind === 'voted_with_wolf' || intent.reason.kind === 'voted_seer')))
        }
      }
    }
    expect(raised.length).toBeGreaterThan(30)
    expect(share(raised)).toBeGreaterThan(0.5)
  })
})

describe('taking sides over one role', () => {
  it('goes against a claimant when a rival’s inspection is held against them, whatever is asked afterwards', () => {
    const s = talk(resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF }), [
      [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
      [WOLF, { type: 'claim_result', night: 1, target: SEER, isWolf: true }],
      [ALLY, { type: 'accuse', target: WOLF, reason: { kind: 'seer_said', by: SEER } }],
      [ALLY, { type: 'press', target: SEER, reason: { kind: 'dodged', day: 1 } }],
      [DOUBTER, { type: 'accuse', target: WOLF, reason: { kind: 'seer_said', by: SEER } }],
      [DOUBTER, { type: 'press', target: SEER, reason: { kind: 'hid_role' } }],
    ])
    for (const id of [ALLY, DOUBTER]) {
      expect(stanceOn(facts(s), id, WOLF, 1)).toBe('against')
      expect(stanceOn(facts(s), id, SEER, 1)).toBe('for')
    }
  })

  const claimsGuard = () => talk(resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF }), [
    [WOLF, { type: 'claim_role', role: 'bodyguard' }],
    [GUARD, { type: 'contest', target: WOLF, role: 'bodyguard' }],
    [ALLY, { type: 'side', with: WOLF, against: GUARD }],
    [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
  ])

  it('says nothing about who the seer is', () => {
    expect(stanceOn(facts(claimsGuard()), ALLY, WOLF, 1)).toBeNull()
    const next = intents(often(claimsGuard(), ALLY, decideSpeech, 200))
    expect(share(next.map((i) => ('reason' in i && i.reason.kind === 'seer_said') || (i.type === 'side' && i.with === SEER)))).toBeGreaterThan(0.6)
  })

  it('a side taken before someone claimed to be the seer is no doubt about them', () => {
    const met = resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
    const talked = talk(met, [
      [ALLY, { type: 'side', with: OTHER, against: SEER }],
      [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
    ])
    const s = resolveNight(ballots(talked, { 0: 5, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }), { kill: QUIET, guard: OTHER, inspect: GUARD })
    expect(reasonsAgainst(facts(s), OTHER, ALLY).map((r) => r.kind)).not.toContain('doubted_seer')
  })

  it.each(LEVELS)('villagers do not vote for someone they last spoke up for, unless something big came out, in %s', (level) => {
    let flips = 0
    let votes = 0
    for (const { state } of games(level)) {
      for (const e of state.events) {
        if (e.type !== 'vote') continue
        const today = state.events.filter((s): s is Speech => s.type === 'speech' && s.day === e.day)
        for (const { voter, target } of e.votes) {
          if (state.players[voter]!.role !== 'villager' || today.some((s) => s.speaker === voter && s.intent.type === 'snap')) continue
          votes++
          const last = today.findLastIndex(({ speaker, intent }) => speaker === voter && intent.type !== 'vote' && (('target' in intent && intent.target === target) || (intent.type === 'side' && (intent.with === target || intent.against === target))))
          const { intent } = today[last] ?? {}
          if (!intent || !(intent.type === 'defend' || (intent.type === 'side' && intent.with === target))) continue
          const news = today.slice(last + 1).some((s) => (s.intent.type === 'claim_result' && s.intent.target === target) || (s.speaker === target && (s.intent.type === 'snap' || claimedIn(s.intent) !== null)))
          if (!news) flips++
        }
      }
    }
    expect(flips / votes).toBeLessThan(0.01)
  })
})

describe('second thoughts about a jester', () => {
  const morning = () => resolveNight(endIntro(createGameWithRoles('normal', ROLES)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
  const votesFor = (s: GameState, id: PlayerId, target: PlayerId) => share(often(endDiscussion(s), id, decideBallot, 200).map((d) => d.value.target === target))

  it('a wolf named by an unchallenged seer does not get away by claiming to be the jester', () => {
    const s = talk(morning(), [
      [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
      [WOLF, { type: 'claim_role', role: 'jester' }],
    ])
    expect(votesFor(s, OTHER, WOLF)).toBeGreaterThan(0.75)
  })

  it('three people claiming to be the jester are each less convincing than one', () => {
    const accused = [[ALLY, { type: 'accuse', target: WOLF, reason: { kind: 'gut' } }], [GUARD, { type: 'accuse', target: WOLF, reason: { kind: 'gut' } }]] as const
    const one = talk(morning(), [[WOLF, { type: 'claim_role', role: 'jester' }], ...accused])
    const three = talk(morning(), [[WOLF, { type: 'claim_role', role: 'jester' }], [DOUBTER, { type: 'contest', target: WOLF, role: 'jester' }], [QUIET, { type: 'contest', target: WOLF, role: 'jester' }], ...accused])
    expect(votesFor(three, OTHER, WOLF)).toBeGreaterThan(votesFor(one, OTHER, WOLF))
  })

  it('someone who warned about a jester yesterday has not forgotten it today', () => {
    const story = (warns: boolean) => {
      const first = talk(morning(), [[JESTER, { type: 'claim_role', role: 'jester' }], ...(warns ? ([[OTHER, { type: 'warn', target: JESTER }]] as const) : [])])
      const next = resolveNight(ballots(first, { 0: 8, 1: 8, 2: 8, 3: 8, 4: 8, 5: 8, 6: 8, 7: 0, 8: 0 }), { kill: ALLY, guard: OTHER, inspect: GUARD })
      return talk(next, [[DOUBTER, { type: 'accuse', target: JESTER, reason: { kind: 'gut' } }], [GUARD, { type: 'accuse', target: JESTER, reason: { kind: 'gut' } }]])
    }
    expect(votesFor(story(true), OTHER, JESTER)).toBeLessThan(votesFor(story(false), OTHER, JESTER))
    expect(share(intents(often(story(true), OTHER, decideSpeech, 200)).map((i) => i.type === 'warn'))).toBeGreaterThan(0.2)
  })

  it('standing up for someone the speaker says they inspected needs no other excuse', () => {
    const s = talk(morning(), [
      [SEER, { type: 'defend', target: ALLY, reason: { kind: 'gut' } }],
      [SEER, { type: 'claim_result', night: 1, target: ALLY, isWolf: false }],
    ])
    expect(reasonsAgainst(facts(s), OTHER, SEER).map((r) => r.kind)).not.toContain('vouched')
  })

  it('someone who claims to be the seer does not take another one at their word', () => {
    const s = talk(morning(), [
      [JESTER, { type: 'claim_result', night: 1, target: ALLY, isWolf: false }],
      [SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }],
    ])
    for (const i of intents(often(s, JESTER, decideSpeech, 300))) expect('reason' in i && i.reason.kind === 'seer_said' && i.reason.by === SEER, JSON.stringify(i)).toBe(false)
  })

  it.each(LEVELS)('someone usually mentions the risk when a self-declared jester is about to go, in %s', (level) => {
    const warned: boolean[] = []
    for (const { state } of games(level)) {
      const jesters = new Set<PlayerId>()
      for (const [at, e] of state.events.entries()) {
        if (e.type === 'speech') {
          const role = claimedIn(e.intent)
          if (role === 'jester') jesters.add(e.speaker)
          else if (role !== null) jesters.delete(e.speaker)
        }
        if (e.type !== 'vote') continue
        const known = readFacts({ ...state, events: state.events.slice(0, at) })
        for (const id of jesters) {
          if (e.votes.filter((v) => v.target === id).length < 3) continue
          if (known.claims.some((c) => c.isWolf && c.target === id && mayBeSeer(known, c.speaker))) continue
          warned.push(state.events.some((s) => s.type === 'speech' && s.day === e.day && s.intent.type === 'warn' && s.intent.target === id))
        }
      }
    }
    expect(warned.length).toBeGreaterThan(20)
    expect(share(warned)).toBeGreaterThan(0.6)
  })

  it('the word of a seer who took the claim back is worth nothing', () => {
    const s = talk(morning(), [
      [WOLF, { type: 'claim_result', night: 1, target: SEER, isWolf: true }],
      [WOLF, { type: 'claim_role', role: 'villager' }],
    ])
    expect(reasonsAgainst(facts(s), OTHER, SEER).map((r) => r.kind)).not.toContain('seer_said')
    expect(reasonsAgainst(facts(s), WOLF, SEER).map((r) => r.kind)).not.toContain('seer_said')
  })

  it('nobody who was rightly cleared calls that seer a fake', () => {
    const s = talk(morning(), [[SEER, { type: 'claim_result', night: 1, target: OTHER, isWolf: false }]])
    for (const i of intents(often(s, OTHER, decideSpeech, 300))) expect(i.type === 'dispute' && i.target === SEER, JSON.stringify(i)).toBe(false)
  })
})

describe('the cub is gone', () => {
  it('nobody can threaten with it any more', () => {
    const roles: Role[] = ['cub', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
    const s = resolveNight(resolveDrag(exposed(roles, 'hard'), QUIET), { kill: OTHER, guard: ALLY, inspect: FRIEND })
    const named = talk(s, [[SEER, { type: 'claim_result', night: 2, target: FRIEND, isWolf: true }]])
    for (const i of intents(often(named, FRIEND, decideSpeech, 400))) expect(i.type).not.toBe('threaten')
  })
})

describe('in whole games', () => {
  /** Walks through a game line by line, with the facts as they were just before each line. */
  function* lines(level: Difficulty) {
    for (const g of games(level)) for (const [at, e] of g.state.events.entries()) {
      if (e.type !== 'speech') continue
      const past = g.state.events.slice(0, at)
      yield { g, at, line: e as Speech, past }
    }
  }

  it.each(LEVELS)('nobody trusts, repeats or competes with an exposed wolf, in %s', (level) => {
    for (const { line, past } of lines(level)) {
      const caught = new Set(past.flatMap((e) => (e.type === 'vote' && e.wolf ? [e.eliminated] : [])))
      const { intent } = line
      if (!('reason' in intent) || caught.size === 0) continue
      if (intent.reason.kind === 'seer_said') expect(caught.has(intent.reason.by)).toBe(false)
      if (intent.reason.kind === 'same_role' && intent.reason.role !== 'cub') expect(caught.has(intent.reason.with)).toBe(false)
    }
  })

  it.each(LEVELS)('nobody blames a vote they cast themselves, in %s', (level) => {
    for (const { line, past } of lines(level)) {
      const { intent } = line
      if (!('reason' in intent) || (intent.reason.kind !== 'voted_for' && intent.reason.kind !== 'voted_seer')) continue
      const { reason } = intent
      const against = reason.kind === 'voted_for' ? reason.against : reason.seer
      const mine = past.some((e) => e.type === 'vote' && e.day === reason.day && e.votes.some((v) => v.voter === line.speaker && v.target === against))
      expect(mine).toBe(false)
    }
  })

  it.each(LEVELS)('nobody rests a case on a seer they just called a fake, in %s', (level) => {
    for (const { line, past } of lines(level)) {
      const { intent } = line
      if (!('reason' in intent) || intent.reason.kind !== 'seer_said' || intent.type === 'press') continue
      const { by } = intent.reason
      const stance = past.findLast((e): e is Speech => e.type === 'speech' && e.day === line.day && e.speaker === line.speaker && ((e.intent.type === 'dispute' && e.intent.target === by && e.intent.role === 'seer') || (e.intent.type === 'side' && (e.intent.against === by || e.intent.with === by) && heldRoles(past.slice(0, past.indexOf(e)).filter((x): x is Speech => x.type === 'speech')).get(by)?.role === 'seer')))
      if (stance) expect(stance.intent.type === 'side' && stance.intent.with === by).toBe(true)
      // Nor on the rival of a seer they just stood by.
      const relied = past.findLast((e): e is Speech => e.type === 'speech' && e.day === line.day && e.speaker === line.speaker && 'reason' in e.intent && e.intent.reason.kind === 'seer_said')
      if (relied && 'reason' in relied.intent && relied.intent.reason.kind === 'seer_said' && relied.intent.type !== 'question' && line.intent.type !== 'vote' && by !== line.speaker) expect(relied.intent.reason.by).toBe(by)
    }
  })

  it.each(LEVELS)('nobody turns on someone they stood up for the same day unless something new came out, in %s', (level) => {
    for (const { line, past } of lines(level)) {
      if (line.intent.type !== 'accuse') continue
      const { target } = line.intent
      const today = past.filter((e): e is Speech => e.type === 'speech' && e.day === line.day)
      const stood = today.findLastIndex((e) => e.speaker === line.speaker && e.intent.type === 'defend' && e.intent.target === target)
      if (stood < 0) continue
      const news = today.slice(stood + 1).some((e) => (e.intent.type === 'claim_result' && e.intent.target === target) || (e.speaker === target && (e.intent.type !== 'deny' || e.intent.slip !== undefined)) || ('target' in e.intent && e.intent.target === line.speaker && e.speaker === target))
      expect(news, JSON.stringify(line)).toBe(true)
    }
  })

  it.each(LEVELS)('nobody changes their vote while blaming someone for doing so, in %s', (level) => {
    for (const { line } of lines(level)) {
      const { intent } = line
      if (intent.type === 'vote' && intent.from !== null) expect(intent.reason.kind === 'moved_vote' && intent.reason.day === line.day).toBe(false)
    }
  })

  it('nobody claims to be the cub after it was voted out', () => {
    for (const { line, past } of lines('hard')) if (line.intent.type === 'threaten') expect(past.some((e) => e.type === 'drag')).toBe(false)
  })

  it.each(LEVELS)('the seer who was right is named the next morning, in %s', (level) => {
    const named: boolean[] = []
    for (const g of games(level)) {
      const claims = g.state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type === 'claim_result' && e.intent.isWolf)
      for (const e of g.state.events) {
        if (e.type !== 'vote' || !e.wolf) continue
        const right = new Set(claims.filter((c) => c.day <= e.day && c.intent.type === 'claim_result' && c.intent.target === e.eliminated).map((c) => c.speaker))
        const morning = g.state.events.filter((s): s is Speech => s.type === 'speech' && s.day === e.day + 1 && s.round === 1)
        if (right.size !== 1 || morning.length === 0) continue
        const [seer] = right
        if (readFacts({ ...g.state, events: g.state.events.slice(0, g.state.events.indexOf(morning[0]!)) }).provenSeer !== seer) continue
        named.push(morning.some((s) => about(s.intent, seer!) || s.speaker === seer))
      }
    }
    if (level !== 'easy') expect(named.length).toBeGreaterThan(20)
    if (named.length > 0) expect(share(named)).toBeGreaterThan(0.95)
  })

  it('being proven right is strong evidence, but a lucky guess is still possible', () => {
    const real = (['normal', 'hard'] as const).flatMap((level) => games(level).flatMap((g) => {
      const { provenSeer } = readFacts(g.state)
      return provenSeer === null ? [] : [g.state.players[provenSeer]!.role]
    }))
    expect(share(real.map((r) => r === 'seer'))).toBeGreaterThan(0.85)
    expect(real.every((r) => !isWolf(r))).toBe(true)
  })
})
