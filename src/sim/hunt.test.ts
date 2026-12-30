import { describe, expect, it } from 'vitest'
import { hunt } from '../brain/hunt.ts'
import { accusersOf, mayBeSeer, readFacts } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { createGameWithRoles, endDiscussion, endIntro, isWolf, NAMES, playerView, publicGame, resolveNight, resolveVote, say } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, Role, SpeechIntent } from '../engine/types.ts'
import { traitsOf, TRAITS } from '../speech/whispers.ts'
import { playGame, type PlayedGame } from './play.ts'

const LEVELS = ['easy', 'normal', 'hard'] as const
const share = (list: readonly boolean[]) => list.filter(Boolean).length / list.length
const cache = new Map<Difficulty, PlayedGame[]>()
const games = (level: Difficulty) => {
  const known = cache.get(level) ?? Array.from({ length: 300 }, (_, i) => playGame(`hunt${i}`, level))
  cache.set(level, known)
  return known
}

const ROLES: Role[] = ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', 'villager', 'villager', 'villager', 'villager', 'villager']
const [WOLF, PACKMATE, SEER, GUARD, , A, B, C, D, VICTIM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
/** The second night, after a day with these lines and a tied vote. */
function secondNight(lines: readonly (readonly [PlayerId, SpeechIntent])[], first: { kill: PlayerId; guard: PlayerId } = { kill: VICTIM, guard: GUARD }): GameState {
  const met = ROLES.reduce((s, _, id) => say(s, id, 'intro', { type: 'introduce', role: 'villager' }), createGameWithRoles('normal', ROLES))
  const day = lines.reduce((s, [who, intent]) => say(s, who, 1, intent), resolveNight(endIntro(met), { ...first, inspect: A }))
  const living = day.players.filter((p) => p.alive).map((p) => p.id)
  return resolveVote(endDiscussion(day), living.map((voter, i) => ({ voter, target: living[(i + 1) % living.length]! })))
}
const nights = (s: GameState, pack: readonly PlayerId[] = [WOLF, PACKMATE], n = 150, wit?: number) =>
  Array.from({ length: n }, (_, i) =>
    hunt(pack.map((id) => {
      const personality = createPersonalities(`h${i}`, 'normal')[id]!
      return { view: playerView(s, id), personality: wit === undefined ? personality : { ...personality, wit }, rng: createRng(`h${i}`, `kill:${id}`) }
    })),
  )

describe('choosing whom to kill', () => {
  it('goes for the one who claims to see, before anyone else, unless the pack is sharp enough to wait', () => {
    const s = secondNight([[SEER, { type: 'claim_result', night: 1, target: A, isWolf: false }]])
    expect(share(nights(s, [WOLF, PACKMATE], 150, 0.3).map((h) => h.target === SEER))).toBeGreaterThan(0.95)
  })

  it('goes for a bodyguard who has come forward when there is no seer to fear', () => {
    const s = secondNight([[GUARD, { type: 'claim_role', role: 'bodyguard' }]])
    expect(share(nights(s).map((h) => h.target === GUARD))).toBeGreaterThan(0.5)
  })

  it('comes back for whoever was saved last night, since nobody can be guarded twice in a row', () => {
    const s = secondNight([], { kill: B, guard: B })
    expect(share(nights(s).map((h) => h.target === B))).toBeGreaterThan(0.8)
  })

  it('leaves someone the table already doubts to the vote', () => {
    const blame = ([A, C, D] as const).map((who) => [who, { type: 'accuse', target: B, reason: { kind: 'quiet' } }] as const)
    const kills = (lines: typeof blame) => share(nights(secondNight(lines)).map((h) => h.target === B))
    expect(kills(blame)).toBeLessThan(kills([]) * 0.7)
  })

  it('is a decision of the whole pack, whoever speaks first', () => {
    const s = secondNight([])
    expect(nights(s, [WOLF, PACKMATE]).map((h) => h.target)).toEqual(nights(s, [PACKMATE, WOLF]).map((h) => h.target))
    const alone = nights(s, [WOLF])
    expect(share(nights(s).map((h, i) => h.target !== alone[i]!.target))).toBeGreaterThan(0.1)
  })

  it('never picks one of their own', () => {
    for (const level of LEVELS) for (const { thoughts, state } of games(level)) for (const t of thoughts) if (t.kind === 'kill') expect(isWolf(state.players[t.target!]!.role)).toBe(false)
  })

  it('hardly ever spares a living claimant to the seer role in real games, but for the first night after they spoke up', () => {
    for (const level of LEVELS) {
      const picks = games(level).flatMap(({ state, thoughts }) =>
        thoughts.flatMap((t) => {
          if (t.kind !== 'kill') return []
          const at = state.events.findIndex((e) => e.type === 'dawn' && e.day === t.day)
          const facts = readFacts({ ...publicGame(state), events: state.events.slice(0, at) })
          const gone = new Set([...facts.leftAt.keys()])
          const seers = [...facts.seerClaimers].filter((id) => !gone.has(id) && mayBeSeer(facts, id) && !isWolf(state.players[id]!.role))
          const mayWait = level !== 'easy' && seers.some((id) => facts.said[facts.held.get(id)?.since ?? -1]?.day === t.day - 1)
          return seers.length > 0 && !mayWait ? [seers.includes(t.target!)] : []
        }),
      )
      expect(picks.length).toBeGreaterThan(50)
      expect(share(picks), level).toBeGreaterThan(0.85)
    }
  })
})

describe('what the wolves write to each other', () => {
  const chats = (g: PlayedGame) => g.thoughts.flatMap((t) => (t.kind === 'kill' ? [{ target: t.target!, day: t.day, words: g.whispers.filter((w) => w.day === t.day) }] : []))
  const pack = (g: PlayedGame) => g.state.players.filter((p) => isWolf(p.role)).map((p) => p.id)

  it('happens every night, and ends on the one they kill', () => {
    for (const level of LEVELS) for (const g of games(level)) for (const { target, words } of chats(g)) {
      expect(words.length).toBeGreaterThanOrEqual(3)
      expect(words.length).toBeLessThanOrEqual(7)
      const named = words.flatMap((w) => w.words.filter((x) => typeof x === 'number'))
      expect(named.at(-1)).toBe(target)
    }
  })

  it('has both of them speak while both live, and one think alone after that', () => {
    for (const level of LEVELS) for (const g of games(level)) {
      for (const { day, words } of chats(g)) {
        const caught = g.state.events.flatMap((e) => (e.type === 'vote' && e.wolf && e.day < day ? [e.eliminated] : []))
        expect([...new Set(words.map((w) => w.by))].sort()).toEqual(pack(g).filter((id) => !caught.includes(id)).sort())
      }
    }
  })

  it('has them take turns, and nobody talk to themselves', () => {
    for (const g of [...games('normal'), ...games('hard')]) g.whispers.forEach((w, i, all) => {
      const before = all[i - 1]
      if (before?.day !== w.day || new Set(all.filter((x) => x.day === w.day).map((x) => x.by)).size < 2) return
      expect(w.by, `${before.words.join('')} / ${w.words.join('')}`).not.toBe(before.by)
    })
  })

  it('sometimes argues over two names, and sometimes agrees at once', () => {
    const names = [...games('normal'), ...games('hard')].flatMap(chats).filter(({ words }) => new Set(words.map((w) => w.by)).size > 1)
      .map(({ words }) => new Set(words.flatMap((w) => w.words.filter((x) => typeof x === 'number'))).size)
    expect(share(names.map((n) => n >= 2))).toBeGreaterThan(0.25)
    expect(share(names.map((n) => n === 1))).toBeGreaterThan(0.1)
    expect(Math.max(...names)).toBeLessThanOrEqual(3)
  })

  it('writes no name, gives away no voice, and never speaks of friends or of itself', () => {
    const lines = LEVELS.flatMap((level) => games(level).flatMap((g) => g.whispers.flatMap((w) => w.words.filter((x) => typeof x === 'string'))))
    expect(lines.length).toBeGreaterThan(1000)
    for (const line of lines) {
      for (const name of NAMES) expect(line).not.toContain(name)
      expect(line).not.toMatch(/ครับ|ค่ะ|คะ( |$)|จ้ะ|จ๊ะ|ผม|หนู|ฉัน|กู|(?<!เ)ข้า|(?<!เ)ป้า|พี่|น้อง|เพื่อน|สนิท/)
      expect(line).not.toMatch(/(ว่า|โหวต|สงสัย|จ้อง|จับ)(เรา|พวกเรา)/)
      expect(line).not.toMatch(/ในใจ|บทจริง|ชนะ|ผู้หยั่งรู้|หยั่งรู้|ตัวตลก|ลูกหมาป่า/)
    }
  })

  it('says something specific only when it fits at least three living players', () => {
    let seen = 0
    for (const level of LEVELS) for (const g of games(level)) for (const w of g.whispers) {
      if (!w.trait) continue
      seen++
      const at = g.state.events.findIndex((e) => e.type === 'dawn' && e.day === w.day)
      const before = g.state.events.slice(0, at)
      const gone = new Set(before.flatMap((e) => (e.type === 'dawn' ? [e.died] : e.type === 'vote' ? [e.eliminated] : e.type === 'drag' ? [e.victim] : [])))
      const past = { ...publicGame(g.state), players: publicGame(g.state).players.map((p) => ({ ...p, alive: !gone.has(p.id) })), events: before }
      const facts = readFacts(past)
      const fits = facts.alive.filter((id) => traitsOf(facts, id, w.day).includes(w.trait!.kind))
      expect(fits.length).toBeGreaterThanOrEqual(3)
      expect(fits).toContain(w.trait.of)
      if (w.trait.kind === 'doubted') expect(accusersOf(facts, w.trait.of, w.day - 1).length).toBeGreaterThan(0)
    }
    expect(seen).toBeGreaterThan(200)
    expect(TRAITS.length).toBeGreaterThan(2)
  })

  it('says at most one specific thing about a person in a night, since two together may leave a single name', () => {
    let seen = 0
    for (const level of LEVELS) for (const g of games(level)) for (const { words } of chats(g)) {
      const described = words.flatMap((w) => (w.trait ? [w.trait.of] : []))
      seen += described.length
      expect(new Set(described).size).toBe(described.length)
    }
    expect(seen).toBeGreaterThan(200)
  })

  it('speaks of a failed attack only when everyone saw that nobody died', () => {
    // Said after a night with a death, it would tell the audience that the dead one was the bodyguard.
    let seen = 0
    for (const level of LEVELS) for (const g of games(level)) for (const w of g.whispers) {
      if (!/พลาดไป|รอดได้|กลับไปเก็บ/.test(w.words.join(''))) continue
      seen++
      expect(g.state.events).toContainEqual({ type: 'dawn', day: w.day - 1, died: null })
    }
    expect(seen).toBeGreaterThan(30)
  })

  it('sounds the same whichever wolf is typing', () => {
    // How often each wording is used must not depend on the name behind it.
    const by = new Map<PlayerId, number[]>()
    for (const g of [...games('normal'), ...games('hard')]) for (const w of g.whispers) by.set(w.by, [...(by.get(w.by) ?? []), w.words.join('').length])
    const means = [...by.values()].filter((l) => l.length > 100).map((l) => l.reduce((a, b) => a + b, 0) / l.length)
    expect(means.length).toBe(10)
    expect(Math.max(...means) - Math.min(...means)).toBeLessThan(4)
  })

  it('is heard by nobody at the table', () => {
    const g = games('normal')[0]!
    for (const { id } of g.state.players) expect(JSON.stringify(playerView(g.state, id))).not.toMatch(/whisper|trait/)
    expect(JSON.stringify(g.state)).not.toMatch(/whisper/)
  })
})
