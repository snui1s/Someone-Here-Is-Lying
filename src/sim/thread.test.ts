import { describe, expect, it } from 'vitest'
import { decideArgument, decideChat, decideSpeech } from '../brain/decide.ts'
import { answersTo, attackedBy, readFacts, reasonsAgainst, settles, speaksFor, strikes, unanswered } from '../brain/facts.ts'
import { createPersonalities, CUNNING } from '../brain/personality.ts'
import { isNews, linkOf, peopleIn, putTo } from '../brain/thread.ts'
import { createGameWithRoles, endIntro, isWolf, playerView, publicGame, resolveNight, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, FriendPair, GameState, PlayerId, PublicEvent, Role, Round, SpeechIntent } from '../engine/types.ts'
import { freeToArgue, nextSpeaker } from './argue.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
function games(level: Difficulty): PlayedGame[] {
  const known = cache.get(level) ?? Array.from({ length: 150 }, (_, i) => playGame(`thread${i}`, level))
  cache.set(level, known)
  return known
}
/** Everything said, apart from a gasp or a joke here and there: nobody takes those up. */
const speeches = (g: PlayedGame) => g.state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const isOpen = (intent: SpeechIntent) => intent.type === 'question' && intent.reason.kind === 'gut'
const DISCUSSION: readonly Round[] = ['chat', 1, 2, 'clash', 'rebuttal']
/** Every line of open talk with the one right before it in the same round. */
const pairs = (level: Difficulty) =>
  games(level).flatMap((g) => {
    const all = speeches(g)
    return all.flatMap((s, i) => {
      const before = all[i - 1]
      return before && before.day === s.day && before.round === s.round && DISCUSSION.includes(s.round) ? [{ g, before, s, past: all.slice(0, i) }] : []
    })
  })

describe('whoever is asked answers right away', () => {
  it.each(LEVELS)('in the very next line, in %s', (level) => {
    const answered = games(level).flatMap((g) => {
      const all = speeches(g)
      return all.flatMap((s, i) => {
        const [asked, next] = [putTo(s.intent), all[i + 1]]
        if (asked === null || next?.day !== s.day) return []
        return [next.speaker === asked && (next.intent.type === 'snap' || linkOf(s, next) === 'reply')]
      })
    })
    expect(answered.length).toBeGreaterThan(300)
    expect(share(answered)).toBeGreaterThanOrEqual(0.8)
  })

  it.each(LEVELS)('with a line on top of their turn if need be, at most three a round and never for anything else, in %s', (level) => {
    let extras = 0
    for (const g of games(level)) {
      const all = speeches(g)
      const gone = new Set<PlayerId>()
      const rounds = new Map<string, { readonly alive: readonly PlayerId[]; readonly spoken: PlayerId[]; extra: number }>()
      for (const e of g.state.events) {
        if (e.type === 'dawn' && e.died !== null) gone.add(e.died)
        if (e.type === 'vote' && e.eliminated !== null) gone.add(e.eliminated)
        if (e.type === 'drag') gone.add(e.victim)
        // An outburst or a gasp comes on top of one's turn.
        if (e.type !== 'speech' || e.intent.type === 'snap' || e.intent.type === 'react' || (e.round !== 1 && e.round !== 2)) continue
        const key = `${e.day}:${e.round}`
        const round = rounds.get(key) ?? { alive: g.state.players.map((p) => p.id).filter((id) => !gone.has(id)), spoken: [], extra: 0 }
        rounds.set(key, round)
        expect(gone.has(e.speaker)).toBe(false)
        if (round.spoken.includes(e.speaker)) {
          round.extra++
          extras++
          expect(putTo(all[all.indexOf(e) - 1]!.intent)).toBe(e.speaker)
        }
        round.spoken.push(e.speaker)
      }
      for (const { alive, spoken, extra } of rounds.values()) {
        expect(extra).toBeLessThanOrEqual(3)
        expect([...new Set(spoken)].sort()).toEqual([...alive].sort())
      }
    }
    expect(extras).toBeGreaterThan(50)
  })
})

