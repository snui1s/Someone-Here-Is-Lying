import { describe, expect, it } from 'vitest'
import { strikes } from '../brain/facts.ts'
import { createPersonalities } from '../brain/personality.ts'
import { MOODS, type TableMood } from '../brain/table.ts'
import { NAMES } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { PlayerId, SpeechIntent } from '../engine/types.ts'
import { EVENINGS } from './moods.ts'
import * as say from './phrases.ts'
import { reactionsOf, type Shock } from './reactions.ts'
import { spend, type Evening, type Line } from './recorded.ts'
import { TemplateRenderer, type SpeechContext } from './renderer.ts'
import { AUNT, callsThem, voiceOf } from './voices.ts'

const EVENINGS_OUT = Array.from({ length: 120 }, (_, i) => spend(`evening-${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!))
const phrasesOf = ({ lines }: Evening) => new Set(lines.flatMap((line) => line.phrases))
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [])

describe('a repertoire for the evening', () => {
  it('shares at most three phrases in ten with the game before', () => {
    const shared = EVENINGS_OUT.slice(1).map((evening, i) => {
      const [before, now] = [phrasesOf(EVENINGS_OUT[i]!), [...phrasesOf(evening)]]
      return now.filter((phrase) => before.has(phrase)).length / now.length
    })
    expect(mean(shared)).toBeLessThan(0.3)
  })

  it('goes through some of a bank before it reaches for the rest, and not the same some every evening', () => {
    const favourites = ['one', 'two', 'three', 'four'].map((seed) => {
      const renderer = new TemplateRenderer(createRng(seed, 'speech'))
      for (let i = 0; i < 60; i++) renderer.render({ type: 'defend', target: 2, reason: { kind: 'gut' } }, contextOf(i % 2 === 0 ? 1 : 3))
      const times = say.DEFEND.map((phrase) => renderer.uses.get(phrase) ?? 0)
      expect(Math.min(...times)).toBeLessThan(Math.max(...times))
      return say.DEFEND.filter((_, i) => times[i] === Math.max(...times)).sort().join()
    })
    expect(new Set(favourites).size).toBeGreaterThan(2)
  })

  it('gives everyone an opener and an ending they keep coming back to, and others on another evening', () => {
    /** The one they use most out of these, and whether that is clearly more often than any other. None at all is a way to end a sentence too. */
    const habit = (lines: readonly string[], options: readonly string[], shows: (line: string, option: string) => boolean) => {
      const [longest, times] = [[...new Set(options)].sort((a, b) => b.length - a.length), new Map<string, number>()]
      for (const line of lines) {
        const used = longest.find((option) => shows(line, option))
        if (used !== undefined) times.set(used, (times.get(used) ?? 0) + 1)
      }
      const [first, second] = [...times].sort(([, a], [, b]) => b - a)
      return first && second ? [{ option: first[0], isClear: first[1] > 1.5 * second[1] }] : []
    }
    const habitsOf = (speaker: PlayerId) =>
      ['one', 'two', 'three', 'four', 'five'].map((seed) => {
        const renderer = new TemplateRenderer(createRng(seed, 'speech'))
        const lines = Array.from({ length: 160 }, (_, i) => renderer.render({ type: 'accuse', target: (speaker + 1 + (i % 9)) % NAMES.length, reason: { kind: 'gut' } }, contextOf(speaker)))
        const { tell, openers } = voiceOf(speaker)
        return { opener: habit(lines, openers.muse, (line, option) => line.startsWith(`${option} `)), ending: habit(lines, tell, (line, option) => line.endsWith(option)) }
      })
    const everyone = NAMES.map((_, id) => habitsOf(id))
    for (const what of ['opener', 'ending'] as const) {
      const all = everyone.map((evenings) => evenings.flatMap((evening) => evening[what])).filter((evenings) => evenings.length > 0)
      expect(all.length, what).toBeGreaterThan(NAMES.length / 2)
      expect(all.flat().filter(({ isClear }) => isClear).length / all.flat().length, what).toBeGreaterThan(0.7)
      expect(all.filter((evenings) => new Set(evenings.map(({ option }) => option)).size > 1).length / all.length, what).toBeGreaterThan(0.7)
    }
  })
})

const PEOPLE = createPersonalities('evening', 'normal')
function contextOf(speaker: PlayerId): SpeechContext {
  return { speaker, personality: PEOPLE[speaker]!, names: NAMES, day: 1, heard: [], stress: 0, living: 10, wolves: 2, died: null, gone: [], caught: [] }
}

describe('a voice of one’s own', () => {
  it('leaves the ready-made phrases of a quarrel to the few they suit', () => {
    const belongs = (phrase: string) => NAMES.some((_, id) => !say.suits(phrase, id))
    const said = EVENINGS_OUT.flatMap(({ lines }) => lines.flatMap(({ phrases, context }) => phrases.filter(belongs).map((phrase) => say.suits(phrase, context.speaker))))
    expect(said.length).toBeGreaterThan(1000)
    expect(said.filter((isTheirs) => isTheirs).length / said.length).toBeGreaterThan(0.8)
    for (const bank of [say.RETORT, say.VOTE, say.VOTE_ALLY, say.VOTE_ECHO, say.PRESS_DODGED, say.PRESS_DOUBT, say.NOT_ME, say.ANSWER_ALL, say.ALREADY_SAID, say.SIDE, say.AGREE]) expect(bank.every(belongs)).toBe(true)
  })

  it('has everyone reach for words of their own first, so that few share a sentence from one game to the next', () => {
    const isLong = (phrase: string) => phrase.replace(/\{\w+\}/g, '').length >= 8
    const speakers = new Map<string, PlayerId[]>()
    for (const { lines } of EVENINGS_OUT) for (const { phrases, context, intent } of lines) if (intent.type !== 'introduce') for (const phrase of phrases) if (isLong(phrase)) speakers.set(phrase, [...(speakers.get(phrase) ?? []), context.speaker])
    const common = [...speakers.values()].filter((by) => by.length >= 10)
    expect(common.length).toBeGreaterThan(200)
    // How much of all that is said with a phrase comes from the three who say it most.
    const share = (by: readonly PlayerId[]) => NAMES.map((_, id) => by.filter((who) => who === id).length).sort((a, b) => b - a).slice(0, 3).reduce((sum, n) => sum + n, 0) / by.length
    expect(mean(common.map(share))).toBeGreaterThan(0.75)
  })

  it('leaves what somebody else said tonight to them', () => {
    const [echoed, all] = EVENINGS_OUT.reduce(([again, total], { lines }) => {
      const by = new Map<string, PlayerId>()
      for (const { phrases, context, intent } of lines) {
        if (intent.type === 'introduce') continue
        for (const phrase of phrases) {
          if (phrase.replace(/\{\w+\}/g, '').length < 12) continue
          total++
          if (by.has(phrase) && by.get(phrase) !== context.speaker) again++
          else by.set(phrase, context.speaker)
        }
      }
      return [again, total]
    }, [0, 0])
    expect(echoed / all).toBeLessThan(0.01)
  })

  it('has everyone call the oldest of them their aunt', () => {
    for (const { lines } of EVENINGS_OUT) for (const { text, context } of lines) if (context.speaker !== AUNT.id && text.includes(NAMES[AUNT.id]!)) expect(text).toContain(`${AUNT.name}${NAMES[AUNT.id]}`)
  })
})

/** Nothing decides what these say but the mood people are in. */
const isOpen = ({ intent }: Line): boolean =>
  intent.type === 'react' || (intent.type === 'remark' && !intent.note) || (intent.type === 'question' && intent.reason.kind === 'gut') || (intent.type === 'vote' && intent.from === null && !intent.betrays)

describe('wording by mood', () => {
  const everyday = new Set([...leaves(say), ...NAMES.flatMap((_, id) => [...leaves(voiceOf(id)), ...leaves(reactionsOf(id))])])
  /** What only this kind of evening could have brought up. */
  const own = new Map(MOODS.map((mood) => [mood, new Set(leaves(EVENINGS[mood]).filter((phrase) => !everyday.has(phrase)))]))

  it.each(MOODS)('colours a clear share of what people are free to say (%s)', (mood) => {
    const open = EVENINGS_OUT.filter((evening) => evening.mood === mood).flatMap(({ lines }) => lines.filter(isOpen))
    const share = open.filter(({ phrases }) => phrases.some((phrase) => own.get(mood)!.has(phrase))).length / open.length
    expect(share).toBeGreaterThan(0.18)
    expect(share).toBeLessThan(0.5)
  })

  it('never borrows from another kind of evening', () => {
    for (const evening of EVENINGS_OUT) {
      for (const { phrases, text } of evening.lines) {
        for (const other of MOODS) if (other !== evening.mood) expect(phrases.filter((phrase) => own.get(other)!.has(phrase) && !own.get(evening.mood)!.has(phrase)), text).toEqual([])
      }
    }
  })
})

/** What a line in `heard` is news of. */
function shockIn(intent: SpeechIntent): Shock {
  if (intent.type === 'claim_result') return intent.isWolf ? 'wolf' : 'cleared'
  if (intent.type === 'claim_role') return intent.role === 'villager' ? 'backed_down' : 'role'
  if (intent.type === 'claim_guard' || intent.type === 'set_right') return 'save'
  if (intent.type === 'threaten') return 'threat'
  if (intent.type === 'withhold') return 'withheld'
  if (intent.type === 'spring' || intent.type === 'unmask') return 'sprung'
  return intent.type === 'deny' && intent.slip ? 'slip' : 'outburst'
}

describe('words thrown in', () => {
  const thrown = EVENINGS_OUT.flatMap(({ lines, mood }) => lines.flatMap(({ intent, ...line }) => (intent.type === 'react' ? [{ ...line, mood, intent }] : [])))

  it('are only a word or two', () => {
    expect(thrown.length).toBeGreaterThan(200)
    for (const { text } of thrown) expect(text.length, text).toBeLessThanOrEqual(25)
  })

  it('fit the kind of news they are about', () => {
    const kinds = new Set<Shock>()
    for (const { intent, context, phrases, mood, text } of thrown) {
      const { news, gasp, ...rest } = reactionsOf(context.speaker)
      if (intent.what !== 'news') {
        expect([...rest[intent.what], ...EVENINGS[mood].react[intent.what]], text).toContain(phrases[0])
        continue
      }
      // Whoever hears that they were the one guarded speaks of their own life, in words kept for that.
      const last = context.heard.at(-1)!.intent
      if (last.type === 'claim_guard' && last.target === context.speaker) {
        expect(say.SAVED_ME, text).toContain(phrases[0])
        continue
      }
      const shock = shockIn(last)
      if (news[shock].includes(phrases[0]!)) kinds.add(shock)
      expect([...news[shock], ...gasp, ...EVENINGS[mood].react.news], text).toContain(phrases[0])
    }
    expect(kinds.size).toBeGreaterThan(4)
  })

  it('name nobody but who died, who is teased, or who the news came from or was about', () => {
    for (const { intent, context, text } of thrown) {
      const last = context.heard.at(-1)?.intent
      const fitting = intent.what === 'died' ? [context.died] : intent.what === 'news' ? [context.heard.at(-1)!.speaker, last && 'target' in last ? last.target : null] : [intent.to]
      const named = NAMES.flatMap((name, id) => (text.includes(callsThem(context.speaker, id, name)) || text.includes(name) ? [id] : []))
      for (const id of named) expect(fitting, text).toContain(id)
    }
  })

  it('say nothing about someone who was inspected once they are gone', () => {
    for (const { intent, context, text, phrases } of thrown) {
      const last = context.heard.at(-1)?.intent
      if (intent.what !== 'news' || last?.type !== 'claim_result') continue
      if (context.gone.includes(last.target)) expect(leaves(reactionsOf(context.speaker).news), text).not.toContain(phrases[0])
    }
  })
})

describe('yesterday', () => {
  const KINDS = ['said', 'voted', 'regret', 'shrug', 'quarrelled'] as const
  const kindOf = (phrases: readonly string[]) => KINDS.find((kind) => say.YESTERDAY[kind].some((phrase) => phrases.includes(phrase)))
  const recalled = EVENINGS_OUT.flatMap(({ lines, events }) => lines.flatMap((line) => {
    const kind = kindOf(line.phrases)
    return kind ? [{ ...line, kind, events }] : []
  }))

  it('is brought up truly, whatever is said about it', () => {
    const seen = new Set<string>()
    for (const { kind, intent, context, events, text, phrases } of recalled) {
      seen.add(kind)
      const { speaker, day, names } = context
      const then = events.flatMap((e) => (e.type === 'speech' && e.day === day - 1 ? [e] : []))
      const own = then.filter((e) => e.speaker === speaker).map((e) => e.intent)
      const target = 'target' in intent ? intent.target : intent.type === 'side' ? intent.with : null
      switch (kind) {
        case 'said':
          expect(own.some((i) => (i.type === 'accuse' || i.type === 'press') && i.target === target), text).toBe(true)
          break
        case 'voted':
          expect(own.findLast((i) => i.type === 'vote'), text).toMatchObject({ target })
          break
        case 'quarrelled': {
          // Whoever they fall in with is the one they stand up for, or one they name next to the accused.
          const friends = intent.type === 'side' || intent.type === 'defend' ? [target!] : NAMES.flatMap((name, id) => (id !== target && text.includes(name) ? [id] : []))
          const went = (by: PlayerId, on: PlayerId) => then.some((e) => e.speaker === by && e.intent.type !== 'vote' && e.intent.type !== 'question' && strikes(e.intent, on))
          const answered = (by: PlayerId, to: PlayerId) => then.some((e) => e.speaker === by && e.intent.type === 'deny' && [e.intent.accuser, ...(e.intent.also ?? [])].includes(to))
          expect(friends.some((id) => (went(speaker, id) && (went(id, speaker) || answered(id, speaker))) || (went(id, speaker) && answered(speaker, id))), text).toBe(true)
          break
        }
        default: {
          const vote = events.find((e) => e.type === 'vote' && e.day === day - 1)
          const out = vote?.type === 'vote' ? vote.eliminated : null
          expect(out, text).not.toBeNull()
          expect(vote, text).toMatchObject({ wolf: false })
          expect(own.findLast((i) => i.type === 'vote'), text).toMatchObject({ target: out })
          expect(phrases.some((phrase) => phrase.includes('{E}')) && !text.includes(names[out!]!), text).toBe(false)
        }
      }
    }
    expect(seen.size).toBe(KINDS.length)
  })

  it('comes up at most once a day from anyone, and in no more than one line in eight', () => {
    const keys = recalled.map(({ context, events }) => `${EVENINGS_OUT.findIndex((evening) => evening.events === events)}:${context.day}:${context.speaker}`)
    expect(new Set(keys).size).toBe(keys.length)
    const later = EVENINGS_OUT.flatMap(({ lines }) => lines.filter(({ context }) => context.day > 1))
    expect(recalled.every(({ context }) => context.day > 1)).toBe(true)
    expect(recalled.length / later.length).toBeLessThan(1 / 8)
    expect(recalled.length / later.length).toBeGreaterThan(1 / 60)
  })
})

describe('the rhythm of the talk', () => {
  it('sets a number apart from the word that ends the sentence, and leaves a drawn-out word in one piece', () => {
    for (const { lines } of EVENINGS_OUT) for (const { text } of lines) expect(text).not.toMatch(/ๆ ๆ|\d(นะ|น้า|คะ|ค่ะ|ครับ|จ้ะ|จ้า|จ๊ะ|เว้ย|ว่ะ|วะ|อะ|เนอะ)/)
  })

  it('has short lines among the long ones, and seldom two long ones in a row', () => {
    const all = EVENINGS_OUT.flatMap(({ lines }) => lines.map(({ text }) => text.length))
    const share = (test: (length: number, i: number) => boolean) => all.filter(test).length / all.length
    expect(share((length) => length < 15)).toBeGreaterThan(0.04)
    expect(share((length) => length <= 30)).toBeGreaterThan(0.25)
    expect(share((length) => length > 70)).toBeLessThan(0.02)
    const after = all.filter((_, i) => i > 0 && all[i - 1]! > 55)
    expect(after.filter((length) => length > 55).length / after.length).toBeLessThan(0.15)
  })
})
