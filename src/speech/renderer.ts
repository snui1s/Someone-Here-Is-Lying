import { attackedBy } from '../brain/facts.ts'
import type { Personality } from '../brain/personality.ts'
import { pick, type Rng } from '../engine/rng.ts'
import type { PlayerId, Reason, SpeechIntent } from '../engine/types.ts'
import * as say from './phrases.ts'
import { voiceOf, type Mood, type Voice } from './voices.ts'

/** Something everyone at the table heard. */
export interface Heard {
  readonly day: number
  readonly speaker: PlayerId
  readonly intent: SpeechIntent
}

export interface SpeechContext {
  readonly speaker: PlayerId
  readonly personality: Personality
  readonly names: readonly string[]
  readonly day: number
  /** All earlier speech, oldest first. */
  readonly heard: readonly Heard[]
  /** From 0 to 1. */
  readonly stress: number
  /** How many are still in the game, and how many of them are wolves. Everyone can work out both. */
  readonly living: number
  readonly wolves: number
  /** Who was found dead this morning. */
  readonly died: PlayerId | null
}

/** Turns meaning into words. It is never given roles or thoughts. */
export interface SpeechRenderer {
  render(intent: SpeechIntent, context: SpeechContext): string
}

type Vars = Readonly<Record<string, string>>

/** One way to build a sentence: a phrase from each part, in order. */
interface Plan {
  readonly parts: readonly (readonly string[])[]
  /** Sometimes said first. */
  readonly lead?: { readonly options: readonly string[]; readonly vars: Vars }
  /** Sometimes added at the end, when the sentence is still short. */
  readonly extra?: readonly string[]
  readonly vars: Vars
  /** What an opener would lead into. Null when the sentence starts well by itself. */
  readonly mood: Mood | null
  /** Spoken to one person, so it cannot end by addressing the whole table. */
  readonly direct?: boolean
}

/** How often a sentence starts with an interjection. */
const OPENING: Readonly<Record<Mood, number>> = { point: 0.3, muse: 0.35, reply: 0.4 }
const EXTRA_CHANCE = 0.5
/** Below this stress nobody loses their temper. Above it, ever more of their lines come out heated. */
const SIMMER = 0.3
/** How often a heated line starts with an outburst. */
const OUTBURST = 0.4
/** How often someone mentions how little time is left. */
const CLOCK = 0.15
/** People stop adding to a sentence that is already this long. */
const LONG = 45
/** An attack this many lines back still gets a retort rather than a fresh accusation. */
const RETORT_WINDOW = 8
const ATTEMPTS = 500
/** After this many repeats, any line may start with an interjection to tell it apart. */
const STUCK = 60

export class TemplateRenderer implements SpeechRenderer {
  private readonly lines = new Set<string>()
  /** How often each phrase was used in this game. The least used go first. */
  private readonly uses = new Map<string, number>()
  private readonly rng: Rng

  constructor(rng: Rng) {
    this.rng = rng
  }

