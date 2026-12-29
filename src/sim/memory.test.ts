import { describe, expect, it } from 'vitest'
import { decideSpeech } from '../brain/decide.ts'
import { isNews } from '../brain/thread.ts'
import { attackedBy, claimedIn, heldRoles, isMild, readFacts, reasonsAgainst, speaksFor, strikes, struckBy, turnsOn } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { createGameWithRoles, endDiscussion, endIntro, playerView, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import { ROLE_NAME } from '../speech/phrases.ts'
import { TemplateRenderer } from '../speech/renderer.ts'
import type { Difficulty, FriendPair, GameState, PlayerId, PublicEvent, Reason, Role, SpeechIntent } from '../engine/types.ts'
import { playGame, type PlayedGame } from './play.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
const LEVELS = ['easy', 'normal', 'hard'] as const
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 120 }, (_, i) => playGame(`memory${i}`, level))
  cache.set(level, known)
  return known
}
const speeches = ({ state }: PlayedGame) => state.events.filter((e): e is Speech => e.type === 'speech' && e.intent.type !== 'react')
/** Every line that holds something against someone, with everything said before it. Pressing on repeats a point that was checked when it was made. */
const charges = (level: Difficulty) =>
  games(level).flatMap((g) =>
    speeches(g).flatMap(({ day, speaker, intent }, i, all) =>
      'reason' in intent && (intent.type === 'accuse' || intent.type === 'question' || intent.type === 'vote') ? [{ g, day, speaker, target: intent.target, reason: intent.reason, past: all.slice(0, i) }] : []))

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, , SEER, GUARD, JESTER, A, B, C, D, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const morning = (friends: readonly FriendPair[] = []) => resolveNight(endIntro(createGameWithRoles('normal', ROLES, friends)), { kill: VICTIM, guard: GUARD, inspect: WOLF })
const talk = (s: GameState, ...lines: readonly (readonly [PlayerId, SpeechIntent])[]) => lines.reduce((now, [id, intent]) => say(now, id, 1, intent), s)
/** The table votes the bodyguard out, apart from those who choose otherwise, and somebody dies at night. */
const nextMorning = (s: GameState, kill: PlayerId = JESTER, votes: Readonly<Record<number, PlayerId>> = {}) => {
  const list = s.players.filter((p) => p.alive).map(({ id }) => ({ voter: id, target: votes[id] ?? (id === GUARD ? JESTER : GUARD) }))
  const declared = list.reduce((now, { voter, target }) => say(now, voter, 'ballot', { type: 'vote', target, reason: { kind: 'gut' }, from: null }), endDiscussion(s))
  return resolveNight(resolveVote(declared, list), { kill, inspect: 1 })
}
const kindsAgainst = (s: GameState, speaker: PlayerId, target: PlayerId) => reasonsAgainst(readFacts(playerView(s, speaker)), speaker, target).map((r) => r.kind)
const lines = (s: GameState, id: PlayerId, n = 300): SpeechIntent[] =>
  Array.from({ length: n }, (_, i) => decideSpeech(playerView(s, id), createPersonalities(`y${i}`, 'normal')[id]!, createRng(`y${i}`, 'mood')).value)
const accuse = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'accuse', target, reason })
const ask = (target: PlayerId, reason: Reason = { kind: 'gut' }): SpeechIntent => ({ type: 'question', target, reason })
const defend = (target: PlayerId): SpeechIntent => ({ type: 'defend', target, reason: { kind: 'gut' } })

/** Went after them in so many words. A pointed question will do. */
const stand = (intent: SpeechIntent, id: PlayerId) => strikes(intent, id) && !isMild(intent)

