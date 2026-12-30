import { isBlameFor, wordOn } from '../brain/plans.ts'
import { readFacts } from '../brain/facts.ts'
import { isWolf, publicGame } from '../engine/game.ts'
import type { PlayerId, PublicEvent } from '../engine/types.ts'
import type { PlayedGame, Thought } from '../sim/play.ts'
import type { Beat, Duel } from './duel.ts'

type Speech = Extract<PublicEvent, { type: 'speech' }>
interface Spoken {
  readonly event: Speech
  readonly text: string
  readonly mind: Thought
}

/** Past this many of a kind the story only repeats itself. */
const ENOUGH = 2

/**
 * Plans that were laid on one day and collected on the next, told as one story each: a kill meant to have somebody
 * blamed, and a word left behind in case of death. A kill that made use of such a word belongs to the story of the word.
 */
export function plansOf(game: PlayedGame): Duel[] {
  const { state, lines, thoughts } = game
  const facts = readFacts(publicGame(state))
  // Lines, their events and the thoughts behind them were recorded together, in the same order.
  const minds = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
  const spoken = state.events.filter((e): e is Speech => e.type === 'speech').map((event, i): Spoken => ({ event, text: lines[i]!.text, mind: minds[i]! }))
  const wolf = (id: PlayerId) => isWolf(state.players[id]!.role)
  /** Whoever was voted out that day. Undefined when there was no vote any more. */
  const outOn = (day: number): PlayerId | null | undefined => state.events.flatMap((e) => (e.type === 'vote' && e.day === day ? [e.eliminated] : []))[0]
  const leftByVote = (id: PlayerId, day: number) => outOn(day) === id || facts.dragged.get(id) === day
  const diedOn = (day: number) => facts.victims.find((v) => v.day === day)?.victim ?? null
  const killOn = (day: number) => thoughts.find((t) => t.kind === 'kill' && t.day === day)

  const said = ({ event, text, mind }: Spoken, move: Beat['move']): Beat => ({ player: event.speaker, move, text, thought: mind.text, when: { day: event.day, atNight: false } })
  const struck = (kill: Thought, move: Beat['move']): Beat => ({ player: kill.player, move, text: `เลือกฆ่า ${state.players[kill.target!]!.name}`, thought: kill.text, when: { day: kill.day, atNight: true } })

  /** What the table made of it when `victim` was found dead and everything pointed at `onto`: who pushed it, who went along and who saw through it. */
  const aftermath = (day: number, victim: PlayerId, onto: PlayerId): Beat[] => {
    const seen = new Set<PlayerId>()
    const beats = spoken.flatMap((line): Beat[] => {
      const { speaker, intent } = line.event
      if (line.event.day !== day || !('reason' in intent) || intent.type === 'vote' || intent.type === 'press' || seen.has(speaker)) return []
      const blames = (intent.type === 'accuse' || intent.type === 'question') && intent.target === onto && isBlameFor(intent.reason, victim)
      const doubts = (intent.type === 'defend' && intent.target === onto && isBlameFor(intent.reason, victim)) || (intent.reason.kind === 'quick_to_blame' && intent.reason.against === onto)
      if (!blames && !doubts) return []
      seen.add(speaker)
      return [said(line, doubts ? 'smell' : wolf(speaker) && !wolf(onto) ? 'push' : 'follow')]
    })
    return beats.filter((beat, at) => beats.slice(0, at).filter((b) => b.move === beat.move).length < ENOUGH)
  }

  const frames = thoughts.flatMap((kill): Duel[] => {
    if (kill.kind !== 'kill' || kill.ploy?.move !== 'set' || kill.ploy.with === null || kill.target !== diedOn(kill.day)) return []
    const { day, target: victim, ploy: { with: onto } } = kill
    if (wordOn(facts, day - 1)?.by === victim) return []
    const idea = spoken.findLast(({ event: e }) => e.day === day - 1 && e.speaker === victim && e.intent.type === 'accuse' && e.intent.target === onto)
    const beats = aftermath(day, victim, onto)
    // A plan that nobody ever brought up is no story.
    if (idea === undefined || beats.every((b) => b.move === 'smell')) return []
    const out = outOn(day)
    const caught = beats.find((b) => b.move === 'push' && b.player === out)?.player ?? null
    return [{ day, kind: 'framed', by: kill.player, about: onto, beats: [said(idea, 'spark'), struck(kill, 'set'), ...beats], ending: { how: 'blamed', victim, out: out === onto, caught } }]
  })

  const words = spoken.flatMap((line): Duel[] => {
    const { day, speaker: by, intent } = line.event
    if (intent.type !== 'bequeath') return []
    const onto = intent.target
    const next = day + 1
    const kill = killOn(next)
    if (kill === undefined || leftByVote(by, day) || leftByVote(onto, day) || diedOn(next) === onto) return [{ day, kind: 'word', by, about: onto, beats: [said(line, 'set')], ending: { how: 'heeded', died: null, wolf: wolf(onto), out: null } }]
    const died = diedOn(next) === by
    const isOverThis = kill.ploy !== undefined && (kill.ploy.move === 'set' ? died : kill.ploy.with === by)
    const back = spoken.filter(({ event: e }) => e.day === next && 'reason' in e.intent && (e.intent.type === 'accuse' || e.intent.type === 'question') && ((e.speaker === by && e.intent.reason.kind === 'left_word') || e.intent.reason.kind === 'outlived_word'))
    const morning = died ? aftermath(next, by, onto) : back.slice(0, ENOUGH).map((l) => said(l, l.event.speaker === by ? 'collect' : 'counter'))
    return [{ day, kind: 'word', by, about: onto, beats: [said(line, 'set'), ...(kill.ploy && isOverThis ? [struck(kill, kill.ploy.move)] : []), ...morning], ending: { how: 'heeded', died, wolf: wolf(onto), out: outOn(next) === undefined ? null : outOn(next) === onto } }]
  })
  return [...frames, ...words]
}
