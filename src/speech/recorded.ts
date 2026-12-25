import { tableMoodOf, type TableMood } from '../brain/table.ts'
import { createRng } from '../engine/rng.ts'
import type { PublicEvent, SpeechIntent } from '../engine/types.ts'
import { playGame } from '../sim/play.ts'
import { TemplateRenderer, type SpeechContext, type SpeechRenderer } from './renderer.ts'

/* Whole games for the tests, with what every line was made of. */

export interface Line {
  readonly intent: SpeechIntent
  readonly context: SpeechContext
  readonly text: string
  /** What it was put together from. */
  readonly phrases: readonly string[]
}

/** Keeps track of the phrases behind every line. */
class Recorder implements SpeechRenderer {
  readonly lines: Line[] = []
  readonly inner: TemplateRenderer
  constructor(inner: TemplateRenderer) {
    this.inner = inner
  }
  render(intent: SpeechIntent, context: SpeechContext): string {
    const before = new Map(this.inner.uses)
    const text = this.inner.render(intent, context)
    this.lines.push({ intent, context, text, phrases: [...this.inner.uses].flatMap(([phrase, times]) => (times === before.get(phrase) ? [] : [phrase])) })
    return text
  }
}

export interface Evening {
  readonly mood: TableMood
  readonly lines: readonly Line[]
  readonly events: readonly PublicEvent[]
}

export function spend(seed: string, level: 'easy' | 'normal' | 'hard'): Evening {
  const mood = tableMoodOf(seed)
  const recorder = new Recorder(new TemplateRenderer(createRng(seed, 'speech'), mood))
  const { state } = playGame(seed, level, recorder)
  return { mood, lines: recorder.lines, events: state.events }
}