describe('who went after someone first', () => {
  // Game 4 of the read-through: มะลิ was the first to challenge พลอย, and the whole table told her the next day that she had only gone along.
  const pointed = ask(D, { kind: 'no_reason', day: 1, against: C })
  const crowd = [[B, accuse(D)], [C, accuse(D)], [A, accuse(D)]] as const

  it('is not told the next day that they waited for the others', () => {
    const [led, joined] = [[[A, pointed] as const, ...crowd], [[A, ask(D)] as const, ...crowd]].map((said) => nextMorning(talk(morning(), ...said)))
    expect(kindsAgainst(led!, SEER, A)).not.toContain('followed')
    // Asking someone what they think is no challenge.
    expect(kindsAgainst(joined!, SEER, A)).toContain('followed')
  })

  it('cannot complain that the other one came after them', () => {
    const s = talk(morning(), [A, ask(B, { kind: 'dodged', day: 1 })], [B, accuse(A)])
    expect(kindsAgainst(s, A, B)).not.toContain('accused_me')
    expect(kindsAgainst(talk(morning(), [B, accuse(A)], [A, accuse(B)]), A, B)).toContain('accused_me')
  })

  it('is the one who turned on their friend, whatever the friend said afterwards', () => {
    const friends: FriendPair[] = [[A, B]]
    const s = talk(morning(friends), [A, accuse(B)], [B, accuse(A)])
    expect(kindsAgainst(s, C, A)).not.toContain('friend_doubts')
    expect(kindsAgainst(s, C, B)).toContain('friend_doubts')
    expect(kindsAgainst(s, A, B)).not.toContain('betrayed_me')
    expect(kindsAgainst(s, B, A)).toContain('betrayed_me')
  })

  it.each(LEVELS)('is remembered in whole games, in %s', (level) => {
    for (const { g, speaker, target, reason, past } of charges(level)) {
      const on = 'day' in reason ? past.filter((s) => s.day === reason.day) : []
      const first = (by: PlayerId, id: PlayerId) => on.findIndex((s) => s.speaker === by && stand(s.intent, id))
      const told = JSON.stringify([g.state.players[speaker]!.name, reason, past.length])
      if (reason.kind === 'followed') {
        const before = on.slice(0, first(target, reason.against)).filter((s) => s.intent.type === 'accuse' && s.intent.target === reason.against)
        expect(new Set(before.map((s) => s.speaker)).size, told).toBeGreaterThanOrEqual(2)
      }
      if (reason.kind === 'switched') expect(first(target, reason.from), told).toBeLessThan(first(target, reason.to))
      if (reason.kind === 'accused_me' || reason.kind === 'betrayed_me') {
        const mine = first(speaker, target)
        if (mine >= 0) expect(first(target, speaker), told).toBeLessThan(mine)
      }
      if (reason.kind === 'friend_doubts') {
        const turned = (by: PlayerId, on: PlayerId) => past.findIndex((s) => s.day > 0 && s.speaker === by && turnsOn(s.intent, on))
        // Unless the two of them made up in between.
        const [theirs, friends] = [turned(target, reason.by), turned(reason.by, target)]
        if (theirs >= 0 && theirs < friends) expect(past.slice(theirs, friends + 1).some((s) => (s.speaker === target && speaksFor(s.intent, reason.by)) || (s.speaker === reason.by && speaksFor(s.intent, target))) || past.some((s, i) => i > friends && s.speaker === target && speaksFor(s.intent, reason.by)), told).toBe(true)
      }
    }
  })
})