  render(intent: SpeechIntent, context: SpeechContext): string {
    const heated = this.rng() < (context.stress - SIMMER) * 1.5
    const plans = plansFor(intent, context, this.rng, heated)
    const voice = voiceOf(context.speaker)
    const rejected = new Map<string, number>()
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const plan = pick(this.rng, plans)
      const chosen = plan.parts.filter((options) => options.length > 0).map((options) => this.leastUsed(options, rejected))
      // An aside is only worth hearing once a game.
      const unheard = (phrases: readonly string[] = []) => phrases.filter((phrase) => !this.uses.has(phrase))
      const extra = unheard(plan.extra)
      const lead = unheard(plan.lead?.options)
      if (extra.length > 0 && this.rng() < EXTRA_CHANCE && fill(chosen.join(' '), plan.vars).length < LONG) chosen.push(this.leastUsed(extra, rejected))
      if (lead.length > 0) chosen.unshift(this.leastUsed(lead, rejected))
      const line = this.compose(lead.length > 0 ? { ...plan, vars: { ...plan.vars, ...plan.lead!.vars } } : attempt > STUCK ? { ...plan, mood: plan.mood ?? 'reply' } : plan, chosen, heated ? { ...voice, tell: voice.hot.tell, ask: voice.hot.ask } : voice, heated)
      if (!this.lines.has(line)) {
        this.lines.add(line)
        for (const phrase of chosen) this.uses.set(phrase, (this.uses.get(phrase) ?? 0) + 1)
        return line
      }
      for (const phrase of chosen) rejected.set(phrase, (rejected.get(phrase) ?? 0) + 1)
    }
    throw new Error(`ran out of lines for ${intent.type}`)
  }

  private leastUsed(options: readonly string[], rejected: ReadonlyMap<string, number>): string {
    const cost = (phrase: string) => (this.uses.get(phrase) ?? 0) + (rejected.get(phrase) ?? 0)
    const least = Math.min(...options.map(cost))
    return pick(this.rng, options.filter((phrase) => cost(phrase) === least))
  }

  private compose({ vars, mood, direct = false }: Plan, chosen: readonly string[], voice: Voice, heated: boolean): string {
    const last = chosen.at(-1)!
    const words = chosen.map((phrase) => fill(phrase.replace(/[?.]$/, ''), vars))
    const short = words.join(' ').length < LONG
    if (heated && short && (mood || direct) && this.rng() < OUTBURST) words.unshift(pick(this.rng, voice.hot.openers))
    else if (!heated && mood && short && this.rng() < OPENING[mood]) words.unshift(pick(this.rng, voice.openers[mood]))
    const body = tidy(words.join(' '))
    if (last.endsWith('.')) return body
    const endings = (last.endsWith('?') ? voice.ask : voice.tell).filter((ending) => fits(body, ending) && !(direct && ending.includes('ทุกคน')))
    const ending = endings.length > 0 ? pick(this.rng, endings) : ''
    return tidy(`${body}${body.endsWith('ๆ') ? ' ' : ''}${ending}`)
  }
}

/** Phrases may hold other phrases, such as a topic that names someone. */
function fill(phrase: string, vars: Vars): string {
  const filled = phrase.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = vars[key]
    if (value === undefined) throw new Error(`no value for {${key}} in "${phrase}"`)
    return value
  })
  return filled.includes('{') ? fill(filled, vars) : filled
}

const tidy = (text: string) => text.replace(/ๆ(?=[ก-๙])/g, 'ๆ ').replace(/ +/g, ' ').trim()

/** Some closing words clash with a particle right after them. */
function fits(body: string, ending: string): boolean {
  if (ending === '' || ending === 'ครับ' || ending === 'คะ' || ending === 'จ๊ะ' || ending === 'ค่ะ') return true
  if (/(นะ|เนี่ย|ละ|ล่ะ|อะ|เยอะ|เถอะ)$/.test(body)) return false
  return !(ending === 'อะ' && /(เหรอ|เลย)$/.test(body))
}

/** Dates are left out for the same day about half the time, as people do. */
const dayWord = (day: number, today: number, rng: Rng) =>
  day === 0 ? 'ตอนแนะนำตัว' : day === today ? (rng() < 0.4 ? 'เมื่อกี้' : '') : day === today - 1 ? 'เมื่อวาน' : day === 1 ? 'วันแรก' : `วันที่ ${day} `
const nightWord = (night: number, today: number) => (night === today ? 'เมื่อคืน' : night === 1 ? 'คืนแรก' : `คืนที่ ${night} `)

/** Everything about one line that the wording depends on. */
class Scene {
  readonly context: SpeechContext
  readonly voice: Voice
  readonly rng: Rng
  readonly today: readonly Heard[]
  /** Stress has got the better of the speaker for this line. */
  readonly heated: boolean

  constructor(context: SpeechContext, rng: Rng, heated: boolean) {
    this.heated = heated
    this.context = context
    this.voice = voiceOf(context.speaker)
    this.rng = rng
    this.today = context.heard.filter((h) => h.day === context.day)
  }

  name(id: PlayerId): string {
    const { me, honorific, elder } = this.voice
    return id === this.context.speaker ? me : (elder?.id === id ? elder.honorific : honorific) + this.context.names[id]!
  }

  /** Remarks about how little time is left, or about losing the one who claimed to see. */
  clock(): Plan[] {
    const { living, wolves, died, heard } = this.context
    /** A wrong vote and one more night would hand the pack the game. */
    const lastChance = living - 2 <= wolves * 2
    const lost = died !== null && heard.some((h) => h.speaker === died && h.intent.type === 'claim_result')
    const plan = (lines: readonly string[], extra: Vars): Plan => ({ parts: [lines], vars: this.vars(extra), mood: 'muse' })
    return [
      ...(lost ? [plan(say.SEER_LOST, { lost: this.name(died) })] : []),
      ...(lastChance || living - 3 <= wolves * 2 ? [plan(lastChance ? say.LAST_CHANCE : say.LATE, { n: ` ${living} ` })] : []),
    ]
  }

