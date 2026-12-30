/*
 * Every sound of the game, made from noise and plain waves: what a village at the time of the witch
 * hunts would have had to hand. Nothing here is a recording. Loaded only once a game is on with the
 * sound turned on, and played into memory ahead, so that starting one costs nothing.
 */
import { CUT, type Scene } from './scene.ts'
import type { Ambience, Effect, Track } from './sound.ts'

interface Kit {
  readonly c: BaseAudioContext
  /** Close by, and a stone room for what should ring. */
  readonly dry: AudioNode
  readonly wet: AudioNode
  readonly r: () => number
}
/** Puts a sound into the kit, `t` seconds from its start. */
type Make = (k: Kit, t: number) => void

const RATE = 44100

const dice = (seed: number) => {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Colour = 'white' | 'pink' | 'brown'
const noises = new Map<Colour, AudioBuffer>()
function noise(colour: Colour): AudioBuffer {
  const known = noises.get(colour)
  if (known) return known
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: RATE * 6, sampleRate: RATE })
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch)
    const r = dice(ch + 5)
    let a = 0
    let p0 = 0
    let p1 = 0
    let p2 = 0
    for (let i = 0; i < d.length; i++) {
      const w = r() * 2 - 1
      if (colour === 'white') d[i] = w * 0.6
      else if (colour === 'brown') {
        a = (a + 0.02 * w) / 1.02
        d[i] = a * 3.2
      } else {
        p0 = 0.99765 * p0 + w * 0.099
        p1 = 0.963 * p1 + w * 0.2965
        p2 = 0.57 * p2 + w * 1.0527
        d[i] = (p0 + p1 + p2 + w * 0.1848) * 0.2
      }
    }
  }
  noises.set(colour, buffer)
  return buffer
}

let stones: AudioBuffer | null = null
function room(): AudioBuffer {
  if (stones) return stones
  stones = new AudioBuffer({ numberOfChannels: 2, length: Math.floor(RATE * 1.9), sampleRate: RATE })
  for (let ch = 0; ch < 2; ch++) {
    const d = stones.getChannelData(ch)
    const r = dice(ch + 77)
    let low = 0
    for (let i = 0; i < d.length; i++) {
      const k = i / d.length
      low += (r() * 2 - 1 - low) * (1 - 0.72 * (0.5 + k * 0.5))
      d[i] = low * (1 - k) ** 2.6 * Math.min(1, i / 400)
    }
  }
  return stones
}

type Steps = readonly (readonly [at: number, value: number])[]
type Bands = readonly (readonly [pitch: number, narrow: number, gain: number])[]
interface Shape {
  readonly dur: number
  readonly gain: number
  readonly attack?: number
  /** Keeps its level until this share of the time. */
  readonly hold?: number
  readonly wet?: number
  readonly pan?: number
  readonly drive?: number
  readonly band?: Bands
  /** How often a second the pitch wavers, how far in cents, and how long until it does. */
  readonly vib?: readonly [rate: number, cents: number, after?: number]
}

/** Follows the steps by equal ratios, which is how pitch is heard. */
function along(param: AudioParam, t: number, steps: Steps) {
  param.setValueAtTime(steps[0]![1], t + steps[0]![0])
  for (const [at, value] of steps.slice(1)) param.exponentialRampToValueAtTime(value, t + at)
}
const bent = (amount: number) => Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * amount))

function finish({ c, dry, wet: hall }: Kit, from: AudioNode, t: number, { dur, gain, attack = 0.005, hold = 0, wet = 0.15, pan = 0, drive, band }: Shape) {
  let node = from
  const through = (next: AudioNode) => (node = node.connect(next))
  if (band) {
    const sum = c.createGain()
    for (const [pitch, narrow, level] of band) from.connect(new BiquadFilterNode(c, { type: 'bandpass', frequency: pitch, Q: narrow })).connect(new GainNode(c, { gain: level })).connect(sum)
    node = sum
  }
  if (drive) through(new WaveShaperNode(c, { curve: bent(drive) }))
  const shape = c.createGain()
  shape.gain.setValueAtTime(0.0001, t)
  shape.gain.exponentialRampToValueAtTime(gain, t + attack)
  if (hold > 0) shape.gain.setValueAtTime(gain, t + Math.max(attack, dur * hold))
  shape.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  through(shape)
  if (pan) through(new StereoPannerNode(c, { pan }))
  node.connect(new GainNode(c, { gain: 1 - wet * 0.5 })).connect(dry)
  node.connect(new GainNode(c, { gain: wet })).connect(hall)
}

function tone(k: Kit, t: number, type: OscillatorType, pitch: number | Steps, shape: Shape, detune = 0) {
  const wave = new OscillatorNode(k.c, { type, detune })
  along(wave.frequency, t, typeof pitch === 'number' ? [[0, pitch]] : pitch)
  if (shape.vib) {
    const [rate, cents, after = 0.2] = shape.vib
    const waver = new OscillatorNode(k.c, { frequency: rate })
    const depth = k.c.createGain()
    depth.gain.setValueAtTime(0, t)
    depth.gain.linearRampToValueAtTime(cents, t + after)
    waver.connect(depth).connect(wave.detune)
    waver.start(t)
    waver.stop(t + shape.dur)
  }
  finish(k, wave, t, shape)
  wave.start(t)
  wave.stop(t + shape.dur + 0.02)
}

function hiss(k: Kit, t: number, colour: Colour, type: BiquadFilterType, pitch: number | Steps, narrow: number, shape: Shape) {
  const source = new AudioBufferSourceNode(k.c, { buffer: noise(colour), loop: true })
  const filter = new BiquadFilterNode(k.c, { type, Q: narrow })
  along(filter.frequency, t, typeof pitch === 'number' ? [[0, pitch]] : pitch)
  finish(k, source.connect(filter), t, shape)
  source.start(t, k.r() * 4)
  source.stop(t + shape.dur + 0.02)
}

