import { readFacts, settles, speaksFor } from '../brain/facts.ts'
import { baitsIn, choicesIn, misquotesIn, soundingsIn } from '../brain/tricks.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { PlayerId, PublicEvent } from '../engine/types.ts'
import type { PlayedGame } from '../sim/play.ts'
import type { Beat, Duel } from './duel.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>

/** Words put in someone's mouth, and a choice between two names, each from the question to what became of it. Like every duel, it may only be told once the answer is in. */
export function tricksOf({ state, lines, thoughts }: PlayedGame): Duel[] {
  const facts = readFacts(publicGame(state))
  // Lines, their events and the thoughts behind them were recorded together, in the same order.
  const minds = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  const spoken = state.events.filter((e): e is Speech => e.type === 'speech').map((event, i) => ({ event, text: lines[i]!.text, thought: minds[i]!.text }))
  type Spoken = (typeof spoken)[number]
  const wolf = (id: PlayerId) => isWolf(state.players[id]!.role)
  const wasVotedOut = (id: PlayerId, day: number) => state.events.some((e) => e.type === 'vote' && e.day === day && e.eliminated === id)
  const beat = ({ event, text, thought }: Spoken, move: Beat['move'], isLater = false): Beat => ({ player: event.speaker, move, text, thought, ...(isLater && { when: { day: event.day, atNight: false } }) })
  const first = (after: Spoken, test: (e: Speech) => boolean) => spoken.slice(spoken.indexOf(after) + 1).find(({ event }) => test(event))
  const asked = (day: number, by: PlayerId, kind: 'misquote' | 'choose' | 'sounding' | 'how_saved') => spoken.find(({ event: e }) => e.day === day && e.speaker === by && e.intent.type === 'question' && e.intent.reason.kind === kind)!

  const quotes = misquotesIn(facts.said).map(({ by, whom, about, day, answer }): Duel => {
    const set = asked(day, by, 'misquote')
    const reply = first(set, (e) => e.day === day && e.speaker === whom && ((e.intent.type === 'deny' && e.intent.accuser === by) || (e.intent.type === 'question' && e.intent.target === by && e.intent.reason.kind === 'made_up')))
    const close = first(set, (e) => e.day === day && e.speaker === by && (e.intent.type === 'accuse' || e.intent.type === 'accept') && e.intent.target === whom)
    return {
      day, kind: 'quote', by, about: whom,
      beats: [beat(set, 'set'), ...(reply ? [beat(reply, answer === 'along' ? 'bite' : 'smell')] : []), ...(close && answer === 'along' && close.event.intent.type === 'accuse' ? [beat(close, 'spring')] : [])],
      ending: { how: 'quoted', about, answer, wolf: wolf(whom), out: wasVotedOut(whom, day) },
    }
  })
  const choices = choicesIn(facts.said).map(({ by, whom, names, day, pick }): Duel => {
    const set = asked(day, by, 'choose')
    const reply = first(set, (e) => e.day === day && e.speaker === whom && ((e.intent.type === 'accuse' && e.intent.answers === by) || (e.intent.type === 'deny' && e.intent.accuser === by)))
    const back = first(set, (e) => e.day > day && 'reason' in e.intent && e.intent.reason.kind === 'spared_wolf' && e.intent.reason.day === day && 'target' in e.intent && e.intent.target === whom)
    return {
      day, kind: 'choice', by, about: whom,
      beats: [beat(set, 'set'), ...(reply ? [beat(reply, pick === null ? 'smell' : 'pick')] : []), ...(back ? [beat(back, 'collect', true)] : [])],
      ending: { how: 'chosen', names, pick, wolves: names.filter(wolf), wolf: wolf(whom) },
    }
  })
  const soundings = soundingsIn(facts.said).map(({ by, whom, about, day, answer }): Duel => {
    const set = asked(day, by, 'sounding')
    const reply = first(set, (e) => e.day === day && e.speaker === whom && settles(e.intent, by))
    // Only a seer who had seen it already was laying a trap in earnest.
    const told = first(set, (e) => e.day === day && e.speaker === by && e.intent.type === 'claim_result' && e.intent.target === about)
    const isTrue = told?.event.intent.type === 'claim_result' && state.players[by]!.role === 'seer'
    return {
      day, kind: 'sounding', by, about: whom,
      beats: [beat(set, 'set'), ...(reply ? [beat(reply, answer === 'for' && wolf(about) && wolf(whom) ? 'bite' : 'answer')] : []), ...(told && isTrue ? [beat(told, 'spring')] : [])],
      ending: { how: 'sounded', about, answer, knew: isTrue, wolf: wolf(whom), target: wolf(about) },
    }
  })
  // Anyone may ask how it was done. It is a trap only from the one who really did it.
  const thieves = baitsIn(facts.said).filter(({ by }) => state.players[by]!.role === 'bodyguard').map(({ by, whom, day }): Duel => {
    const set = asked(day, by, 'how_saved')
    const claim = spoken.slice(0, spoken.indexOf(set)).findLast(({ event: e }) => e.day === day && e.speaker === whom && e.intent.type === 'claim_guard')!
    const reply = first(set, (e) => e.day === day && e.speaker === whom && settles(e.intent, by))
    const reveal = first(set, (e) => e.day === day && e.speaker === by && e.intent.type === 'claim_guard')
    const until = reveal ? spoken.indexOf(reveal) : spoken.length
    const fans = spoken.slice(spoken.indexOf(set), until).filter(({ event: e }, at, all) => e.day === day && e.speaker !== by && e.speaker !== whom && speaksFor(e.intent, whom) && all.findIndex((x) => x.event.speaker === e.speaker && speaksFor(x.event.intent, whom)) === at)
    return {
      day, kind: 'thief', by, about: whom,
      beats: [beat(claim, 'spark'), beat(set, 'set'), ...(reply ? [beat(reply, 'parry')] : []), ...fans.slice(0, 2).map((line) => beat(line, 'follow')), ...(reveal ? [beat(reveal, 'spring')] : [])],
      ending: { how: 'robbed', wolf: wolf(whom), told: reveal !== undefined, out: wasVotedOut(whom, day) },
    }
  })
  return [...quotes, ...choices, ...soundings, ...thieves]
}