describe('what somebody really said', () => {
  it('standing up for someone nobody was after is not coming to their defence', () => {
    // Game 1: "ใครว่าต้นกล้า เธอก็ออกมาแก้ตัวแทน", though nobody had said a word against ต้นกล้า.
    const claim: SpeechIntent = { type: 'claim_result', night: 1, target: C, isWolf: false }
    expect(kindsAgainst(talk(morning(), [SEER, claim], [A, defend(SEER)]), B, A)).not.toContain('vouched')
    expect(kindsAgainst(talk(morning(), [SEER, claim], [C, { type: 'dispute', target: SEER, role: 'seer' }], [A, defend(SEER)]), B, A)).toContain('vouched')
  })

  it('a reason given later in the day is a reason', () => {
    // Game 3: อาร์ม had a hunch about ฟ้าใส, then voted for her because she had changed her story.
    const hunch = talk(morning(), [A, accuse(D)])
    expect(kindsAgainst(hunch, B, A)).toContain('no_reason')
    expect(kindsAgainst(talk(hunch, [A, accuse(D, { kind: 'dodged', day: 1 })]), B, A)).not.toContain('no_reason')
  })

  it('nobody blames a hunch they went along with', () => {
    const next = nextMorning(talk(morning(), [A, accuse(D)]), JESTER, { [C]: D })
    expect(kindsAgainst(next, C, A)).not.toContain('no_reason')
    expect(kindsAgainst(next, SEER, A)).toContain('no_reason')
  })

  it('whoever has given the name they kept is not asked for it', () => {
    // Game 3: มะลิ had named ตะวัน three lines before พลอย asked her to come out with the name.
    const dares = (s: GameState) => lines(s, B).some((i) => i.type === 'question' && i.target === A && i.reason.kind === 'withheld')
    const kept = talk(morning(), [A, { type: 'withhold' }], [C, { type: 'remark' }])
    expect(dares(kept)).toBe(true)
    expect(dares(talk(kept, [A, accuse(D)], [C, { type: 'remark' }]))).toBe(false)
  })

  it('a word taken back before the night is no word against anyone', () => {
    const told = nextMorning(talk(morning(), [SEER, accuse(A)]), SEER)
    const taken = nextMorning(talk(morning(), [SEER, accuse(A)], [SEER, { type: 'accept', target: A }], [SEER, defend(A)]), SEER)
    expect(kindsAgainst(told, B, A)).toContain('victim_suspected')
    expect(kindsAgainst(taken, B, A)).not.toContain('victim_suspected')
  })

  it.each(LEVELS)('is what they are held to in whole games, in %s', (level) => {
    for (const { speaker, target, reason, past } of charges(level)) {
      const on = 'day' in reason ? past.filter((s) => s.day === reason.day) : []
      const told = JSON.stringify([speaker, target, reason, past.length])
      if (reason.kind === 'vouched') {
        const stood = on.findIndex((s) => s.speaker === target && s.intent.type === 'defend' && s.intent.target === reason.for && s.intent.reason.kind === 'gut' && on.slice(0, on.indexOf(s)).some((o) => o.speaker !== target && stand(o.intent, reason.for)))
        expect(stood, told).toBeGreaterThanOrEqual(0)
      }
      if (reason.kind === 'no_reason') {
        expect(on.some((s) => s.speaker === target && 'reason' in s.intent && s.intent.type !== 'defend' && s.intent.target === reason.against && !['gut', 'friend', 'crowd'].includes(s.intent.reason.kind)), told).toBe(false)
        expect(on.some((s) => s.speaker === speaker && (s.intent.type === 'accuse' || s.intent.type === 'vote') && s.intent.target === reason.against), told).toBe(false)
      }
      if (reason.kind === 'hounded') expect(on.some((s) => s.speaker === target && s.intent.type !== 'vote' && !isMild(s.intent) && struckBy(s.intent).some((id) => id !== reason.against)), told).toBe(false)
      if (reason.kind === 'withheld') {
        const kept = past.findLastIndex((s) => s.speaker === target && s.intent.type === 'withhold')
        expect(past.slice(kept).some((s) => s.speaker === target && s.intent.type !== 'question' && attackedBy(s.intent) !== null), told).toBe(false)
      }
      if (reason.kind === 'victim_suspected') expect(speaksFor(past.findLast((s) => s.speaker === reason.victim && (stand(s.intent, target) || speaksFor(s.intent, target)))!.intent, target), told).toBe(false)
    }
  })
})

describe('an old story', () => {
  const friends: FriendPair[] = [[A, B]]
  const shielded = () => talk(morning(friends), [C, accuse(B)], [A, { type: 'defend', target: B, reason: { kind: 'friend' } }])
  const later = () => nextMorning(shielded())

  it('is no charge once nobody is after the one they stood up for', () => {
    // Game 7: eight times "you only stood up for ตะวัน because he is your friend", when nobody suspected ตะวัน any more.
    expect(kindsAgainst(shielded(), D, A)).toContain('shielded')
    expect(kindsAgainst(later(), D, A)).not.toContain('shielded')
    expect(kindsAgainst(talk(later(), [C, accuse(B)]), D, A)).toContain('shielded')
  })

  it('of a role taken back is told once, not in two versions', () => {
    const met = ROLES.reduce((s, _, id) => say(s, id, 'intro', { type: 'introduce', role: id === A ? 'bodyguard' : 'villager' }), createGameWithRoles('normal', ROLES))
    const s = talk(resolveNight(endIntro(met), { kill: VICTIM, guard: GUARD, inspect: WOLF }), [A, { type: 'claim_role', role: 'villager' }])
    expect(kindsAgainst(s, B, A)).toContain('retracted')
    expect(kindsAgainst(s, B, A)).not.toContain('changed_story')
  })
})