/* Hundreds of tiny sounds are written straight into one buffer. As waves and filters of their own they took seconds to make. */

interface Speck {
  readonly at: number
  readonly dur: number
  readonly gain: number
  readonly attack: number
  readonly hold: number
  readonly pan: number
  /** One sample after the other, before it is shaped. */
  readonly next: () => number
}
function scatter(k: Kit, t: number, dur: number, wet: number, specks: readonly Speck[]) {
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.ceil((dur + 0.1) * RATE), sampleRate: RATE })
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  for (const { at, dur: lasts, gain, attack, hold, pan, next } of specks) {
    const from = Math.floor(at * RATE)
    const falls = Math.max(attack, lasts * hold)
    const [toLeft, toRight] = [Math.cos(((pan + 1) * Math.PI) / 4), Math.sin(((pan + 1) * Math.PI) / 4)]
    for (let i = 0; i < lasts * RATE && from + i < left.length; i++) {
      const s = i / RATE
      // The same curves as in `finish`: up, level, and down to next to nothing.
      const shape = s < attack ? 0.0001 ** (1 - s / attack) : s < falls ? 1 : 0.0001 ** ((s - falls) / (lasts - falls))
      const x = next() * gain * shape
      left[from + i]! += x * toLeft
      right[from + i]! += x * toRight
    }
  }
  const source = new AudioBufferSourceNode(k.c, { buffer })
  source.connect(new GainNode(k.c, { gain: 1 - wet * 0.5 })).connect(k.dry)
  source.connect(new GainNode(k.c, { gain: wet })).connect(k.wet)
  source.start(t)
}
function hum(pitch: number): () => number {
  let i = 0
  return () => Math.sin((2 * Math.PI * pitch * i++) / RATE)
}
/** Noise through a narrow gap around `pitch`. */
function spit(r: () => number, pitch: number, narrow: number): () => number {
  const w = (2 * Math.PI * pitch) / RATE
  const a = Math.sin(w) / (2 * narrow)
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  return () => {
    const x = (r() * 2 - 1) * 0.6
    const y = (a * (x - x2) + 2 * Math.cos(w) * y1 - (1 - a) * y2) / (1 + a)
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    return y
  }
}

/* Struck and plucked */