describe('keeping to the matter at hand', () => {
  it.each(LEVELS)('news gets a word from the next speaker, in %s', (level) => {
    const heeded = pairs(level).flatMap(({ before, s }) => (isNews(before.intent) ? [linkOf(before, s) !== 'jump'] : []))
    expect(heeded.length).toBeGreaterThan(100)
    expect(share(heeded)).toBeGreaterThanOrEqual(0.85)
  })

  it.each(LEVELS)('few lines have nothing to do with the one before, in %s', (level) => {
    // A passing remark names nobody, but is worded about the line before it.
    const isPassing = ({ intent }: Speech) => intent.type === 'remark' && !intent.note
    expect(share(pairs(level).map(({ before, s }) => linkOf(before, s) === 'jump' && !isPassing(s)))).toBeLessThanOrEqual(0.2)
  })

  it.each(LEVELS)('hardly anyone follows up on their own line, not even when a new round begins, in %s', (level) => {
    const next = games(level).flatMap((g) => speeches(g).flatMap((s, i, all) => {
      const before = all[i - 1]
      return before?.day === s.day && before.round !== s.round && DISCUSSION.includes(s.round) && s.intent.type !== 'snap' ? [s.speaker === before.speaker] : []
    }))
    expect(next.length).toBeGreaterThan(300)
    expect(share(next)).toBeLessThan(0.02)
  })
})

describe('an open question', () => {
  /** Every open question that got an answer in the very next line. */
  const replies = (level: Difficulty) => pairs(level).filter(({ before, s }) => isOpen(before.intent) && putTo(before.intent) === s.speaker)

  it.each(LEVELS)('is answered with a name about half the time once there is something to go by, in %s', (level) => {
    const named = replies(level).flatMap(({ before, s }) => (s.day > 0 ? [s.intent.type === 'accuse' && s.intent.answers === before.speaker] : []))
    expect(named.length).toBeGreaterThan(40)
    expect(share(named)).toBeGreaterThanOrEqual(0.3)
    expect(share(named)).toBeLessThanOrEqual(0.7)
  })

  it.each(LEVELS)('gets no name on the first morning, when the only thing to accuse anyone of is a role two people claim, in %s', (level) => {
    for (const g of games(level)) for (const { day, intent } of speeches(g)) {
      if (day === 0 && intent.type === 'accuse') expect([intent.answers, intent.reason.kind]).toEqual([undefined, 'same_role'])
    }
  })

  it.each(LEVELS)('is never answered with a name that makes no sense, in %s', (level) => {
    let seen = 0
    for (const g of games(level)) {
      const all = speeches(g)
      all.forEach((s, i) => {
        if (s.intent.type !== 'accuse' || s.intent.answers === undefined) return
        seen++
        const { target, answers } = s.intent
        const before = all[i - 1]!
        // It goes to whoever asked just now, or asked again just now.
        expect([before.speaker, putTo(before.intent), before.day]).toEqual([answers, s.speaker, s.day])
        const asked = all.slice(0, i).findLast((x) => x.speaker === answers && x.intent.type !== 'press' && attackedBy(x.intent) === s.speaker)!
        // Or for the name someone says they know, or what they make of a name that was thrown out.
        const isAboutName = asked.intent.type === 'question' && asked.intent.reason.kind === 'meant_you' && asked.intent.reason.about === target
        // Or for one of two, or what they make of somebody in particular.
        const isTried = asked.intent.type === 'question' && (asked.intent.reason.kind === 'choose' || asked.intent.reason.kind === 'sounding')
        expect(isOpen(asked.intent) || isAboutName || isTried || (asked.intent.type === 'question' && asked.intent.reason.kind === 'withheld')).toBe(true)
        expect([answers, s.speaker]).not.toContain(target)
        const { role } = g.state.players[s.speaker]!
        // Only the most cunning wolves name one of their own, and only when they are being tried.
        if (isWolf(role) && !(isTried && g.personalities[s.speaker]!.wit >= CUNNING)) expect(isWolf(g.state.players[target]!.role)).toBe(false)
        expect(all.slice(0, i).some((x) => x.day === s.day && x.speaker === s.speaker && speaksFor(x.intent, target))).toBe(false)
      })
    }
    expect(seen).toBeGreaterThan(40)
  })
})

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PARTNER, SEER, GUARD, , ME, ASKER, OTHER, THIRD, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const met = (friends: readonly FriendPair[] = []) => ROLES.reduce((s, _, id) => say(s, id, 'intro', { type: 'introduce', role: 'villager' }), createGameWithRoles('normal', ROLES, friends))
const morning = (friends?: readonly FriendPair[]) => resolveNight(endIntro(met(friends)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
const talk = (s: GameState, lines: readonly (readonly [PlayerId, SpeechIntent])[], round: Round = 1) => lines.reduce((state, [who, intent]) => say(state, who, round, intent), s)
const often = (s: GameState, id: PlayerId, decide: typeof decideSpeech = decideSpeech): SpeechIntent[] =>
  Array.from({ length: 200 }, (_, i) => decide(playerView(s, id), createPersonalities(`q${i}`, 'normal')[id]!, createRng(`q${i}`, 'mood')).value)
const accuse = (target: PlayerId): SpeechIntent => ({ type: 'accuse', target, reason: { kind: 'gut' } })
const ask = (target: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'gut' } })
const pointed = (target: PlayerId): SpeechIntent => ({ type: 'question', target, reason: { kind: 'changed_story', was: 'villager', now: 'seer' } })
const factsOf = (s: GameState) => readFacts(publicGame(s))