  vars(extra: Vars = {}): Vars {
    return { me: this.voice.me, you: this.voice.you, ...extra }
  }

  /** The people and days a reason mentions. */
  details(reason: Reason): Record<string, string> {
    const { day: today } = this.context
    const on = 'day' in reason ? dayWord(reason.day, today, this.rng) : ''
    const night = 'day' in reason ? nightWord(reason.day, today) : ''
    const topic = pick(this.rng, say.TOPIC[reason.kind])
    const named = (x: PlayerId, y: PlayerId = x) => ({ on, night, x: this.name(x), y: this.name(y), topic })
    switch (reason.kind) {
      case 'voted_for':
      case 'no_reason':
      case 'followed':
        return named(reason.against)
      case 'victim_suspected':
        return named(reason.victim)
      case 'mismatch':
        return named(reason.said, reason.voted)
      case 'moved_vote':
        return named(reason.from, reason.to)
      case 'seer_said':
        return named(reason.by)
      case 'false_claim':
        return named(reason.about)
      case 'defended_wolf':
        return named(reason.wolf)
      case 'changed_story':
        return { on, night, topic, was: say.ROLE_NAME[reason.was], now: say.ROLE_NAME[reason.now] }
      default:
        return { on, night, topic }
    }
  }

  spokeJustNow(id: PlayerId): boolean {
    return this.context.heard.at(-1)?.speaker === id
  }

  /** The latest thing `by` said against `on`. */
  attack(by: PlayerId, on: PlayerId): Heard | undefined {
    return this.context.heard.findLast(({ speaker, intent }) => speaker === by && attackedBy(intent) === on)
  }

  /** Who already made this very point about `target` today. */
  whoSaid(reason: Reason, target: PlayerId): PlayerId[] {
    const { speaker } = this.context
    // "They accused me" means something else in another mouth.
    const personal = reason.kind === 'accused_me' || reason.kind === 'voted_me'
    const wanted = JSON.stringify(reason)
    return this.today.flatMap(({ speaker: by, intent }) => {
      if (personal && by !== speaker) return []
      if (intent.type === 'claim_result') return reason.kind === 'seer_said' && reason.by === by && intent.isWolf && intent.target === target ? [by] : []
      if (!('reason' in intent) || intent.target !== target || intent.reason.kind !== reason.kind || intent.type === 'defend') return []
      return JSON.stringify(intent.reason) === wanted ? [by] : []
    })
  }

  othersWho(type: SpeechIntent['type'], target: PlayerId): PlayerId | undefined {
    return this.today.findLast((h) => h.speaker !== this.context.speaker && h.intent.type === type && 'target' in h.intent && h.intent.target === target)?.speaker
  }
}

const noticed = (reason: Reason, speaker: PlayerId) =>
  reason.kind !== 'seer_said' ? say.NOTICED[reason.kind] : reason.by === speaker ? say.I_CHECKED : say.SEER_SAID