const BELL: Steps = [[0.5, 0.5], [1, 1], [1.19, 0.6], [1.5, 0.4], [2, 0.7], [2.74, 0.35], [3.76, 0.2], [5.4, 0.12]]
/** Split down one side, so that it beats against itself. */
const CRACKED: Steps = [[0.5, 0.4], [1, 1], [1.028, 0.8], [1.23, 0.6], [2.09, 0.6], [2.17, 0.5], [3.31, 0.35], [4.7, 0.2]]
const METAL: Steps = [[1, 1], [1.41, 0.8], [2.23, 0.7], [2.87, 0.6], [4.31, 0.5], [6.1, 0.35], [8.7, 0.2]]
const DISTANT: Steps = [[1, 1], [1.19, 0.5], [2, 0.35]]
function bell(k: Kit, t: number, pitch: number, dur: number, gain: number, wet: number, parts: Steps = BELL) {
  for (const [part, level] of parts) tone(k, t, 'sine', pitch * part, { dur: dur / (0.6 + part * 0.4), gain: gain * level, attack: 0.003, wet })
}
const far = (k: Kit, t: number, pitch: number, dur: number, gain: number) => bell(k, t, pitch, dur, gain, 1, DISTANT)
function clang(k: Kit, t: number, gain: number, pitch: number) {
  bell(k, t, pitch, 1.7, gain * 0.6, 0.4, METAL)
  hiss(k, t, 'white', 'highpass', 3000, 0.7, { dur: 0.05, gain: gain * 0.6, attack: 0.001, wet: 0.3 })
}
function bar(k: Kit, t: number, pitch: number, dur: number, gain: number, wet: number) {
  tone(k, t, 'sine', pitch, { dur, gain, wet })
  tone(k, t, 'sine', pitch * 3.93, { dur: dur * 0.35, gain: gain * 0.35, wet })
  tone(k, t, 'sine', pitch * 9.2, { dur: dur * 0.12, gain: gain * 0.15, wet })
}
function knock(k: Kit, t: number, pitch: number, gain: number, wet = 0.15) {
  tone(k, t, 'sine', [[0, pitch * 1.3], [0.012, pitch]], { dur: 0.09, gain, attack: 0.001, wet })
  tone(k, t, 'triangle', pitch * 2.42, { dur: 0.04, gain: gain * 0.4, attack: 0.001, wet })
  hiss(k, t, 'white', 'bandpass', pitch * 3, 1.5, { dur: 0.012, gain: gain * 0.4, attack: 0.001, wet })
}
function thump(k: Kit, t: number, pitch: number, dur: number, gain: number, wet: number) {
  tone(k, t, 'sine', [[0, pitch * 3.2], [0.03, pitch * 1.4], [dur, pitch * 0.8]], { dur, gain, wet, drive: 2.2 })
  hiss(k, t, 'brown', 'lowpass', 700, 0.7, { dur: dur * 0.4, gain: gain * 0.7, wet })
  // Small speakers leave out the bottom, and hear the blow by this instead.
  tone(k, t, 'triangle', [[0, pitch * 11], [0.05, pitch * 7], [dur * 0.5, pitch * 6]], { dur: Math.min(0.28, dur * 0.6), gain: gain * 0.7, attack: 0.002, wet })
  hiss(k, t, 'pink', 'bandpass', pitch * 9, 1.1, { dur: Math.min(0.12, dur * 0.4), gain: gain * 0.9, attack: 0.002, wet })
}
/** A hide on a hoop, struck with the hand. */
function hide(k: Kit, t: number, gain: number, pitch = 92) {
  tone(k, t, 'sine', [[0, pitch * 1.7], [0.04, pitch]], { dur: 0.42, gain, wet: 0.3, drive: 1.8 })
  tone(k, t, 'triangle', [[0, pitch * 4.6], [0.06, pitch * 3.6]], { dur: 0.2, gain: gain * 0.5, attack: 0.002, wet: 0.3 })
  hiss(k, t, 'pink', 'bandpass', 1300, 0.9, { dur: 0.07, gain: gain * 0.5, attack: 0.001, wet: 0.3 })
}
/** Faster and louder until it stops. */
function roll(k: Kit, t: number, dur: number, blows: number, gain: number) {
  for (let i = 0; i < blows; i++) hide(k, t + dur * (1 - (1 - i / blows) ** 1.6), gain * (0.4 + (i / blows) * 0.6), i % 2 ? 84 : 98)
}
function bones(k: Kit, t: number, gain: number, n: number) {
  for (let i = 0; i < n; i++) knock(k, t + i * (0.02 + k.r() * 0.035), 1100 + k.r() * 1500, gain * (0.5 + k.r() * 0.6), 0.2)
}
/** A string: a burst of noise that goes round and round and loses its edge. */
function pluck(k: Kit, t: number, pitch: number, dur: number, gain: number, { bright = 0.5, wet = 0.3, pan = 0, body = 1 } = {}) {
  const buffer = new AudioBuffer({ length: Math.ceil(dur * RATE), sampleRate: RATE })
  const d = buffer.getChannelData(0)
  const period = RATE / pitch - 0.5
  const n = Math.floor(period)
  const part = period - n
  const keep = 0.001 ** (1 / (pitch * dur * 0.9))
  let soft = 0
  for (let i = 0; i < d.length; i++) {
    if (i < n + 2) d[i] = soft += (k.r() * 2 - 1 - soft) * (0.15 + bright * 0.8)
    else d[i] = keep * 0.5 * ((1 - part) * (d[i - n]! + d[i - n - 1]!) + part * (d[i - n - 1]! + d[i - n - 2]!))
  }
  const source = new AudioBufferSourceNode(k.c, { buffer })
  finish(k, source, t, { dur, gain, attack: 0.002, hold: 0.5, wet, pan, band: [[pitch, 0.7, 1], [240 * body, 1.4, 0.8], [900, 0.8, 0.8], [2600, 0.7, 0.5]] })
  source.start(t)
}
/** Hammers on doubled strings. */
function dulcimer(k: Kit, t: number, pitch: number, dur: number, gain: number, pan: number) {
  for (const [after, level] of [[0, 1], [0.075, 0.55], [0.15, 0.35]] as const) {
    pluck(k, t + after, pitch, dur, gain * level, { bright: 0.95, wet: 0.35, pan, body: 1.6 })
    pluck(k, t + after, pitch * 1.003, dur, gain * level * 0.7, { bright: 0.95, wet: 0.35, pan, body: 1.6 })
  }
}
function musicBox(k: Kit, t: number, pitches: readonly number[], step: number, gain: number) {
  pitches.forEach((pitch, i) => {
    const at = t + i * step
    tone(k, at, 'sine', pitch, { dur: 1.3, gain, attack: 0.002, wet: 0.4 })
    tone(k, at, 'sine', pitch * 4.02, { dur: 0.35, gain: gain * 0.35, attack: 0.001, wet: 0.4 })
    knock(k, at, 2600, gain * 0.08)
  })
}
function shimmer(k: Kit, t: number, pitches: readonly number[], step: number, dur: number, gain: number) {
  pitches.forEach((pitch, i) => {
    tone(k, t + i * step, 'sine', pitch, { dur, gain, attack: 0.004, wet: 0.55, pan: ((i % 3) - 1) * 0.4 })
    tone(k, t + i * step, 'sine', pitch * 2.01, { dur: dur * 0.6, gain: gain * 0.3, attack: 0.004, wet: 0.55 })
  })
}
function jingle(k: Kit, t: number, gain: number, dur: number) {
  for (let s = 0; s < dur; s += 0.045 + k.r() * 0.03) for (const pitch of [5200, 6900, 8300]) tone(k, t + s, 'sine', pitch * (0.98 + k.r() * 0.04), { dur: 0.09, gain: gain * 0.4 * (1 - (s / dur) * 0.6), attack: 0.001, wet: 0.3, pan: k.r() - 0.5 })
}

/* Throats, of people and of what is not */