describe('what someone says who has just been asked', () => {
  it.each([['decideSpeech', decideSpeech], ['decideArgument', decideArgument]] as const)('answers that person and nobody else, whatever else is waiting (%s)', (_, decide) => {
    const s = talk(morning(), [[OTHER, accuse(ME)], [THIRD, accuse(ME)], [ASKER, pointed(ME)]])
    for (const i of often(s, ME, decide)) {
      expect(settles(i, ASKER), JSON.stringify(i)).toBe(true)
      if (i.type === 'deny') expect([i.accuser, i.also]).toEqual([ASKER, undefined])
    }
    // The others are still owed an answer.
    const answered = talk(s, [[ME, { type: 'deny', accuser: ASKER }]])
    expect(unanswered(factsOf(answered), ME, 1).map((w) => w.speaker)).toEqual([OTHER, THIRD])
  })

  it.each([WOLF, SEER, GUARD])('holds for every role (%i)', (id) => {
    const s = talk(morning(), [[OTHER, accuse(id)], [ASKER, pointed(id)]])
    for (const decide of [decideSpeech, decideArgument]) for (const i of often(s, id, decide)) expect(settles(i, ASKER), JSON.stringify(i)).toBe(true)
  })

  it('answers whoever asked on the first morning as well', () => {
    const s = talk(met(), [[OTHER, { type: 'question', target: ME, reason: { kind: 'friend' } }], [ASKER, ask(ME)]], 'chat')
    for (const i of often(s, ME, decideChat)) if (i.type === 'deny') expect([i.accuser, i.also]).toEqual([ASKER, undefined])
  })

  it('answers a friend who begs for help before anything else', () => {
    const s = talk(morning([[ME, ASKER]]), [[OTHER, accuse(ASKER)], [THIRD, accuse(ASKER)], [THIRD, accuse(ME)], [ASKER, { type: 'plead', target: ME }]])
    for (const i of often(s, ME)) expect(speaksFor(i, ASKER) || (i.type === 'refuse' && i.target === ASKER), JSON.stringify(i)).toBe(true)
  })

  it('turns to whoever spoke last first when several people wait and nobody asked', () => {
    const s = talk(morning(), [[OTHER, { type: 'accuse', target: ME, reason: { kind: 'changed_story', was: 'villager', now: 'seer' } }], [ASKER, accuse(ME)]])
    const answers = often(s, ME).filter((i) => i.type === 'deny')
    expect(answers.length).toBeGreaterThan(50)
    for (const i of answers) expect(i).toMatchObject({ accuser: ASKER, also: [OTHER] })
  })
})

