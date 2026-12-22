import { decideArgument, decideBallot, decideChat, decideDrag, decideIntroduction, decideNightTarget, decideRecount, decideSpeech, type Decision } from '../brain/decide.ts'
import { createPersonalities, type Personality } from '../brain/personality.ts'
import type { Suspicion } from '../brain/suspicion.ts'
import { createGame, endDiscussion, endIntro, isWolf, packLeader, playerView, publicGame, resolveDrag, resolveNight, resolveVote, ROLE_SETS, say, speakingOrder } from '../engine/game.ts'
import { createRng } from '../engine/rng.ts'
import type { Difficulty, GameState, PlayerId, Role, Round, SpeechIntent } from '../engine/types.ts'
import { argumentLength, freeToArgue, nextSpeaker, stillOwing } from './argue.ts'
import { TemplateRenderer, type SpeechRenderer } from '../speech/renderer.ts'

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
  readonly personalities: readonly Personality[]
}

/** Extra turns after an argument for people who still owe an answer. */
const CLOSING_WORDS = 3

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
    })
    if (d.value.type === 'vote') record('vote', id, d, { round, target: d.value.target })
    else record('speech', id, d, { round })
    lines.push({ day: state.day, round, speaker: id, text })
    state = say(state, id, round, d.value)
  }
  const quarrel = (round: 'chat' | 'clash' | 'rebuttal') => {
    const decide = round === 'chat' ? decideChat : decideArgument
    const spoken: PlayerId[] = []
    const rng = createRng(seed, `order:${state.day}:${round}`)
    const turns = argumentLength(state.players.filter((p) => p.alive).length)
    const take = (id: PlayerId, closing: boolean) => {
      const rngOfTurn = brainRng(id, `${round}${spoken.length}`)
      spoken.push(id)
      speak(round, id, decide(playerView(state, id), personalities[id]!, rngOfTurn, closing))
    }
    for (let turn = 0; turn < turns; turn++) {
      const game = publicGame(state)
      take(nextSpeaker(game, state.day, personalities, freeToArgue(game, spoken), rng), false)
    }
    // Nobody is cut off while an accusation still hangs over them.
    for (let extra = 0; extra < CLOSING_WORDS; extra++) {
      const waiting = stillOwing(publicGame(state), state.day).filter((id) => id !== spoken.at(-1))
      if (waiting.length === 0) break
      take(nextSpeaker(publicGame(state), state.day, personalities, waiting, rng), true)
    }
  }

  for (const id of speakingOrder(state, createRng(seed, 'order:0:intro'))) {
    speak('intro', id, decideIntroduction(playerView(state, id), personalities[id]!, brainRng(id, 'intro')))
  }
  quarrel('chat')
  state = endIntro(state)

  while (state.phase !== 'over') {
    const actions: { kill?: PlayerId; guard?: PlayerId; inspect?: PlayerId } = {}
    const sleepless = NIGHT.map(([role, kind]) => [state.players.find((p) => p.role === role && p.alive), kind] as const)
    for (const [actor, kind] of [[packLeader(state), 'kill'] as const, ...sleepless]) {
      if (!actor) continue
      const d = decideNightTarget(playerView(state, actor.id), personalities[actor.id]!, brainRng(actor.id, kind))
      actions[kind] = d.value
      record(kind, actor.id, d, { target: d.value })
    }
    state = resolveNight(state, { ...actions, kill: actions.kill! })
    if (state.phase !== 'discussion') break

    for (const round of [1, 2] as const) {
      const order = createRng(seed, `order:${state.day}:${round}`)
      const waiting = new Set(speakingOrder(state, order))
      while (waiting.size > 0) {
        const id = nextSpeaker(publicGame(state), state.day, personalities, [...waiting], order)
        waiting.delete(id)
        speak(round, id, decideSpeech(playerView(state, id), personalities[id]!, brainRng(id, `speech${round}`)))
      }
    }
    quarrel('clash')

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
  return { state, lines, thoughts, personalities }
}