/** A rough wave through the hollows of a mouth. */
function throat(k: Kit, t: number, pitch: Steps, dur: number, gain: number, band: Bands, more: Partial<Shape>) {
  for (const detune of [-9, 7]) tone(k, t, 'sawtooth', pitch, { dur, gain, band, hold: 0.6, wet: 0.3, ...more }, detune)
}
function growl(k: Kit, t: number, dur: number, gain: number, pitch = 52, open = 1) {
  for (let i = 0; i < 2; i++) throat(k, t, [[0, pitch * (1 + i * 0.03)], [dur * 0.5, pitch * 1.25], [dur, pitch * 0.85]], dur, gain, [[280 * open, 2.5, 1], [620 * open, 3, 0.8], [1500 * open, 4, 0.35]], { attack: dur * 0.25, hold: 0.65, drive: 4, vib: [23 + i * 6, 190, 0.05] })
  hiss(k, t, 'pink', 'bandpass', [[0, 300], [dur * 0.5, 700 * open], [dur, 350]], 1.2, { dur, gain: gain * 0.35, attack: dur * 0.3, hold: 0.6, wet: 0.3 })
}
function roar(k: Kit, t: number, dur: number, gain: number) {
  growl(k, t, dur, gain, 78, 1.7)
  growl(k, t + 0.02, dur * 0.9, gain * 0.7, 117, 2.1)
  hiss(k, t, 'pink', 'bandpass', [[0, 500], [dur * 0.25, 1500], [dur, 400]], 0.7, { dur, gain: gain * 0.7, attack: 0.08, hold: 0.4, wet: 0.45 })
}
function choir(k: Kit, t: number, pitches: readonly number[], dur: number, gain: number, fall = 1) {
  pitches.forEach((pitch, i) => throat(k, t + i * 0.03, [[0, pitch], [dur * 0.5, pitch], [dur, pitch * fall]], dur, gain, [[620, 5, 1], [1050, 7, 0.55], [2700, 8, 0.2]], { attack: dur * 0.35, hold: 0.55, wet: 0.7, vib: [4.6 + i * 0.35, 16, 0.4] }))
}
/** Monks, a long way down a stone corridor. Each pitch lasts from its share of the time to the next one's. */
function chant(k: Kit, t: number, dur: number, pitches: Steps, gain: number) {
  for (const [part, pan] of [[1, -0.4], [1.498, 0.4], [0.5, 0]] as const) {
    const steps = pitches.flatMap(([share, pitch], i): [number, number][] => (i === 0 ? [[0, pitch * part]] : [[share * dur - 0.09, pitches[i - 1]![1] * part], [share * dur, pitch * part]]))
    for (const detune of [-8, 6]) tone(k, t, 'sawtooth', steps, { dur, gain: gain * (pan > 0 ? 0.55 : 0.8), attack: Math.min(0.5, dur * 0.25), hold: 0.7, band: [[390, 5, 1], [760, 7, 0.7], [2450, 9, 0.12]], wet: 0.8, pan, vib: [4.4, 11, 0.6] }, detune)
  }
}
function crowd(k: Kit, t: number, dur: number, gain: number) {
  for (let i = 0; i < 12; i++) {
    const pitch = 105 + k.r() * 130
    const mouth = 500 + k.r() * 400
    throat(k, t + k.r() * dur * 0.35, [[0, pitch], [0.25, pitch * (1.05 + k.r() * 0.3)], [dur * 0.55, pitch * 0.9]], dur * (0.4 + k.r() * 0.22), gain * 0.22, [[mouth, 4, 1], [mouth * 1.9, 6, 0.5]], { attack: 0.12, wet: 0.45, pan: k.r() * 1.6 - 0.8 })
  }
  hiss(k, t, 'pink', 'bandpass', 800, 0.7, { dur, gain: gain * 0.2, attack: dur * 0.3, hold: 0.5, wet: 0.4 })
}

/* Outdoors */

function wind(k: Kit, t: number, dur: number, gain: number, high = 1) {
  for (let i = 0; i < 3; i++) {
    const steps: [number, number][] = []
    for (let s = 0; s <= dur + 1.4; s += 1.4) steps.push([Math.min(s, dur), (260 + i * 210) * high * (0.7 + k.r() * 0.9)])
    hiss(k, t, 'pink', 'bandpass', steps, 5 + i * 3, { dur, gain: gain * (1 - i * 0.22), attack: Math.min(1.2, dur * 0.25), hold: 0.7, wet: 0.35, pan: i - 1 })
  }
}
function crickets(k: Kit, t: number, dur: number, gain: number) {
  const chirps: Speck[] = []
  for (const [pitch, every, pan, level, from] of [[4300, 0.62, -0.7, 1, 0], [4720, 0.75, 0.6, 0.7, 0.3], [3850, 0.93, 0.1, 0.45, 0.5]] as const) {
    for (let s = from; s < dur - 0.2; s += every * (0.96 + k.r() * 0.08)) {
      if (k.r() > 0.07) for (let i = 0; i < 3; i++) chirps.push({ at: s + i * 0.034, dur: 0.026, gain: gain * level, attack: 0.006, hold: 0.5, pan, next: hum(pitch) })
    }
  }
  scatter(k, t, dur, 0.12, chirps)
}
function bird(k: Kit, t: number, pitch: number, gain: number, pan: number) {
  const calls = 2 + Math.floor(k.r() * 4)
  for (let i = 0; i < calls; i++) {
    const own = pitch * (0.92 + k.r() * 0.25)
    tone(k, t + i * 0.12, 'sine', [[0, own], [0.03, own * 1.35], [0.09, own * 0.88]], { dur: 0.1, gain, attack: 0.012, hold: 0.4, wet: 0.35, pan })
  }
}
function birds(k: Kit, t: number, dur: number, gain: number) {
  for (let s = 0.1; s < dur - 0.7; s += 0.35 + k.r() * 0.9) bird(k, t + s, 2300 + k.r() * 2400, gain * (0.3 + k.r() * 0.7), k.r() * 1.6 - 0.8)
}
function owl(k: Kit, t: number, gain: number, pan: number, pitch: number) {
  for (const [at, dur, part] of [[0, 0.3, 1], [0.62, 0.17, 0.97], [0.86, 0.2, 1], [1.22, 0.62, 0.98]] as const) {
    const own = pitch * part
    tone(k, t + at, 'sine', [[0, own * 0.93], [0.06, own], [dur, own * 0.94]], { dur, gain, attack: 0.05, hold: 0.5, wet: 0.7, pan })
    tone(k, t + at, 'triangle', own * 2, { dur, gain: gain * 0.1, attack: 0.06, hold: 0.5, wet: 0.7, pan })
    hiss(k, t + at, 'pink', 'bandpass', own * 1.5, 3, { dur, gain: gain * 0.12, attack: 0.04, hold: 0.5, wet: 0.7, pan })
  }
}
const ember = (k: Kit, at: number, gain: number, pan: number): Speck => ({ at, dur: 0.012 + k.r() * 0.05, gain, attack: 0.001, hold: 0, pan, next: spit(k.r, 900 + k.r() ** 2 * 5200, 3) })
/** So many embers at once, within `dur`. */
const embers = (k: Kit, t: number, dur: number, n: number, gain: number) => scatter(k, t, dur, 0.08, Array.from({ length: n }, () => ember(k, k.r() * dur, gain, k.r() * 1.6 - 0.8)))
function burning(k: Kit, t: number, dur: number, gain: number) {
  hiss(k, t, 'brown', 'lowpass', 420, 0.6, { dur, gain: gain * 0.9, attack: Math.min(0.6, dur * 0.2), hold: 0.75, wet: 0.05 })
  hiss(k, t, 'pink', 'bandpass', 620, 0.5, { dur, gain: gain * 0.35, attack: Math.min(0.5, dur * 0.2), hold: 0.75, wet: 0.05 })
  const crackle: Speck[] = []
  for (let s = 0; s < dur - 0.1; s += 0.02 + k.r() ** 2 * 0.22) crackle.push(ember(k, s, gain * (0.25 + k.r() ** 3 * 1.3), k.r() * 1.4 - 0.7))
  scatter(k, t, dur, 0.08, crackle)
}
function ignite(k: Kit, t: number, gain: number) {
  hiss(k, t, 'pink', 'bandpass', [[0, 700], [0.08, 1400], [1.2, 260]], 0.6, { dur: 1.3, gain, attack: 0.05, wet: 0.35 })
  thump(k, t, 52, 0.9, gain * 0.9, 0.35)
}
/** The fire takes the whole picture. It only swells and dies down, since a rush of air here was too much. */
function sweep(k: Kit, t: number, gain: number) {
  hiss(k, t, 'brown', 'lowpass', 340, 0.6, { dur: 1.7, gain: gain * 0.42, attack: 0.55 })
  embers(k, t + 0.1, 1.1, 12, gain * 0.35)
}
const quench = (k: Kit, t: number, dur: number, gain: number) => hiss(k, t, 'white', 'bandpass', [[0, 2200], [dur, 700]], 0.75, { dur, gain, attack: 0.1, wet: 0.3 })
const whoosh = (k: Kit, t: number, dur: number, gain: number, top: number) => hiss(k, t, 'pink', 'bandpass', [[0, 180], [dur * 0.55, top], [dur, 240]], 0.9, { dur, gain, attack: dur * 0.5, wet: 0.2 })