describe('what someone says who has not been asked', () => {
  const about = (i: SpeechIntent, ...ids: PlayerId[]) => peopleIn(i).some((id) => ids.includes(id))
  const news: [string, SpeechIntent][] = [
    ['a role', { type: 'claim_role', role: 'bodyguard' }],
    ['an inspection', { type: 'claim_result', night: 1, target: THIRD, isWolf: false }],
    ['an outburst', { type: 'snap', target: THIRD, blurt: null }],
    ['a night without a death', { type: 'claim_guard', night: 1, target: THIRD }],
  ]

  it.each(news)('takes up %s before mourning a friend or going after anyone else', (_, intent) => {
    const s = talk(morning([[ME, VICTIM]]), [[ASKER, accuse(GUARD)], [OTHER, intent]])
    const next = often(s, ME)
    expect(share(next.map((i) => about(i, OTHER, THIRD)))).toBeGreaterThan(0.7)
    expect(share(next.map((i) => i.type === 'mourn'))).toBeLessThan(0.25)
    // With nothing new on the table, the friend comes first.
    expect(share(often(talk(morning([[ME, VICTIM]]), [[ASKER, accuse(GUARD)]]), ME).map((i) => i.type === 'mourn'))).toBeGreaterThan(0.6)
  })

  it('stays with those the last line was about rather than with a hotter matter', () => {
    const quarrels = [[OTHER, accuse(GUARD)], [THIRD, accuse(GUARD)], [ASKER, accuse(SEER)]] as const
    const next = often(talk(morning(), quarrels), ME)
    expect(share(next.map((i) => about(i, SEER, ASKER)))).toBeGreaterThan(share(next.map((i) => about(i, GUARD) && !about(i, SEER, ASKER))) * 1.5)
  })
})

describe('a name given in answer', () => {
  const asked = () => talk(morning(), [[OTHER, accuse(THIRD)], [ASKER, ask(ME)]])
  const named: SpeechIntent = { type: 'accuse', target: THIRD, reason: { kind: 'gut' }, answers: ASKER }

  it('settles the question, is heard as an answer, and dodges nothing', () => {
    const s = talk(asked(), [[ME, named]])
    expect(unanswered(factsOf(s), ME, 1)).toEqual([])
    expect(answersTo(factsOf(s), ASKER, 1).map((a) => a.speaker)).toEqual([ME])
    expect(reasonsAgainst(factsOf(s), OTHER, ME).map((r) => r.kind)).not.toContain('dodged')
    const vague = talk(asked(), [[ME, { type: 'deny', accuser: ASKER }]])
    expect(reasonsAgainst(factsOf(vague), OTHER, ME).map((r) => r.kind)).toContain('dodged')
  })

  it('leaves whoever asked nothing more to ask', () => {
    for (const i of often(talk(asked(), [[ME, named]]), ASKER, decideArgument)) expect(i.type === 'press' && i.target === ME, JSON.stringify(i)).toBe(false)
  })

  it('comes more readily from the bold', () => {
    const rate = (boldness: number) =>
      share(Array.from({ length: 200 }, (_, i) => decideSpeech(playerView(asked(), ME), { ...createPersonalities(`q${i}`, 'normal')[ME]!, boldness }, createRng(`q${i}`, 'mood')).value).map((i) => i.type === 'accuse' && i.answers === ASKER))
    expect(rate(0.9)).toBeGreaterThan(rate(0.1) + 0.1)
  })

  it('never gives a packmate away', () => {
    for (const i of often(asked(), WOLF)) expect('target' in i && i.target === PARTNER && i.type === 'accuse' && i.answers !== undefined).toBe(false)
  })
})