function accusing(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const { context, voice, rng } = scene
  const { speaker, personality, heard } = context
  const T = scene.name(target)
  const base = { ...scene.details(reason), T }
  const [byName, asThey, toFace] = [T, 'เขา', voice.you].map((t) => scene.vars({ ...base, t }))
  const facts = noticed(reason, speaker)
  const gut = reason.kind === 'gut'
  const said = scene.whoSaid(reason, target)

  const attack = heard.findLastIndex((h) => h.day === context.day && h.speaker === target && attackedBy(h.intent) === speaker)
  if (attack >= 0 && heard.length - attack <= RETORT_WINDOW) {
    return [{ parts: [say.RETORT, said.length > 0 && !gut && reason.kind !== 'seer_said' ? say.RETORT_AGAIN : facts], vars: toFace!, mood: null, direct: true }]
  }

  const ally = said.findLast((id) => id !== speaker) ?? scene.othersWho('accuse', target)
  const agreeing = ally !== undefined && rng() < 0.55
  const allied = scene.vars({ ...base, t: T, ally: ally === undefined ? '' : scene.name(ally) })
  if (said.length > 0) {
    if (reason.kind === 'seer_said') {
      return [{ parts: [reason.by === speaker ? say.AGAIN_MINE : say.AGAIN_SEER], vars: byName!, mood: 'point' }]
    }
    if (agreeing) return [{ parts: [say.AGREE, gut ? say.AGREE_GUT : say.AGREE_AGAIN], vars: allied, mood: null }]
    return [{ parts: [gut ? say.AGAIN_GUT : say.AGAIN], vars: byName!, mood: 'point' }]
  }
  if (agreeing) return [{ parts: [say.AGREE, facts], vars: allied, mood: null }]

  const friend = scene.othersWho('defend', target)
  if (friend !== undefined) return [{ parts: [say.DEFENDED, facts], vars: scene.vars({ ...base, t: T, friend: scene.name(friend) }), mood: null }]

  const tone = gut ? say.VERDICT.gut : personality.boldness > 0.66 ? say.VERDICT.firm : personality.boldness < 0.33 ? say.VERDICT.soft : say.VERDICT.middle
  const plain: Plan = { parts: [facts], extra: scene.heated && !gut ? voice.hot.attack : [...tone, ...(gut ? [] : voice.own.verdict)], vars: byName!, mood: gut ? 'muse' : 'point' }
  return [
    plain,
    plain,
    { parts: [say.SUSPECT, facts], vars: asThey!, mood: null },
    gut ? plain : { parts: [['{T}.'], facts, say.CHALLENGE], vars: toFace!, mood: null, direct: true },
  ]
}

function asking(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const vars = scene.vars({ ...scene.details(reason), T: scene.name(target), t: scene.voice.you })
  if (reason.kind === 'gut') return [{ parts: [scene.context.day === 0 ? say.ASK_CHAT : say.ASK_ANYTHING], vars, mood: null, direct: true }]
  if (scene.whoSaid(reason, target).length > 0) return [{ parts: [say.ASK_AGAIN], vars, mood: null, direct: true }]
  return [{ parts: [['{T}'], noticed(reason, scene.context.speaker), reason.kind === 'quiet' ? say.ASK_QUIET : say.ASK_WHY], vars, mood: null, direct: true }]
}

function denying(accuser: PlayerId | null, also: readonly PlayerId[], scene: Scene): Plan[] {
  const { speaker } = scene.context
  const { own, hot } = scene.voice
  if (accuser === null) return [{ parts: [say.UNPROMPTED], vars: scene.vars(), mood: 'muse' }]
  const attack = scene.attack(accuser, speaker)?.intent
  const answered = scene.today.some((h) => h.speaker === speaker && h.intent.type === 'deny' && (h.intent.accuser === accuser || h.intent.also?.includes(accuser)))
  // Someone who spoke just before knows they are being answered.
  const call =
    also.length > 1 ? say.CALL_ALL
    : also.length === 1 ? say.CALL_TWO
    : scene.spokeJustNow(accuser) && scene.rng() < 0.85 ? []
    : ['{who}']
  const details = attack && 'reason' in attack ? scene.details(attack.reason) : {}
  const reply = (body: readonly string[], extra: Vars = {}): Plan =>
    ({
      // A crowd cannot be called "you".
      parts: [call, also.length > 0 ? body.filter((phrase) => !phrase.includes('{you}')) : body],
      vars: scene.vars({ who: scene.name(accuser), other: also.length > 0 ? scene.name(also[0]!) : '', ...details, ...extra }),
      mood: 'reply',
      direct: true,
    })
  const snap = (plan: Plan): Plan => (scene.heated ? { ...plan, extra: hot.cornered } : plan)
  const general = snap(reply([...say.NOT_ME, ...own.notMe]))
  const outburst = scene.heated ? [reply(hot.cornered)] : []

  if (attack?.type === 'question' && attack.reason.kind === 'gut') {
    return [{ ...reply(scene.context.day <= 1 ? [...say.NOT_SURE, ...say.NOT_SURE_FIRST_DAY] : say.NOT_SURE), mood: 'muse' }]
  }
  if (also.length > 0) {
    const main = attack && 'reason' in attack ? say.ANSWER[attack.reason.kind] : attack?.type === 'claim_result' ? say.FALSE_RESULT : say.NOT_ME
    return [snap(reply(say.ANSWER_ALL)), snap(reply(main))]
  }
  if (attack?.type === 'side') return [reply(say.SIDED, { x: scene.name(attack.with) })]
  if (attack?.type === 'threaten') return [snap(reply(say.THREATENED))]
  if (attack?.type === 'dispute') return [reply(attack.role === 'villager' ? say.DOUBTED : [...say.DOUBTED, ...say.DOUBTED_SPECIAL], { role: say.ROLE_NAME[attack.role] })]
  if (attack?.type === 'claim_result') return answered ? [reply(say.FALSE_RESULT), general] : [reply(say.FALSE_RESULT)]
  if (!attack || !('reason' in attack)) return [general]
  const direct = snap(reply(attack.reason.kind === 'seer_said' && attack.reason.by === accuser ? say.FALSE_RESULT : say.ANSWER[attack.reason.kind]))
  if (answered) return [reply([...say.ALREADY_SAID, ...own.alreadySaid]), reply(own.alreadySaid), direct, ...outburst]
  if (attack.type === 'vote') return [direct, direct, reply(say.VOTED), general, ...outburst]
  return [direct]
}