/* Closer than anyone would like */

function beat(k: Kit, t: number, gain: number) {
  thump(k, t, 46, 0.2, gain, 0.12)
  thump(k, t + 0.2, 40, 0.24, gain * 0.7, 0.12)
  tone(k, t, 'triangle', [[0, 420], [0.09, 300]], { dur: 0.13, gain: gain * 0.7, wet: 0.1 })
  tone(k, t + 0.2, 'triangle', [[0, 380], [0.09, 270]], { dur: 0.13, gain: gain * 0.5, wet: 0.1 })
}
function step(k: Kit, t: number, gain: number, pan = 0) {
  hiss(k, t, 'brown', 'lowpass', 900, 0.8, { dur: 0.09, gain, attack: 0.004, wet: 0.2, pan })
  hiss(k, t + 0.03, 'pink', 'bandpass', 2300, 1.2, { dur: 0.08, gain: gain * 0.28, attack: 0.02, wet: 0.2, pan })
}
/** A few people bring down their sticks, not quite at once. */
function staff(k: Kit, t: number, gain: number) {
  for (let i = 0; i < 4; i++) {
    const at = t + (i ? 0.012 + k.r() * 0.05 : 0)
    const own = gain * (i ? 0.45 : 1)
    thump(k, at, 78 + k.r() * 14, 0.2, own * 0.7, 0.3)
    knock(k, at, 230 + k.r() * 90, own * 0.8, 0.3)
  }
}
function scratch(k: Kit, t: number, gain: number) {
  hiss(k, t, 'white', 'bandpass', [[0, 1700], [0.08, 4200], [0.13, 2600]], 2.4, { dur: 0.13, gain, attack: 0.012, hold: 0.45, wet: 0.2 })
  hiss(k, t, 'pink', 'bandpass', 420, 2, { dur: 0.16, gain: gain * 0.5, attack: 0.004, wet: 0.2 })
}
function crunch(k: Kit, t: number, gain: number) {
  thump(k, t, 58, 0.5, gain, 0.4)
  for (let i = 0; i < 15; i++) hiss(k, t + i * 0.011 + k.r() * 0.02, 'white', 'bandpass', 500 + k.r() * 3600, 3, { dur: 0.02 + k.r() * 0.05, gain: gain * (0.9 - i * 0.045), attack: 0.001, wet: 0.25, drive: 2, pan: k.r() - 0.5 })
  knock(k, t + 0.02, 640, gain * 0.5, 0.4)
  knock(k, t + 0.05, 480, gain * 0.4, 0.4)
}
function creak(k: Kit, t: number, dur: number, gain: number) {
  for (const [part, level] of [[1, 1], [1.37, 0.6]] as const) tone(k, t, 'sawtooth', [[0, 16 * part], [dur * 0.6, 34 * part], [dur, 62 * part]], { dur, gain: gain * level, attack: dur * 0.3, hold: 0.8, band: [[520, 9, 1], [1180, 12, 0.8], [2350, 14, 0.4]], wet: 0.35, vib: [3, 120, 0.1] })
}

interface Sound {
  /** Starts its dice, so that it comes out the same every time. */
  readonly id: string
  readonly len: number
  readonly make: Make
  /** Next to the others, in decibels. */
  readonly level: number
  /** What never stops under a loop. Whatever has one goes round without a seam. */
  readonly bed?: (k: Kit, t: number, dur: number) => void
}