describe('who speaks next', () => {
  const people = createPersonalities('next', 'normal')
  const everyone = ROLES.map((_, id) => id).filter((id) => id !== VICTIM)
  const picks = (s: GameState, candidates: readonly PlayerId[]) => Array.from({ length: 300 }, (_, i) => nextSpeaker(publicGame(s), 1, people, candidates, createRng(`n${i}`, 'order')))

  it('is nearly always whoever was just asked, even after having said a lot', () => {
    const s = talk(morning(), [[OTHER, accuse(THIRD)], [ASKER, ask(ME)]])
    const free = freeToArgue(publicGame(s), 1, [ME, THIRD, ME, OTHER, ME, ASKER])
    expect(free).toContain(ME)
    const asked = share(picks(s, free).map((id) => id === ME))
    expect(asked).toBeGreaterThan(0.84)
    expect(asked).toBeLessThan(1)
    expect(freeToArgue(publicGame(talk(s, [[ME, { type: 'deny', accuser: ASKER }], [OTHER, { type: 'remark' }]])), 1, [ME, THIRD, ME, OTHER, ME, ASKER])).not.toContain(ME)
  })

  it('is still whoever was named a wolf when both wait', () => {
    const s = talk(morning(), [[SEER, { type: 'claim_result', night: 1, target: WOLF, isWolf: true }], [ASKER, ask(ME)]])
    expect(share(picks(s, everyone.filter((id) => id !== ASKER)).map((id) => id === WOLF))).toBeGreaterThan(0.6)
  })

  it('is rather someone who lost a friend overnight than anyone else when the day begins', () => {
    const first = (friends: readonly FriendPair[]) => share(picks(morning(friends), everyone).map((id) => id === ME))
    expect(first([[ME, VICTIM]])).toBeGreaterThan(first([]) * 3)
  })

  it('is rather someone the last line was about than someone it was not', () => {
    const s = talk(morning(), [[ASKER, { type: 'defend', target: ME, reason: { kind: 'gut' } }]])
    const got = picks(s, everyone.filter((id) => id !== ASKER))
    const even = createPersonalities('next', 'normal').map((p) => 0.6 + p.talkative * 0.8)
    const fair = even[ME]! / everyone.filter((id) => id !== ASKER).reduce((sum, id) => sum + even[id]!, 0)
    expect(share(got.map((id) => id === ME))).toBeGreaterThan(fair * 1.2)
  })
})

describe('nobody hogs the floor', () => {
  it.each(LEVELS)('others cut in on two people who go on at each other, unless hardly anyone is left, in %s', (level) => {
    const long = games(level).flatMap((g) => {
      const all = speeches(g)
      return all.flatMap((s, i) => {
        const run = all.slice(i, i + 7)
        const living = new Set(all.filter((x) => x.day === s.day).map((x) => x.speaker)).size
        return living > 4 && DISCUSSION.includes(s.round) && run.length === 7 && run.every((x) => x.day === s.day && x.round === s.round && x.intent.type !== 'snap') ? [new Set(run.map((x) => x.speaker)).size === 2] : []
      })
    })
    expect(long.length).toBeGreaterThan(500)
    expect(share(long)).toBeLessThan(0.001)
  })

  it.each(LEVELS)('the fourth person in a row does not make the same point again, except to answer someone, in %s', (level) => {
    const about = (i: SpeechIntent) => ('reason' in i && (i.type === 'accuse' || i.type === 'question') && i.reason.kind !== 'gut' ? `${i.target}:${i.reason.kind}` : i.type === 'credit' ? `credit ${i.target}` : null)
    for (const g of games(level)) {
      const all = speeches(g)
      all.forEach((s, i) => {
        const run = all.slice(i, i + 4)
        const [point, fourth] = [about(s.intent), run[3]]
        if (point === null || !fourth || run.some((x) => x.day !== s.day || about(x.intent) !== point)) return
        expect(all.slice(0, i + 3).some((x) => x.day === s.day && strikes(x.intent, fourth.speaker) && settles(fourth.intent, x.speaker)), JSON.stringify(run)).toBe(true)
      })
    }
  })
})