function pressing(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const vars = scene.vars({ ...scene.details(reason), T: scene.name(target) })
  const call = scene.spokeJustNow(target) && scene.rng() < 0.6 ? [] : ['{T}']
  return [
    { parts: [call, say.PRESS, say.PRESS_ON], extra: scene.heated ? scene.voice.hot.attack : [], vars, mood: null, direct: true },
    { parts: [call, say.PRESS_ON], vars, mood: 'reply', direct: true },
  ]
}

function defending(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const T = scene.name(target)
  if (reason.kind !== 'gut') return [{ parts: [noticed(reason, scene.context.speaker)], vars: scene.vars({ ...scene.details(reason), t: T }), mood: null }]
  // Being asked something, or being cleared by an inspection, leaves nothing to object to.
  const accuser = scene.today.findLast(
    ({ speaker, intent }) =>
      speaker !== scene.context.speaker && (intent.type === 'accuse' || (intent.type === 'claim_result' && intent.isWolf)) && intent.target === target,
  )?.speaker
  if (accuser === undefined) return [{ parts: [say.DEFEND], vars: scene.vars({ T }), mood: null }]
  return [{ parts: [say.DEFEND_FROM], vars: scene.vars({ T, who: scene.name(accuser) }), mood: null, direct: true }]
}

function voting({ target, reason, from }: Extract<SpeechIntent, { type: 'vote' }>, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const base = { ...scene.details(reason), T: scene.name(target), t: 'เขา' }
  const vars = scene.vars({ ...base, from: from === null ? '' : scene.name(from) })
  const pointedBefore = scene.today.some((h) => h.speaker === speaker && h.intent.type !== 'vote' && attackedBy(h.intent) === target)
  const heads = from !== null ? say.VOTE_MOVE : pointedBefore ? [...say.VOTE_SAME, ...say.VOTE] : say.VOTE
  const said = scene.whoSaid(reason, target)
  const mood = scene.heated ? 'point' : null
  if (said.length === 0) return [{ parts: [heads, noticed(reason, speaker)], vars, mood }]

  const ally = said.findLast((id) => id !== speaker)
  const brief =
    reason.kind === 'seer_said' ? (reason.by === speaker ? say.VOTE_CHECKED : say.VOTE_SEER)
    : reason.kind === 'gut' ? say.VOTE_AGAIN_GUT
    : reason.kind === 'crowd' ? say.VOTE_CROWD
    : say.VOTE_AGAIN
  const short: Plan = { parts: [heads, brief], vars, mood }
  if (ally === undefined || reason.kind === 'seer_said') return [short]
  return [short, short, { parts: [heads, say.VOTE_ALLY], vars: { ...vars, ally: scene.name(ally) }, mood: null }]
}

function reporting({ night, target, isWolf }: Extract<SpeechIntent, { type: 'claim_result' }>, scene: Scene): Plan[] {
  const { speaker, day, heard } = scene.context
  const claims = heard.filter((h) => h.intent.type === 'claim_result')
  const rival = claims.findLast((h) => h.speaker !== speaker)?.speaker
  const vars = scene.vars({
    T: scene.name(target),
    night: nightWord(night, day),
    result: isWolf ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า',
    x: rival === undefined ? '' : scene.name(rival),
  })
  const known = heard.some((h) => h.speaker === speaker && (h.intent.type === 'claim_result' || (h.intent.type === 'introduce' && h.intent.role === 'seer')))
  const intro = known ? say.CLAIM_MORE : rival === undefined ? say.CLAIM_SEER : say.CLAIM_RIVAL
  return [{ parts: [intro, say.RESULT], vars, mood: null }]
}