export const EFFECTS: Readonly<Record<Effect, Sound>> = {
  message: { id: 'bone', len: 0.35, level: -10, make: (k, t) => (knock(k, t, 1180, 0.5, 0.18), knock(k, t + 0.055, 1560, 0.32, 0.18)) },
  vote: { id: 'hide', len: 1, level: -6, make: (k, t) => (hide(k, t, 0.9), bones(k, t + 0.07, 0.24, 6)) },
  doubt: { id: 'sour', len: 1.4, level: -10, make: (k, t) => (bar(k, t, 494, 0.9, 0.35, 0.4), bar(k, t + 0.09, 523, 1, 0.35, 0.4)) },
  gone: { id: 'cracked', len: 4.5, level: -7, make: (k, t) => bell(k, t, 185, 4.2, 0.36, 0.5, CRACKED) },
  score: { id: 'dulcimer', len: 2.2, level: -9, make: (k, t) => [294, 440, 587, 698].forEach((pitch, i) => dulcimer(k, t + i * 0.09, pitch, 1.5, 0.35, i * 0.25 - 0.4)) },
  solved: { id: 'dark', len: 3.6, level: -8, make: (k, t) => (musicBox(k, t, [880, 1047, 1319, 1175], 0.2, 0.3), choir(k, t + 0.8, [220, 277, 330, 440], 2.6, 0.22)) },
  dusk: { id: 'bellcrickets', len: 5.4, level: -9, make: (k, t) => (bell(k, t, 165, 3.6, 0.34, 0.5), bell(k, t + 1.1, 147, 3.8, 0.26, 0.55), crickets(k, t + 1.8, 3.4, 0.09)) },
  sunrise: {
    id: 'bellbirds', len: 5.4, level: -10,
    make: (k, t) => {
      for (const [at, pitch] of [[0, 392], [0.55, 330], [1.1, 294], [1.8, 392], [2.35, 330]] as const) bell(k, t + at, pitch, 2.4, 0.24, 0.5)
      birds(k, t + 1.6, 3.6, 0.1)
    },
  },
  /* The shadows, one by one */
  gather: { id: 'gather', len: 7, level: -14, make: (k, t) => (far(k, t + 0.1, 147, 2, 0.24), burning(k, t, 6.6, 0.12)) },
  roll: { id: 'roll', len: 0.6, level: -9, make: (k, t) => roll(k, t, 0.53, 7, 0.6) },
  villager: { id: 'villager', len: 0.5, level: -13, make: (k, t) => (knock(k, t, 300, 0.35), hide(k, t, 0.3, 110)) },
  jester: {
    id: 'jester', len: 0.9, level: -9,
    make: (k, t) => {
      hide(k, t, 0.6, 84)
      jingle(k, t, 0.3, 0.5)
      tone(k, t + 0.1, 'triangle', [[0, 500], [0.12, 800], [0.24, 560], [0.36, 900]], { dur: 0.42, gain: 0.16, hold: 0.6, wet: 0.2 })
    },
  },
  bodyguard: { id: 'bodyguard', len: 1.9, level: -9, make: (k, t) => (hide(k, t, 0.6, 84), step(k, t, 0.6), clang(k, t + 0.1, 0.5, 520)) },
  seer: { id: 'seer', len: 1.6, level: -9, make: (k, t) => (hide(k, t, 0.6, 84), whoosh(k, t, 0.5, 0.2, 3000), shimmer(k, t, [659, 988, 1319, 1760, 2349], 0.06, 0.9, 0.2)) },
  cub: { id: 'cub', len: 1.1, level: -8, make: (k, t) => (hide(k, t, 0.6, 84), growl(k, t, 0.7, 0.4, 92, 1.7)) },
  wolf: { id: 'wolf', len: 2.1, level: -5, make: (k, t) => (hide(k, t, 0.6, 84), roar(k, t, 1.6, 0.8), thump(k, t + 0.26, 48, 0.6, 0.8, 0.3)) },
}

export const AMBIENCE: Readonly<Record<Ambience, Sound>> = {
  day: {
    id: 'village', len: 16, level: -20,
    make: (k, t) => {
      for (let s = 0.6; s < 14.5; s += 1.8 + k.r() * 2.4) bird(k, t + s, 2400 + k.r() * 2000, 0.1 * (0.4 + k.r()), k.r() * 1.8 - 0.9)
      // The smith is at work, further down.
      for (const at of [2, 3.1, 4.2, 10.4, 11.5]) (clang(k, t + at, 0.024, 1320), clang(k, t + at + 0.42, 0.012, 1360))
      crowd(k, t + 6.2, 2.4, 0.2)
      crowd(k, t + 12.4, 2, 0.16)
    },
    bed: (k, t, dur) => hiss(k, t, 'pink', 'lowpass', 900, 0.5, { dur, gain: 0.08, hold: 0.99, wet: 0.1 }),
  },
  night: {
    id: 'owlnight', len: 18, level: -20,
    make: (k, t) => (crickets(k, t, 18, 0.14), owl(k, t + 3.2, 0.09, 0.6, 372), owl(k, t + 12, 0.06, -0.6, 350)),
    bed: (k, t, dur) => hiss(k, t, 'brown', 'lowpass', 300, 0.5, { dur, gain: 0.14, hold: 0.99, wet: 0.1 }),
  },
  voting: {
    id: 'firehide', len: 16, level: -18,
    make: (k, t) => {
      for (let i = 0; i < 8; i++) {
        hide(k, t + i * 2, 0.5, 80)
        if (i % 2) hide(k, t + i * 2 + 1.5, 0.24, 104)
      }
    },
    bed: (k, t, dur) => burning(k, t, dur, 0.4),
  },
}

/* The scenes. Every moment here, in seconds, is one that is also written out in scenes.js. */

interface Cue {
  readonly at: number
  /** For how long, if it goes on under others. Such a cue also plays when the scene starts in the middle of it. */
  readonly lasts?: number
  readonly play: (k: Kit, t: number, dur: number) => void
}
const cue = (at: number, play: Make): Cue => ({ at, play })
const long = (at: number, lasts: number, play: (k: Kit, t: number, dur: number) => void): Cue => ({ at, lasts, play })
const many = (n: number, of: (i: number) => Cue): Cue[] => Array.from({ length: n }, (_, i) => of(i))

