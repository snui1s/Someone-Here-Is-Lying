import type { Role } from '../engine/types.ts'
import type { Scene } from './scene.ts'

/** What happens once. A role is the sound of a shadow turning into it. */
export type Effect = 'message' | 'vote' | 'doubt' | 'gone' | 'dusk' | 'sunrise' | 'gather' | 'roll' | 'score' | 'solved' | Role
/** What goes on underneath. */
export type Ambience = 'day' | 'night' | 'voting'
/** What goes with a scene. It knows no more than the drawing does. */
export interface Track {
  readonly scene: Scene
  readonly again: boolean
  readonly rate: number
}

const KEY = 'sound'
const VOLUME = 0.8
/** How long things take to fade, in seconds. */
const FADE = { swell: 0.8, cut: 0.15 }

const canPlay = () => typeof AudioContext === 'function'
const loadSynth = () => import('./synth.ts')

let isOn = readChoice()
const listeners = new Set<() => void>()
let speakers: { readonly context: AudioContext; readonly out: GainNode } | null = null

function readChoice(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export const isSoundOn = () => isOn
export function onSoundChange(changed: () => void): () => void {
  listeners.add(changed)
  return () => listeners.delete(changed)
}
export function setSoundOn(next: boolean): void {
  isOn = next
  try {
    localStorage.setItem(KEY, next ? 'on' : 'off')
  } catch {
    // The choice then holds for this visit only.
  }
  if (next) wake()
  else {
    endAmbience()
    for (const stop of [...sounding]) stop()
  }
  for (const changed of listeners) changed()
}

/** Browsers let a page be heard only once somebody has touched it, so this belongs into a click or a key. */
export function wake(): void {
  if (!isOn || !canPlay()) return
  if (speakers === null) {
    const context = new AudioContext()
    const out = new GainNode(context, { gain: VOLUME })
    out.connect(context.destination)
    speakers = { context, out }
    document.addEventListener('visibilitychange', () => void (document.hidden ? context.suspend() : context.resume()))
  }
  if (speakers.context.state !== 'running') void speakers.context.resume()
  if (under === null) setAmbience(wanted)
}

/* Everything is made once, one after the other, and kept. */

const made = new Map<string, Promise<AudioBuffer>>()
const ready = new Map<string, AudioBuffer>()
const jobs: (() => void)[] = []
let isWorking = false
function work() {
  const begin = isWorking ? undefined : jobs.shift()
  if (!begin) return
  isWorking = true
  begin()
}
type Synth = Awaited<ReturnType<typeof loadSynth>>
/** Joins the line, or goes to its head when it is `urgent`. */
function make(key: string, of: (synth: Synth) => Parameters<Synth['render']>[0], urgent = false): Promise<AudioBuffer> {
  const known = made.get(key)
  if (known) return known
  const making = new Promise<void>((begin) => (urgent ? jobs.unshift(begin) : jobs.push(begin)))
    .then(loadSynth)
    .then((synth) => synth.render(of(synth)))
  made.set(key, making)
  making
    .then(
      // It may have been let go of in the meantime.
      (buffer) => void (made.get(key) === making && ready.set(key, buffer)),
      // It stays silent, and may be tried again.
      () => void made.delete(key),
    )
    .finally(() => {
      isWorking = false
      work()
    })
  work()
  return making
}
const effect = (name: Effect) => make(name, (synth) => synth.EFFECTS[name])
const loop = (name: Ambience) => make(`${name}-loop`, (synth) => synth.AMBIENCE[name])
const keyOf = (track: Track) => `track ${JSON.stringify(track)}`
const whole = (track: Track) => make(keyOf(track), (synth) => synth.trackOf(track), true)

/** Makes these ahead, the first ones first. */
export function prepare(effects: readonly Effect[], loops: readonly Ambience[] = []): void {
  if (!isOn || !canPlay()) return
  for (const name of effects) void effect(name).catch(() => undefined)
  for (const name of loops) void loop(name).catch(() => undefined)
}
/** Makes what the next scene will need. The scenes before it are not kept, since each is a few megabytes. */
export function prepareTrack(track: Track): void {
  if (!isOn || !canPlay()) return
  for (const key of made.keys()) {
    if (!key.startsWith('track ') || key === keyOf(track)) continue
    made.delete(key)
    ready.delete(key)
  }
  void whole(track).catch(() => undefined)
}

const sounding = new Set<() => void>()
/** Starts a sound `at` seconds from now, or that far into it when `at` is already past. */
function start(buffer: AudioBuffer, at: number): () => void {
  const { context, out } = speakers!
  const source = new AudioBufferSourceNode(context, { buffer })
  const fade = context.createGain()
  source.connect(fade).connect(out)
  source.start(context.currentTime + Math.max(0, at), Math.max(0, -at))
  const stop = () => {
    sounding.delete(stop)
    fade.gain.setTargetAtTime(0, context.currentTime, FADE.cut / 3)
    source.stop(context.currentTime + FADE.cut)
  }
  sounding.add(stop)
  source.onended = () => sounding.delete(stop)
  return stop
}

/** Plays it now or not at all: a sound that comes late says nothing. Returns how to end it early. */
export function play(name: Effect, after = 0): () => void {
  const buffer = ready.get(name)
  if (!isOn || speakers === null || !buffer) return () => undefined
  return start(buffer, after)
}

/** Plays along with a scene that starts now. If it is still being made, it joins in where the scene is by then. Returns how to end it early. */
export function playTrack(track: Track): () => void {
  if (!isOn || speakers === null) return () => undefined
  const { context } = speakers
  const began = context.currentTime
  let isWanted = true
  let stop = () => undefined as void
  const join = (buffer: AudioBuffer) => {
    if (isWanted && isOn) stop = start(buffer, began - context.currentTime)
  }
  const buffer = ready.get(keyOf(track))
  if (buffer) join(buffer)
  else whole(track).then(join, () => undefined)
  return () => {
    isWanted = false
    stop()
  }
}

/** What the game asks for, whether or not it can be heard yet. */
let wanted: Ambience | null = null
let under: { readonly name: Ambience; end: () => void } | null = null
function endAmbience() {
  under?.end()
  under = null
}
/** Puts one thing underneath in place of another. Null leaves it quiet. */
export function setAmbience(name: Ambience | null): void {
  wanted = name
  if (under?.name === name) return
  endAmbience()
  if (name === null || !isOn || speakers === null) return
  const { context, out } = speakers
  let isStillWanted = true
  const own = { name, end: () => void (isStillWanted = false) }
  under = own
  loop(name).then(
    (buffer) => {
      if (!isStillWanted) return
      const source = new AudioBufferSourceNode(context, { buffer, loop: true })
      const fade = new GainNode(context, { gain: 0 })
      source.connect(fade).connect(out)
      fade.gain.setTargetAtTime(1, context.currentTime, FADE.swell / 3)
      source.start()
      own.end = () => {
        fade.gain.setTargetAtTime(0, context.currentTime, FADE.swell / 3)
        source.stop(context.currentTime + FADE.swell * 2)
      }
    },
    () => undefined,
  )
}
