import { struckBy } from '../brain/facts.ts'
import { stressOf } from '../brain/stress.ts'
import { decideArgument, decideBallot, decideChat, decideDrag, decideIntroduction, decideNightTarget, decideRecount, decideSnap, decideSpeech, type Decision } from '../brain/decide.ts'
import { hunt } from '../brain/hunt.ts'
import { createPersonalities, type Personality } from '../brain/personality.ts'
import type { Suspicion } from '../brain/suspicion.ts'
import { createGame, endDiscussion, endIntro, isWolf, livingPack, playerView, publicGame, resolveDrag, resolveNight, resolveVote, ROLE_SETS, say, speakingOrder } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, Role, Round, SpeechIntent } from '../engine/types.ts'
import { argumentLength, freeToArgue, isLeftHanging, justAsked, nextSpeaker, stillOwing } from './argue.ts'
import { lastWordsOf, type LastWords } from '../speech/lastWords.ts'
import { TemplateRenderer, type SpeechRenderer } from '../speech/renderer.ts'
import { WhisperWriter, type Whisper } from '../speech/whispers.ts'

interface Line {
  readonly day: number
  readonly round: Round
  readonly speaker: PlayerId
  readonly text: string
}

/** Secret until the audience has answered. */
export interface Thought {
  readonly kind: 'speech' | 'vote' | 'drag' | 'kill' | 'guard' | 'inspect'
  readonly day: number
  readonly round?: Round
  readonly player: PlayerId
  readonly target?: PlayerId
  readonly text: string
  readonly suspicion: Suspicion
  readonly stress: number
}

export interface PlayedGame {
  readonly state: GameState
  readonly lines: readonly Line[]
  readonly thoughts: readonly Thought[]
  /** What the wolves wrote to each other at night. It is no event, so nobody at the table ever knows. */
  readonly whispers: readonly Whisper[]
  /** What people said as they left. No event either: nobody at the table takes it up. */
  readonly lastWords: readonly LastWords[]
  readonly personalities: readonly Personality[]
}

/** Extra lines per round for people who are asked something after they have had their turn. */
const REPLIES = 3
/** Extra turns after an argument for people who still owe an answer. */
const CLOSING_WORDS = 3
/** Extra turns when something big came up too late for anyone to take it up. */
const LATE_NEWS = 3

const NIGHT = [
  ['bodyguard', 'guard'],
  ['seer', 'inspect'],
] as const satisfies readonly (readonly [Role, Thought['kind']])[]