const upToTheFire = (votes: number): Cue[] => [
  long(0, 0.9, (k, t, dur) => crickets(k, t, dur, 0.05)),
  cue(0.1, (k, t) => far(k, t, 147, 2.4, 0.3)),
  ...many(8, (i) => cue(0.35 + i * 0.17, (k, t) => step(k, t, 0.3, i % 2 ? 0.6 : -0.6))),
  ...many(votes, (i) => cue(0.75 + i * 0.21, (k, t) => (scratch(k, t, 0.5), hide(k, t, 0.42)))),
  long(0.9, 1.4, (k, t, dur) => crowd(k, t, dur, 0.5)),
  ...many(3, (i) => cue(1.7 + i * 0.09, (k, t) => whoosh(k, t, 0.6, 0.35, 1500))),
  long(1.95, 0.4, (k, t, dur) => roll(k, t, dur, 5, 0.6)),
  cue(2.35, (k, t) => ignite(k, t, 0.9)),
]
const burned = (guilty: boolean, votes: number): Cue[] => [
  ...upToTheFire(votes),
  long(2.35, 3.6, (k, t, dur) => burning(k, t, dur, 0.6)),
  long(2.8, 2.7, (k, t, dur) => chant(k, t, dur, guilty ? [[0, 110], [0.5, 117]] : [[0, 147], [0.5, 131]], 0.26)),
  ...(guilty
    ? [long(3, 1.2, (k, t, dur) => growl(k, t, dur, 0.4)), long(4.15, 1.35, (k, t, dur) => roar(k, t, dur, 0.6))]
    : [long(3, 2.6, (k, t, dur) => wind(k, t, dur, 0.5, 1.6)), long(3.3, 2.3, (k, t, dur) => choir(k, t, [330, 392], dur, 0.3, 0.72)), long(4.3, 1.1, (k, t, dur) => crowd(k, t, dur, 0.16))]),
  cue(4.15, (k, t) => hide(k, t, 0.9, 70)),
  long(4.8, 0.95, (k, t, dur) => quench(k, t, dur, 0.08)),
  cue(5.35, (k, t) => sweep(k, t, 0.9)),
  cue(5.9, (k, t) => (guilty ? bell(k, t, 147, 2.6, 0.26, 0.6, CRACKED) : bell(k, t, 175, 2.6, 0.26, 0.6))),
  long(6.8, 1.5, (k, t, dur) => crickets(k, t, dur, 0.07)),
]
const dragged = (votes: number): Cue[] => [
  ...upToTheFire(votes),
  long(2.35, 3, (k, t, dur) => burning(k, t, dur, 0.6)),
  long(2.8, 2.1, (k, t, dur) => chant(k, t, dur, [[0, 110], [0.64, 117]], 0.26)),
  long(3, 1.1, (k, t, dur) => growl(k, t, dur, 0.35, 74, 1.4)),
  long(4.15, 1, (k, t, dur) => roar(k, t, dur, 0.45)),
  long(4.95, 0.6, (k, t, dur) => quench(k, t, dur, 0.08)),
  long(5.2, 0.5, (k, t, dur) => hiss(k, t, 'brown', 'lowpass', 160, 1, { dur, gain: 0.8, attack: dur * 0.7, wet: 0.2 })),
  // Out of the ashes
  cue(5.45, (k, t) => (thump(k, t, 50, 0.6, 1, 0.3), embers(k, t, 0.3, 16, 0.6))),
  long(5.5, 1.7, (k, t, dur) => (whoosh(k, t, 0.55, 0.5, 1200), growl(k, t, dur, 0.4, 60, 1.2))),
  long(5.5, 0.55, (k, t, dur) => roll(k, t, dur, 7, 0.55)),
  cue(6.05, (k, t) => (crunch(k, t, 0.55), crowd(k, t, 0.9, 0.7))),
  cue(6.3, (k, t) => step(k, t, 0.5)),
  cue(6.42, (k, t) => step(k, t, 0.5)),
  long(6.5, 0.75, (k, t, dur) => (whoosh(k, t, 0.5, 0.6, 1600), roll(k, t, dur, 10, 0.7))),
  cue(6.92, (k, t) => whoosh(k, t, 0.36, 0.7, 900)),
  // And gone again
  cue(7.25, (k, t) => (thump(k, t, 44, 0.9, 1, 0.45), hide(k, t, 1, 60), ignite(k, t + 0.05, 0.8), burning(k, t + 0.05, 0.9, 0.7))),
  cue(7.75, (k, t) => sweep(k, t, 0.9)),
  cue(8.4, (k, t) => bell(k, t, 139, 2.5, 0.28, 0.6, CRACKED)),
  long(9.2, 1.4, (k, t, dur) => crickets(k, t, dur, 0.07)),
]
const HEARTBEATS = [1.3, 2.02, 2.64, 3.17]
const hunted = (spared: boolean): Cue[] => [
  long(0, 1, (k, t, dur) => crickets(k, t, dur, 0.11)),
  long(0, 3.6, (k, t, dur) => wind(k, t, dur, 0.3)),
  ...many(3, (i) => cue(0.2 + i * 0.36, (k, t) => step(k, t, 0.4, i % 2 ? 0.15 : -0.15))),
  ...HEARTBEATS.map((at) => cue(at, (k, t) => beat(k, t, 0.45 + (at - 1.3) * 0.2))),
  long(1.7, 1.9, (k, t, dur) => chant(k, t, dur, [[0, 98], [0.53, 104]], 0.24)),
  long(2.05, 1.5, (k, t, dur) => (creak(k, t, dur, 0.35), growl(k, t, dur, 0.3, 40, 0.8))),
  long(2.1, 1.5, (k, t, dur) => roll(k, t, dur, 9, 0.5)),
  cue(3.35, (k, t) => whoosh(k, t, 0.36, 0.6, 1400)),
  ...(spared
    ? [
        cue(3.65, (k, t) => (clang(k, t, 0.75, 520), thump(k, t, 60, 0.4, 0.7, 0.3), hide(k, t, 0.7, 76))),
        long(3.72, 0.55, (k, t, dur) => creak(k, t, dur, 0.55)),
        cue(4.3, (k, t) => (clang(k, t, 0.45, 780), whoosh(k, t, 0.8, 0.6, 2200), growl(k, t + 0.05, 0.9, 0.22, 62, 1.5))),
        cue(4.5, (k, t) => [294, 370, 440, 587].forEach((pitch, i) => pluck(k, t + i * 0.12, pitch, 2.2, 0.34, { wet: 0.5 }))),
        cue(5.4, (k, t) => (bell(k, t, 392, 2.4, 0.18, 0.5), bell(k, t + 0.55, 330, 2, 0.16, 0.5))),
        long(5.9, 2.1, (k, t, dur) => birds(k, t, dur, 0.13)),
      ]
    : [cue(3.65, (k, t) => (crunch(k, t, 1), hide(k, t, 0.9, 62))), cue(4.3, (k, t) => bell(k, t, 196, 2.3, 0.26, 0.55)), long(4.9, 1.5, (k, t, dur) => birds(k, t, dur, 0.08))]),
]
const gathered: readonly Cue[] = [
  long(0, 2.1, (k, t, dur) => burning(k, t, dur, 0.4)),
  ...many(10, (i) => cue(0.35 + i * 0.12, (k, t) => staff(k, t, 0.2))),
  long(2, 0.7, (k, t, dur) => quench(k, t, dur, 0.25)),
  cue(2.5, (k, t) => hide(k, t, 0.9, 62)),
  long(2.5, 2.5, (k, t, dur) => chant(k, t, dur, [[0, 110], [0.44, 117], [0.72, 110]], 0.42)),
  cue(4.05, (k, t) => bones(k, t, 0.2, 4)),
  cue(4.9, (k, t) => bell(k, t, 147, 1.4, 0.35, 0.5, CRACKED)),
]