const MANY = 200
const big = new Map<Difficulty, PlayedGame[]>()
const manyGames = (level: Difficulty) => {
  const known = big.get(level) ?? Array.from({ length: MANY }, (_, i) => playGame(`mend${i}`, level))
  big.set(level, known)
  return known
}
/** Every line of a game with its words, and whether the day's vote had begun. */
const worded = ({ state, lines }: PlayedGame) => {
  let at = 0
  let balloting = false
  return state.events.flatMap((e) => {
    if (e.type === 'dawn') balloting = false
    if (e.type !== 'speech') return []
    balloting ||= e.round === 'ballot'
    return [{ ...e, text: lines[at++]!.text, balloting }]
  })
}
const nameIn = (g: PlayedGame, id: PlayerId) => g.state.players[id]!.name
const render = (s: GameState, speaker: PlayerId, intent: SpeechIntent, n = 200): string[] => {
  const view = playerView(s, speaker)
  return Array.from({ length: n }, (_, i) =>
    new TemplateRenderer(createRng(`w${i}`, 'speech')).render(intent, {
      speaker,
      personality: createPersonalities(`w${i}`, 'normal')[speaker]!,
      names: view.players.map((p) => p.name),
      day: view.day,
      heard: view.events.flatMap((e) => (e.type === 'speech' && e.intent.type !== 'react' ? [e] : [])),
      stress: 0.2,
      living: view.players.filter((p) => p.alive).length,
      wolves: 2,
      died: VICTIM,
      gone: view.players.filter((p) => !p.alive).map((p) => p.id),
      caught: [],
    }))
}
const names = (s: GameState, id: PlayerId) => s.players[id]!.name
const result = (target: PlayerId, isWolf = false): SpeechIntent => ({ type: 'claim_result', night: 1, target, isWolf })
const claimRole = (role: 'villager' | 'bodyguard'): SpeechIntent => ({ type: 'claim_role', role })
const vote = (target: PlayerId, reason: Reason): SpeechIntent => ({ type: 'vote', target, reason, from: null })

describe('a result that was taken back', () => {
  // Chat 6: กวิน owned up to being a plain villager, and the table went on arguing with what he had "seen".
  const s = talk(morning(), [A, result(B)], [C, accuse(B)], [A, claimRole('villager')])

  it('is no longer on the table', () => {
    expect(readFacts(playerView(s, D)).standing).toEqual([])
  })

  it('is not argued against in words', () => {
    for (const intent of [accuse(B), vote(B, { kind: 'gut' })]) {
      for (const line of render(s, D, intent)) expect(line.includes(names(s, A)) && line.includes('ตรวจ'), line).toBe(false)
    }
  })

  it.each(['normal', 'hard'] as const)('is relied on by nobody in whole games, in %s', (level) => {
    const wrong: string[] = []
    for (const g of manyGames(level)) {
      const claimed = new Set<PlayerId>()
      const dropped = new Set<PlayerId>()
      for (const { speaker, intent, text } of worded(g)) {
        for (const id of dropped) {
          const reason = 'reason' in intent ? intent.reason : null
          const relies = (reason?.kind === 'seer_said' && reason.by === id) || (reason?.kind === 'cleared' && reason.seer === id)
          const name = nameIn(g, id)
          const quotes = speaker !== id && new RegExp(`${name}(บอกว่า|จะ)?ตรวจ|ผล(ตรวจ)?(ของ)?${name}(?! ?(ไม่|เป็น))`).test(text) && !/โกหก|ปลอม|หลอก|อ้าง|ถอน|สารภาพ|มั่ว/.test(text) &&
            // Nor is it relied on by whoever is asked about it and answers that.
            !(intent.type === 'deny' && /น่ะเหรอ/.test(text))
          // Charging them with a result that proved wrong is about the lie itself.
          if (relies || (quotes && reason?.kind !== 'false_claim')) wrong.push(`${g.state.players[0]!.name} ${text}`)
        }
        if (intent.type === 'claim_result') claimed.add(speaker)
        const role = intent.type === 'react' ? null : claimedIn(intent)
        if (role === 'seer') dropped.delete(speaker)
        else if (role !== null && intent.type !== 'introduce' && claimed.has(speaker)) dropped.add(speaker)
      }
    }
    expect(wrong.slice(0, 5)).toEqual([])
  }, 60_000)
})

describe('a vote for someone who left some other way', () => {
  // Chat 4: แบงค์ was told he had helped to vote out อาร์ม, who died at night.
  const s = nextMorning(morning(), JESTER, { [A]: JESTER })
  const out = (name: string) => new RegExp(`ทำให้${name}ออก|ช่วยโหวต${name}|โหวต${name}[^ ]*ออก`)

  it('is not said to have voted them out', () => {
    const reason = reasonsAgainst(readFacts(playerView(s, B)), B, A).find((r) => r.kind === 'voted_for' && r.against === JESTER)!
    expect(reason).toBeDefined()
    for (const intent of [accuse(A, reason), ask(A, reason), vote(A, reason)]) {
      for (const line of render(s, B, intent)) expect(line).not.toMatch(out(names(s, JESTER)))
    }
  })

  it.each(['normal', 'hard'] as const)('claims only what happened in whole games, in %s', (level) => {
    const wrong: string[] = []
    for (const g of manyGames(level)) {
      const gone = new Set(g.state.events.flatMap((e) => (e.type === 'vote' && e.eliminated !== null ? [`${e.day}:${e.eliminated}`] : [])))
      for (const { intent, text } of worded(g)) {
        if ('reason' in intent && intent.reason.kind === 'voted_for' && !gone.has(`${intent.reason.day}:${intent.reason.against}`) && out(nameIn(g, intent.reason.against)).test(text)) wrong.push(`${g.state.players[0]!.name} ${text}`)
      }
    }
    expect(wrong.slice(0, 5)).toEqual([])
  }, 60_000)
})