export function playGame(
  seed: string,
  difficulty: Difficulty,
  renderer: SpeechRenderer = new TemplateRenderer(createRng(seed, 'speech')),
): PlayedGame {
  const personalities = createPersonalities(seed, difficulty)
  const lines: Line[] = []
  const thoughts: Thought[] = []
  const whispers: Whisper[] = []
  const writer = new WhisperWriter(createRng(seed, 'whispers'))
  let state = createGame(seed, difficulty)

  const names = state.players.map((p) => p.name)
  const brainRng = (id: PlayerId, what: string) => createRng(seed, `brain:${id}:${state.day}:${what}`)
  const record = (kind: Thought['kind'], player: PlayerId, d: Decision<unknown>, extra: Partial<Thought> = {}) =>
    thoughts.push({ kind, day: state.day, player, text: d.thought, suspicion: d.suspicion, stress: d.stress, ...extra })

  const speak = (round: Round, id: PlayerId, d: Decision<SpeechIntent>) => {
    const heard = state.events.filter((e) => e.type === 'speech')
    const text = renderer.render(d.value, {
      speaker: id,
      personality: personalities[id]!,
      names,
      day: state.day,
      heard,
      stress: d.stress,
      living: state.players.filter((p) => p.alive).length,
      wolves: ROLE_SETS[difficulty].filter(isWolf).length - state.events.filter((e) => e.type === 'vote' && e.wolf).length,
      died: state.events.findLast((e) => e.type === 'dawn')?.died ?? null,
      caught: state.events.flatMap((e) => (e.type === 'vote' && e.wolf && e.eliminated !== null ? [e.eliminated] : [])),
    })
    if (d.value.type === 'vote') record('vote', id, d, { round, target: d.value.target })
    else record('speech', id, d, { round })
    lines.push({ day: state.day, round, speaker: id, text })
    state = say(state, id, round, d.value)
    burst(round, d.value)
  }
  /** Whoever those words pushed to 100 percent breaks in at once. One outburst may set off another. */
  const burst = (round: Round, words: SpeechIntent) => {
    const game = publicGame(state)
    const pushed = struckBy(words)
    for (const { id, alive } of game.players) {
      if (!alive || (!pushed.includes(id) && words.type !== 'snap')) continue
      const today = game.events.filter((e) => e.type === 'speech' && e.day === state.day && e.speaker === id && e.intent.type === 'snap')
      if (today.length > 0 || stressOf(game, id, personalities[id]!) < 1) continue
      speak(round, id, decideSnap(playerView(state, id), personalities[id]!, brainRng(id, 'snap')))
      return
    }
  }
  /** Everyone speaks once, and whoever is asked something answers at once, on top of their turn if need be. Returns how many lines that added. */
  const takeTurns = (round: 1 | 2): number => {
    const order = createRng(seed, `order:${state.day}:${round}`)
    const waiting = new Set(speakingOrder(state, order))
    let replies = 0
    const next = (): PlayerId | null => {
      const asked = justAsked(publicGame(state), state.day)
      if (asked !== null && (waiting.has(asked) || replies < REPLIES)) return asked
      return waiting.size > 0 ? nextSpeaker(publicGame(state), state.day, personalities, [...waiting], order) : null
    }
    for (let id = next(); id !== null; id = next()) {
      const turn = waiting.delete(id) ? `speech${round}` : `reply${round}:${++replies}`
      speak(round, id, decideSpeech(playerView(state, id), personalities[id]!, brainRng(id, turn)))
    }
    return replies
  }
  /** An open argument, shorter by the `spent` lines that people have already used up answering each other. */
  const quarrel = (round: 'chat' | 'clash' | 'rebuttal', spent = 0) => {
    const decide = round === 'chat' ? decideChat : decideArgument
    const spoken: PlayerId[] = []
    const rng = createRng(seed, `order:${state.day}:${round}`)
    const turns = argumentLength(state.players.filter((p) => p.alive).length, spent)
    const take = (id: PlayerId, closing: boolean) => {
      const rngOfTurn = brainRng(id, `${round}${spoken.length}`)
      spoken.push(id)
      speak(round, id, decide(playerView(state, id), personalities[id]!, rngOfTurn, closing))
      // Whoever broke in just now had their say too.
      const last = lines.at(-1)!.speaker
      if (last !== id) spoken.push(last)
    }
    const from = lines.length
    const anyone = () => {
      const game = publicGame(state)
      take(nextSpeaker(game, state.day, personalities, freeToArgue(game, state.day, spoken), rng), false)
    }
    for (let turn = 0; turn < turns; turn++) anyone()
    let [news, words] = [LATE_NEWS, CLOSING_WORDS]
    // A closing word may itself be big news, and news may leave someone owing an answer.
    for (let round = 0; round < 2; round++) {
      for (; news > 0 && isLeftHanging(publicGame(state), state.day, from); news--) anyone()
      // Nobody is cut off while an accusation still hangs over them.
      for (; words > 0; words--) {
        const waiting = stillOwing(publicGame(state), state.day).filter((id) => id !== spoken.at(-1))
        if (waiting.length === 0) break
        take(nextSpeaker(publicGame(state), state.day, personalities, waiting, rng), true)
      }
    }
  }

  for (const id of speakingOrder(state, createRng(seed, 'order:0:intro'))) {
    speak('intro', id, decideIntroduction(playerView(state, id), personalities[id]!, brainRng(id, 'intro')))
  }
  quarrel('chat')
  state = endIntro(state)

  while (state.phase !== 'over') {
    const pack = livingPack(state)
    const killing = hunt(pack.map((id) => ({ view: playerView(state, id), personality: personalities[id]!, rng: brainRng(id, 'kill') })))
    record('kill', pack[0]!, { ...killing, value: killing.target }, { target: killing.target })
    // When the bodyguard died in someone's place, a word about the miss would tell the audience who the dead one was.
    const spared = state.events.findLast((e) => e.type === 'dawn')?.died === null
    const missed = spared && state.players[state.lastAttack!]!.alive ? state.lastAttack : null
    whispers.push(...writer.write({ game: publicGame(state), day: state.day, hunt: killing, missed }))
    const actions: { guard?: PlayerId; inspect?: PlayerId } = {}
    const sleepless = NIGHT.map(([role, kind]) => [state.players.find((p) => p.role === role && p.alive), kind] as const)
    for (const [actor, kind] of sleepless) {
      if (!actor) continue
      const d = decideNightTarget(playerView(state, actor.id), personalities[actor.id]!, brainRng(actor.id, kind))
      actions[kind] = d.value
      record(kind, actor.id, d, { target: d.value })
    }
    state = resolveNight(state, { ...actions, kill: killing.target })
    if (state.phase !== 'discussion') break

    const replies = takeTurns(1) + takeTurns(2)
    quarrel('clash', replies)

    state = endDiscussion(state)
    const inOrder = (round: Round) => speakingOrder(state, createRng(seed, `order:${state.day}:${round}`))
    for (const id of inOrder('ballot')) {
      speak('ballot', id, decideBallot(playerView(state, id), personalities[id]!, brainRng(id, 'vote')))
    }
    quarrel('rebuttal')
    for (const id of inOrder('recount')) {
      const change = decideRecount(playerView(state, id), personalities[id]!, brainRng(id, 'recount'))
      if (change) speak('recount', id, change)
    }
    const today = state.day
    const final = new Map(
      state.events.flatMap((e) => (e.type === 'speech' && e.day === today && e.intent.type === 'vote' ? [[e.speaker, e.intent.target] as const] : [])),
    )
    state = resolveVote(state, [...final].map(([voter, target]) => ({ voter, target })))
    if (state.phase === 'drag') {
      const cub = state.players.find((p) => p.role === 'cub')!.id
      const d = decideDrag(playerView(state, cub), personalities[cub]!, brainRng(cub, 'drag'))
      record('drag', cub, d, { target: d.value })
      state = resolveDrag(state, d.value)
    }
  }
  return { state, lines, thoughts, whispers, lastWords: lastWordsOf(publicGame(state), createRng(seed, 'last-words')), personalities }
}