const cuesOf = (scene: Scene): readonly Cue[] => (scene.kind === 'end' ? gathered : scene.kind === 'night' ? hunted(scene.spared) : scene.dragged ? dragged(scene.votes) : burned(scene.guilty, scene.votes))
/** Until the last bell has faded, a little after the picture. */
const lastsFor = (scene: Scene) => (scene.kind === 'end' ? 6 : scene.kind === 'night' ? (scene.spared ? 8.6 : 7.2) : scene.dragged ? 11.2 : 8.8)

/** A scene that starts later or runs faster has its cues closer together, but every one of them sounds as it should. */
export function trackOf({ scene, again, rate }: Track): Sound {
  const from = again && scene.kind !== 'end' ? CUT[scene.kind] / 1000 : 0
  return {
    id: 'era',
    len: (lastsFor(scene) - from) / rate,
    level: -6,
    make: (k, t) => {
      for (const { at, lasts = 0, play } of cuesOf(scene)) if (at >= from || at + lasts > from + 0.2) play(k, t + Math.max(0, at - from) / rate, (at + lasts - Math.max(at, from)) / rate)
    },
  }
}

/** How long the end of a loop melts into its start, and how long what never stops is given to find its level. */
const SEAM = 1.5
const SETTLE = 2.5

async function offline(id: string, dur: number, make: Make): Promise<AudioBuffer> {
  const c = new OfflineAudioContext(2, Math.ceil(dur * RATE), RATE)
  const floor = new BiquadFilterNode(c, { type: 'highpass', frequency: 32 })
  const dry = c.createGain()
  const wet = new ConvolverNode(c, { buffer: room() })
  floor.connect(c.destination)
  dry.connect(floor)
  wet.connect(new GainNode(c, { gain: 0.9 })).connect(floor)
  make({ c, dry, wet, r: dice([...id].reduce((n, letter) => n * 31 + letter.charCodeAt(0), 7) | 0) }, 0.004)
  return c.startRendering()
}

/** Plays a sound into memory, at the level it asks for. Whatever comes out never clips. */
export async function render({ id, len, make, level, bed }: Sound): Promise<AudioBuffer> {
  const all = await offline(id, len + (bed ? SEAM : 0.4), make)
  const out = bed ? await looped(all, id, len, bed) : all
  const sides = [out.getChannelData(0), out.getChannelData(1)]
  const gain = 10 ** ((level - 6) / 20) / Math.max(loudnessOf(sides), 1e-6)
  for (const side of sides) for (let i = 0; i < side.length; i++) side[i] = held(side[i]! * gain)
  return out
}

/** What still rings when a loop ends is heard again at its start. What never stops is cut from its middle. */
async function looped(all: AudioBuffer, id: string, len: number, bed: NonNullable<Sound['bed']>): Promise<AudioBuffer> {
  const long = len + SEAM + 2 * SETTLE
  const under = await offline(`${id}-bed`, long, (k, t) => bed(k, t, long * 1.2))
  const out = new AudioBuffer({ numberOfChannels: 2, length: Math.floor(len * RATE), sampleRate: RATE })
  const start = SETTLE * RATE
  const seam = SEAM * RATE
  for (let ch = 0; ch < 2; ch++) {
    const over = all.getChannelData(ch)
    const low = under.getChannelData(ch)
    const to = out.getChannelData(ch)
    for (let i = 0; i < to.length; i++) {
      const turn = Math.min(1, i / seam) * (Math.PI / 2)
      to[i] = over[i]! + (over[to.length + i] ?? 0) + low[start + i]! * Math.sin(turn) + (i < seam ? low[start + to.length + i]! * Math.cos(turn) : 0)
    }
  }
  return out
}

/** As loud as its louder parts, not as its silences. */
function loudnessOf(sides: readonly Float32Array[]): number {
  const part = Math.floor(RATE * 0.05)
  const parts: number[] = []
  for (let i = 0; i < sides[0]!.length; i += part) {
    let sum = 0
    for (const side of sides) for (let j = i; j < Math.min(i + part, side.length); j++) sum += side[j]! ** 2
    parts.push(sum / part / 2)
  }
  const top = parts.sort((a, b) => b - a).slice(0, Math.ceil(parts.length * 0.2))
  return Math.sqrt(top.reduce((a, b) => a + b, 0) / top.length)
}
const held = (x: number) => (Math.abs(x) < 0.6 ? x : Math.sign(x) * (0.6 + 0.36 * Math.tanh((Math.abs(x) - 0.6) / 0.36)))