describe('one role claimed by two', () => {
  const ONE_ROLE: readonly Reason['kind'][] = ['same_role', 'late_claim', 'fake_seer']
  // Chat 1: after ฟ้าใส and ต้นกล้า both claimed to be the bodyguard, the whole table said so one by one.
  const s = talk(morning(), [A, claimRole('bodyguard')], [B, claimRole('bodyguard')],
    [C, ask(B, { kind: 'same_role', role: 'bodyguard', with: A })], [D, ask(A, { kind: 'same_role', role: 'bodyguard', with: B })])
  const makesIt = (intent: SpeechIntent) => 'reason' in intent && ONE_ROLE.includes(intent.reason.kind)

  it('is left alone once two others have said so', () => {
    expect(lines(s, SEER).filter(makesIt)).toEqual([])
  })

  it('is no moment to call on the seer to come forward', () => {
    const invites = (state: GameState) => render(state, SEER, { type: 'remark', note: 'cub_gone' }).filter((line) => line.includes('เปิดตัว'))
    expect(invites(morning()).length).toBeGreaterThan(0)
    expect(invites(talk(morning(), [A, { type: 'introduce', role: 'seer' }], [B, { type: 'introduce', role: 'seer' }]))).toEqual([])
  })

  /** Lines in the talk that say it again after two bystanders have, and votes that still spell it out. */
  const repeats = (g: PlayedGame) => {
    const talked: string[] = []
    const spelled: string[] = []
    const said: { speaker: PlayerId; intent: SpeechIntent }[] = []
    let today = 0
    const voices = new Map<string, { speaker: PlayerId; intent: SpeechIntent }[]>()
    for (const { day, speaker, intent, text, balloting, round } of worded(g)) {
      if (day !== today) voices.clear()
      today = day
      if (intent.type !== 'react') said.push({ speaker, intent })
      const held = heldRoles(said)
      for (const role of ['seer', 'bodyguard'] as const) {
        const holders = [...held].filter(([, h]) => h.role === role).map(([id]) => id)
        if (holders.length < 2 || holders.includes(speaker)) continue
        const reason = 'reason' in intent ? intent.reason : null
        const isPoint =
          (reason !== null && (((reason.kind === 'same_role' || reason.kind === 'late_claim') && reason.role === role) || (reason.kind === 'fake_seer' && role === 'seer') || (reason.kind === 'changed_story' && reason.now === role))) ||
          (intent.type === 'dispute' && intent.role === role) || (intent.type === 'side' && holders.includes(intent.against) && holders.includes(intent.with))
        const earlier = voices.get(role) ?? []
        // Taking a side between two says nothing about the role once one of them has dropped it.
        const others = new Set(earlier.filter((v) => v.intent.type !== 'side' || (holders.includes(v.intent.with) && holders.includes(v.intent.against))).map((v) => v.speaker))
        const worn = [...others].filter((id) => id !== speaker && !holders.includes(id)).length >= 2
        // Whoever speaks right after news may still say what it makes of the two.
        const isFresh = isNews(said.at(-2)?.intent ?? { type: 'remark' })
        if (worn && !isFresh && !balloting && round !== 'rebuttal' && (isPoint || (intent.type === 'remark' && text.includes(ROLE_NAME[role]) && !text.includes('ตาย')))) talked.push(`${g.state.players[0]!.name} ${text}`)
        if (worn && balloting && intent.type === 'vote' && isPoint && text.includes(ROLE_NAME[role])) spelled.push(`${g.state.players[0]!.name} ${text}`)
        if (isPoint) voices.set(role, [...earlier, { speaker, intent }])
      }
    }
    return { talked, spelled }
  }

  it.each(['normal', 'hard'] as const)('is not gone over by everyone in whole games, in %s', (level) => {
    const all = manyGames(level).map(repeats)
    const [talked, spelled] = [all.flatMap((r) => r.talked), all.flatMap((r) => r.spelled)]
    expect(talked.slice(0, 5)).toEqual([])
    expect(spelled.slice(0, 5)).toEqual([])
  }, 60_000)
})