function remarking(scene: Scene): Plan[] {
  const { speaker } = scene.context
  if (scene.context.day === 0) return [{ parts: [say.CHAT], vars: scene.vars(), mood: 'muse' }]
  if (scene.heated) return [{ parts: [scene.voice.hot.remark], vars: scene.vars(), mood: null }, ...scene.clock()]
  const own: Plan = { parts: [scene.voice.own.remark], vars: scene.vars(), mood: 'muse' }
  const general: Plan = { parts: [say.REMARK], vars: scene.vars(), mood: 'muse' }
  const pointed = scene.today.findLast((h) => h.speaker !== speaker && (h.intent.type === 'accuse' || h.intent.type === 'press'))
  if (!pointed) {
    const opening = scene.today.length < 4 ? say.REMARK_EARLY : []
    const early = [...opening, ...(scene.context.day === 1 ? say.REMARK_FIRST_DAY : [])]
    return early.length > 0 ? [own, general, { parts: [early], vars: scene.vars(), mood: null }] : [own, general]
  }
  return [own, general, { parts: [say.REMARK_AFTER], vars: scene.vars({ who: scene.name(pointed.speaker) }), mood: 'muse' }]
}

function plansFor(intent: SpeechIntent, context: SpeechContext, rng: Rng, heated: boolean): Plan[] {
  const scene = new Scene(context, rng, heated)
  const plans = wordingsOf(intent, scene)
  const clock = scene.clock()
  if (clock.length === 0 || (intent.type !== 'vote' && intent.type !== 'side') || rng() > CLOCK) return plans
  const { parts, vars } = pick(rng, clock)
  return plans.map((plan) => ({ ...plan, mood: null, lead: { options: parts[0]!, vars } }))
}

function wordingsOf(intent: SpeechIntent, scene: Scene): Plan[] {
  const { context } = scene
  const { speaker, day } = context
  const plain = (parts: readonly (readonly string[])[], extra: Vars = {}): Plan[] => [{ parts, vars: scene.vars(extra), mood: null }]
  switch (intent.type) {
    case 'accuse':
      return accusing(intent.target, intent.reason, scene)
    case 'question':
      return asking(intent.target, intent.reason, scene)
    case 'defend':
      return defending(intent.target, intent.reason, scene)
    case 'deny':
      return denying(intent.accuser, intent.also ?? [], scene)
    case 'press':
      return pressing(intent.target, intent.reason, scene)
    case 'vote':
      return voting(intent, scene)
    case 'introduce': {
      const about = intent.role === null ? say.AM_HIDING : intent.role === 'villager' ? say.AM_VILLAGER : say.AM_SPECIAL
      return plain([scene.voice.own.hello, about], { T: context.names[context.speaker]!, role: intent.role === null ? '' : say.ROLE_NAME[intent.role] })
    }
    case 'claim_result':
      return reporting(intent, scene)
    case 'remark':
      return remarking(scene)
    case 'accept': {
      const vars = { T: scene.name(intent.target) }
      return [...plain([say.ACCEPT], vars), ...plain([scene.voice.own.accept], vars)]
    }
    case 'side':
      return plain([say.SIDE], { w: scene.name(intent.with), a: scene.name(intent.against) })
    case 'dispute': {
      const rival = intent.role === 'seer' && context.heard.some((h) => h.speaker === speaker && h.intent.type === 'claim_result')
      const lines = rival ? say.DISPUTE_RIVAL : intent.role === 'cub' ? say.DISPUTE_CUB : intent.role === 'jester' ? [...say.DISPUTE_JESTER, ...say.DISPUTE] : say.DISPUTE
      return plain([lines], { T: scene.name(intent.target), role: say.ROLE_NAME[intent.role] })
    }
    case 'claim_role':
      return plain([intent.role === 'jester' ? say.CLAIM_JESTER : say.CLAIM_ROLE], { role: say.ROLE_NAME[intent.role] })
    case 'threaten':
      return plain([say.THREATEN], { T: scene.name(intent.target) })
    case 'claim_guard':
      return plain([say.CLAIM_GUARD], { night: nightWord(intent.night, day), T: intent.target === speaker ? 'ตัวเอง' : scene.name(intent.target) })
  }
}
