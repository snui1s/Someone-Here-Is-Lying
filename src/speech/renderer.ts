import { attackedBy, heldRoles, strikes, UNIQUE_ROLES } from '../brain/facts.ts'
import type { Personality } from '../brain/personality.ts'
import { pick, type Rng } from '../engine/rng.ts'
import type { PlayerId, Reason, SpeechIntent } from '../engine/types.ts'
import * as say from './phrases.ts'
import { callsThem, voiceOf, type Mood, type Voice } from './voices.ts'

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
  /** Wolves the votes have exposed so far. */
  readonly caught: readonly PlayerId[]
}

/** Turns meaning into words. It is never given roles or thoughts. */
export interface SpeechRenderer {
  render(intent: SpeechIntent, context: SpeechContext): string
}

type Vars = Readonly<Record<string, string>>

/** What a line did, for whoever has to follow it up. */
type Manner =
  /** Dealt with this very matter. */
  | { readonly kind: 'direct'; readonly about: string }
  /** Said something, though not about what was asked. */
  | { readonly kind: 'evasive' }
  | { readonly kind: 'asked'; readonly after: say.Asked }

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
  /** Loses its point when anyone says it again. */
  readonly once?: boolean
  /** Spoken to one person, so it cannot end by addressing the whole table. */
  readonly direct?: boolean
  /** The first part only calls someone, so a thought starts after it. */
  readonly called?: boolean
  readonly manner?: Manner
}

/** How often a sentence starts with an interjection. */
const OPENING: Readonly<Record<Mood, number>> = { point: 0.3, spot: 0.3, muse: 0.35, reply: 0.4, object: 0.4 }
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
  /** How the lines so far went, by their position in the talk. */
  private readonly manners = new Map<number, Manner>()
  private readonly rng: Rng

  constructor(rng: Rng) {
    this.rng = rng
  }

  render(intent: SpeechIntent, context: SpeechContext): string {
    const heated = this.rng() < (context.stress - SIMMER) * 1.5
    // An aside is only worth hearing once a game.
    const unheard = (phrases: readonly string[] = []) => phrases.filter((phrase) => !this.uses.has(phrase))
    const plans = plansFor(intent, context, this.rng, heated, this.manners).filter((plan) => !plan.once || plan.parts.every((options) => unheard(options).length > 0))
    const voice = voiceOf(context.speaker)
    const rejected = new Map<string, number>()
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const plan = pick(this.rng, plans)
      const chosen = plan.parts.filter((options) => options.length > 0).map((options) => this.leastUsed(plan.once ? unheard(options) : options, rejected))
      const extra = unheard(plan.extra)
      const lead = unheard(plan.lead?.options)
      // Nothing follows a question but its answer.
      if (extra.length > 0 && !chosen.at(-1)!.endsWith('?') && this.rng() < EXTRA_CHANCE && fill(chosen.join(' '), plan.vars).length < LONG) chosen.push(this.leastUsed(extra, rejected))
      if (lead.length > 0) chosen.unshift(this.leastUsed(lead, rejected))
      const line = this.compose(lead.length > 0 ? { ...plan, vars: { ...plan.vars, ...plan.lead!.vars } } : attempt > STUCK ? { ...plan, mood: plan.mood ?? 'reply' } : plan, chosen, heated ? { ...voice, tell: voice.hot.tell, ask: voice.hot.ask } : voice, heated)
      if (!this.lines.has(line)) {
        this.lines.add(line)
        if (plan.manner) this.manners.set(context.heard.length, plan.manner)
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

  private compose({ vars, mood, direct = false, called = false }: Plan, chosen: readonly string[], voice: Voice, heated: boolean): string {
    const last = chosen.at(-1)!
    const words = chosen.map((phrase) => fill(phrase.replace(/[?.]$/, ''), vars))
    const short = words.join(' ').length < LONG
    const openWith = (options: readonly string[], at = 0) => {
      const fitting = options.filter((opener) => !repeats(opener, words[0]!))
      if (fitting.length > 0) words.splice(at, 0, pick(this.rng, fitting))
    }
    if (heated && short && (mood || direct) && this.rng() < OUTBURST) openWith(voice.hot.openers)
    else if (!heated && mood && short && this.rng() < OPENING[mood]) openWith(openersFor(mood, voice), mood === 'muse' && called ? 1 : 0)
    const body = tidy(words.join(' '))
    if (last.endsWith('.')) return body
    // A rough particle loses its bite when it comes twice.
    const endings = (last.endsWith('?') ? voice.ask : voice.tell).filter((ending) => fits(body, ending) && !(/^(เว้ย|โว้ย|ว่ะ|ย่ะ)$/.test(ending) && body.includes(ending)) && !(direct && ending.includes('ทุกคน')))
    const ending = endings.length > 0 ? pick(this.rng, endings) : ''
    return tidy(`${body}${body.endsWith('ๆ') ? ' ' : ''}${ending}`)
  }
}

/** A discovery may also open like any other point, and an objection like any other answer. */
const openersFor = (mood: Mood, { openers }: Voice): readonly string[] =>
  mood === 'spot' ? [...openers.spot, ...openers.point] : mood === 'object' ? [...openers.object, ...openers.reply] : openers[mood]

/** "Wait, wait first" and the like. */
const repeats = (opener: string, start: string): boolean => ['ก่อน', 'เดี๋ยว', 'ใจเย็น', 'ฟัง'].some((word) => opener.includes(word) && start.includes(word))

const isQuestion = (phrase: string) => phrase.endsWith('?')

/** What a reason comes down to. "You accused me" is another matter in every mouth. */
const matterOf = (reason: Reason, by: PlayerId): string => (isPersonal(reason) ? `${by}:` : '') + JSON.stringify(reason)
const isPersonal = ({ kind }: Reason) => kind === 'accused_me' || kind === 'voted_me' || kind === 'betrayed_me' || kind === 'voted_out_friend' || kind === 'friend'
/** Asking what someone thinks accuses them of nothing. */
const isMild = (intent: SpeechIntent) => intent.type === 'question' && (intent.reason.kind === 'gut' || intent.reason.kind === 'friend')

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
  if (body.endsWith('แล้ว') && ending.startsWith('แล้ว')) return false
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
  private readonly manners: ReadonlyMap<number, Manner>

  constructor(context: SpeechContext, rng: Rng, heated: boolean, manners: ReadonlyMap<number, Manner>) {
    this.manners = manners
    this.heated = heated
    this.context = context
    this.voice = voiceOf(context.speaker)
    this.rng = rng
    this.today = context.heard.filter((h) => h.day === context.day)
  }

  name(id: PlayerId): string {
    const { speaker, names } = this.context
    return id === speaker ? this.voice.me : callsThem(speaker, id, names[id]!)
  }

  /** Remarks about how little time is left, or about losing the one who claimed to see. */
  clock(): Plan[] {
    const { living, wolves, died, heard } = this.context
    /** A wrong vote and one more night would hand the pack the game. */
    const lastChance = living - 2 <= wolves * 2
    const lost = died !== null && heard.some((h) => h.speaker === died && h.intent.type === 'claim_result')
    const held = heldRoles(heard)
    const replaced = this.today.some((h) => held.get(h.speaker)?.role === 'seer')
    const plan = (lines: readonly string[], extra: Vars): Plan => ({ parts: [lines], vars: this.vars(extra), mood: 'muse' })
    return [
      ...(lost ? [plan(replaced ? say.SEER_LOST : [...say.SEER_LOST, ...say.NO_SEER_LEFT], { lost: this.name(died) })] : []),
      ...(lastChance || living - 3 <= wolves * 2 ? [plan(lastChance ? say.LAST_CHANCE : say.LATE, { n: ` ${living} ` })] : []),
    ]
  }

  vars(extra: Vars = {}): Vars {
    return { me: this.voice.me, you: this.voice.you, ...extra }
  }

  /** Which of these two took up the role they share first. Null when they do not share one. */
  order(id: PlayerId, rival: PlayerId): say.Order | null {
    const held = heldRoles(this.context.heard)
    const [mine, theirs] = [held.get(id), held.get(rival)]
    return !mine || !theirs || mine.role !== theirs.role ? null : mine.since < theirs.since ? 'first' : 'later'
  }

  /** Words for this very case: who took a shared role first, or what exactly slipped out. */
  inParticular(reason: Reason, about: PlayerId, kind: 'noticed' | 'topic' | 'answer'): say.Phrases {
    if (reason.kind === 'slipped') return kind === 'answer' ? [] : say.SLIPS[reason.what][kind]
    const order = reason.kind === 'same_role' ? this.order(about, reason.with) : null
    return order === null ? [] : say.SAME_ROLE[order][kind]
  }

  /** The people and days a reason holds against `about`. */
  details(reason: Reason, about: PlayerId): Record<string, string> {
    const { day: today } = this.context
    const on = 'day' in reason ? dayWord(reason.day, today, this.rng) : ''
    const night = 'day' in reason ? nightWord(reason.day, today) : ''
    const topic = pick(this.rng, [...say.TOPIC[reason.kind], ...this.inParticular(reason, about, 'topic')])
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
      case 'voted_seer':
      case 'doubted_seer':
      case 'fake_seer':
      case 'cleared':
        return named(reason.seer)
      case 'same_role':
        return { ...named(reason.with), role: say.ROLE_NAME[reason.role] }
      case 'late_claim':
        return { ...named(reason.after), role: say.ROLE_NAME[reason.role] }
      case 'retracted':
        return { on, night, topic, role: say.ROLE_NAME[reason.role] }
      case 'hounded':
        return named(reason.against)
      case 'vouched':
        return named(reason.for)
      case 'cosy':
        return named(reason.with)
      case 'switched':
        return named(reason.from, reason.to)
      case 'asked_victim':
        return named(reason.victim)
      case 'shielded':
        return named(reason.for)
      case 'friend_doubts':
        return named(reason.by)
      case 'voted_out_friend':
        return named(reason.friend)
      case 'friend_was_wolf':
      case 'defended_wolf':
      case 'voted_with_wolf':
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

  snappedToday(id: PlayerId): boolean {
    return this.today.some((h) => h.speaker === id && h.intent.type === 'snap')
  }

  /** The one-of-a-kind role both of them stand by, if any. */
  sharedRole(a: PlayerId, b: PlayerId): string | null {
    const held = heldRoles(this.context.heard)
    const role = held.get(a)?.role
    return role && UNIQUE_ROLES.includes(role) && held.get(b)?.role === role ? say.ROLE_NAME[role] : null
  }

  /** Whether this player says they are the jester. */
  isJester(id: PlayerId): boolean {
    return heldRoles(this.context.heard).get(id)?.role === 'jester'
  }

  /** The latest thing `by` said against `on`. */
  attack(by: PlayerId, on: PlayerId): Heard | undefined {
    return this.context.heard.findLast(({ speaker, intent }) => speaker === by && strikes(intent, on))
  }

  /** Who already made this very point about `target` today. */
  whoSaid(reason: Reason, target: PlayerId): PlayerId[] {
    const { speaker } = this.context
    // "They accused me" means something else in another mouth.
    const personal = isPersonal(reason)
    const wanted = JSON.stringify(reason)
    return this.today.flatMap(({ speaker: by, intent }) => {
      if (personal && by !== speaker) return []
      if (intent.type === 'claim_result') return reason.kind === 'seer_said' && reason.by === by && intent.isWolf && intent.target === target ? [by] : []
      if (!('reason' in intent) || intent.target !== target || intent.reason.kind !== reason.kind || intent.type === 'defend') return []
      // An open question makes no point that anyone could share.
      if (intent.type === 'question' && reason.kind === 'gut') return []
      return JSON.stringify(intent.reason) === wanted ? [by] : []
    })
  }

  /** How an answer went. Without a record of it, one given to a single person is taken to be to the point. */
  private mannerOf(at: number): Manner | null {
    const { speaker, intent } = this.context.heard[at]!
    if (intent.type !== 'deny' || intent.accuser === null) return null
    const known = this.manners.get(at)
    if (known) return known
    const attack = this.context.heard.slice(0, at).findLast((h) => h.speaker === intent.accuser && strikes(h.intent, speaker))?.intent
    return attack && 'reason' in attack && !intent.also?.length ? { kind: 'direct', about: matterOf(attack.reason, intent.accuser) } : { kind: 'evasive' }
  }

  /** Whether `id` has given a real answer to this matter today. */
  hasExplained(id: PlayerId, matter: string): boolean {
    return this.context.heard.some((h, at) => {
      if (h.day !== this.context.day || h.speaker !== id) return false
      const manner = this.mannerOf(at)
      return manner?.kind === 'direct' && manner.about === matter
    })
  }

  /** What the speaker last got out of `id` today on a matter: an answer, an evasion, or a word on something else. */
  replyFrom(id: PlayerId, matter: string | null): 'direct' | 'evasive' | 'elsewhere' {
    const { speaker, day, heard } = this.context
    const at = heard.findLastIndex(({ day: when, speaker: by, intent }) => when === day && by === id && intent.type === 'deny' && (intent.accuser === speaker || (intent.also?.includes(speaker) ?? false)))
    const manner = at < 0 ? null : this.mannerOf(at)
    if (manner?.kind === 'direct') return matter === null || manner.about === matter ? 'direct' : 'elsewhere'
    // Nobody can dodge a point that was made only after they spoke.
    return manner === null || (matter !== null && this.raisedAt(id, matter) > at) ? 'elsewhere' : 'evasive'
  }

  /** Where the speaker first brought this matter up with `target` today. */
  private raisedAt(target: PlayerId, matter: string): number {
    const { speaker, day, heard } = this.context
    const at = heard.findIndex(({ day: when, speaker: by, intent }) => {
      if (when !== day || by !== speaker || !('target' in intent) || intent.target !== target) return false
      if (intent.type === 'claim_result') return matterOf({ kind: 'seer_said', by: speaker }, speaker) === matter
      return 'reason' in intent && matterOf(intent.reason, speaker) === matter
    })
    return at < 0 ? Infinity : at
  }

  /** What the last open question from `asker` to `asked` was after. */
  wanted(asker: PlayerId, asked: PlayerId): say.Asked {
    const manner = this.manners.get(this.context.heard.findLastIndex((h) => h.speaker === asker && isMild(h.intent) && strikes(h.intent, asked)))
    return manner?.kind === 'asked' ? manner.after : 'suspect'
  }

  /** Wordings for a matter that has come up before, by whether `target` has answered for it. */
  again({ any, open, answered }: say.SayAgain, target: PlayerId, reason: Reason): readonly string[] {
    return [...any, ...(this.hasExplained(target, matterOf(reason, this.context.speaker)) ? answered : open)]
  }

  /** Whether the speaker has gone after `target` today and not let go since. */
  standsAgainst(target: PlayerId): boolean {
    const last = this.today.findLast(({ speaker, intent }) => speaker === this.context.speaker && intent.type !== 'vote' && (('target' in intent && intent.target === target) || (intent.type === 'side' && (intent.with === target || intent.against === target))))?.intent
    if (last === undefined) return false
    return last.type === 'accuse' || last.type === 'press' || (last.type === 'claim_result' && last.isWolf) || (last.type === 'side' && last.against === target)
  }

  othersWho(type: SpeechIntent['type'], target: PlayerId): PlayerId | undefined {
    return this.today.findLast((h) => h.speaker !== this.context.speaker && h.intent.type === type && 'target' in h.intent && h.intent.target === target)?.speaker
  }
}

/** Wit shows in the way people talk, as it does in how they play. */
const isSharp = (wit: number) => wit >= 0.6
const isSlow = (wit: number) => wit < 0.35

const noticed = (reason: Reason, target: PlayerId, scene: Scene): say.Phrases =>
  reason.kind !== 'seer_said' ? [...say.NOTICED[reason.kind], ...scene.inParticular(reason, target, 'noticed')] : reason.by === scene.context.speaker ? say.I_CHECKED : say.SEER_SAID

function accusing({ target, reason, betrays }: Extract<SpeechIntent, { type: 'accuse' }>, scene: Scene): Plan[] {
  const { context, voice, rng } = scene
  const { speaker, personality, heard } = context
  const T = scene.name(target)
  const base = { ...scene.details(reason, target), T }
  const [byName, asThey, toFace] = [T, 'เขา', voice.you].map((t) => scene.vars({ ...base, t }))
  const facts = noticed(reason, target, scene)
  const gut = reason.kind === 'gut'
  const said = scene.whoSaid(reason, target)

  const attack = heard.findLastIndex((h) => h.day === context.day && h.speaker === target && strikes(h.intent, speaker) && !isMild(h.intent))
  // Someone who has just fallen apart accused nobody, so there is nothing to throw back.
  const broke = heard.findLast((h) => h.day === context.day && h.speaker === target)?.intent.type === 'snap'
  if (!broke && attack >= 0 && heard.length - attack <= RETORT_WINDOW) {
    return [{ parts: [say.RETORT, said.length > 0 && !gut && reason.kind !== 'seer_said' ? scene.again(say.RETORT_AGAIN, target, reason) : facts], vars: toFace!, mood: null, direct: true }]
  }

  // Turning on a friend calls for a word of its own, the first time.
  if (betrays && !scene.today.some((h) => h.speaker === speaker && attackedBy(h.intent) === target)) return [{ parts: [say.TURN_ON, facts], vars: toFace!, mood: null, direct: true }]

  const ally = said.findLast((id) => id !== speaker) ?? scene.othersWho('accuse', target)
  const agreeing = ally !== undefined && rng() < 0.55
  const allied = scene.vars({ ...base, t: T, ally: ally === undefined ? '' : scene.name(ally) })
  if (said.length > 0) {
    if (reason.kind === 'seer_said') {
      return [{ parts: [reason.by === speaker ? say.AGAIN_MINE : say.AGAIN_SEER], vars: byName!, mood: 'point' }]
    }
    if (agreeing) return [{ parts: [[...say.AGREE, ...say.AS_THEY_SAID], gut ? say.AGREE_GUT : scene.again(say.AGREE_AGAIN, target, reason)], vars: allied, mood: null }]
    return [{ parts: [gut ? say.AGAIN_GUT : scene.again(say.AGAIN, target, reason)], vars: byName!, mood: 'point' }]
  }
  // They went after the same person over something else.
  const statements = facts.filter((phrase) => !isQuestion(phrase))
  if (agreeing) return [{ parts: gut ? [say.AGREE, say.AGREE_GUT] : [say.AGREE_PLUS, statements.length > 0 ? statements : facts], vars: allied, mood: null }]

  const friend = scene.othersWho('defend', target)
  if (friend !== undefined) return [{ parts: [say.DEFENDED, facts], vars: scene.vars({ ...base, t: T, friend: scene.name(friend) }), mood: null }]

  const tone = gut ? say.VERDICT.gut : personality.boldness > 0.66 ? say.VERDICT.firm : personality.boldness < 0.33 ? say.VERDICT.soft : say.VERDICT.middle
  const plain: Plan = { parts: [facts], extra: scene.heated && !gut ? voice.hot.attack : [...tone, ...(gut ? [] : voice.own.verdict), ...(isSlow(personality.wit) ? say.JUST_SAYING : gut || !isSharp(personality.wit) ? [] : say.SURE_OF_IT)], vars: byName!, mood: gut ? 'muse' : 'spot' }
  return [
    plain,
    plain,
    { parts: [say.SUSPECT, facts], vars: asThey!, mood: null },
    gut || statements.length === 0 ? plain : { parts: [['{T}.'], statements, say.CHALLENGE], vars: toFace!, mood: null, direct: true },
  ]
}

function asking(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const vars = scene.vars({ ...scene.details(reason, target), T: scene.name(target), t: scene.voice.you })
  if (reason.kind === 'friend') return [{ parts: [say.ASK_FRIEND], vars, mood: null, direct: true }]
  if (reason.kind === 'gut') {
    const lines = scene.context.day === 0 ? say.ASK_CHAT : say.ASK_ANYTHING
    // Mostly it is the same thing everyone wants to know.
    return (['suspect', 'suspect', 'suspect', 'trust', 'odd', 'mind'] as const).map((after) => ({ parts: [lines[after]], vars, mood: null, direct: true, manner: { kind: 'asked', after } }))
  }
  if (scene.whoSaid(reason, target).length > 0) return [{ parts: [scene.again(say.ASK_AGAIN, target, reason)], vars, mood: null, direct: true }]
  // What already is a question needs no other after it.
  const facts = noticed(reason, target, scene)
  const [questions, statements] = [facts.filter(isQuestion), facts.filter((phrase) => !isQuestion(phrase))]
  const tail = reason.kind === 'quiet' ? say.ASK_QUIET : say.NOT_THEIR_DOING.includes(reason.kind) || reason.kind === 'slipped' ? say.ASK_ANSWER : say.ASK_WHY
  const plan = (parts: Plan['parts']): Plan => ({ parts: [['{T}'], ...parts], vars, mood: null, direct: true })
  return [...statements.map(() => plan([statements, tail])), ...questions.map(() => plan([questions]))]
}

function denying({ accuser, also = [], clearedBy, slip }: Extract<SpeechIntent, { type: 'deny' }>, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const { own, hot } = scene.voice
  if (accuser === null) return [{ parts: [say.UNPROMPTED], vars: scene.vars(), mood: 'muse' }]
  const said = scene.attack(accuser, speaker)?.intent
  // Being called a fake is about the role, not about whoever was inspected.
  const attack: SpeechIntent | undefined = said?.type === 'claim_result' && said.target !== speaker ? { type: 'contest', target: speaker, role: 'seer' } : said
  const matter = attack && 'reason' in attack ? matterOf(attack.reason, accuser) : attack?.type === 'claim_result' ? matterOf({ kind: 'seer_said', by: accuser }, accuser) : null
  /** Answering the same thing twice wears anyone out. */
  const explained = matter !== null && scene.hasExplained(speaker, matter)
  const answered = scene.today.some((h) => h.speaker === speaker && h.intent.type === 'deny' && (h.intent.accuser === accuser || h.intent.also?.includes(accuser)))
  // Someone who spoke just before knows they are being answered.
  const call =
    also.length > 1 ? say.CALL_ALL
    : also.length === 1 ? say.CALL_TWO
    : scene.spokeJustNow(accuser) && scene.rng() < 0.85 ? []
    : ['{who}']
  const details: Vars = attack && 'reason' in attack ? scene.details(attack.reason, speaker) : {}
  const answers = attack && 'reason' in attack ? [...say.ANSWER[attack.reason.kind], ...scene.inParticular(attack.reason, speaker, 'answer')] : []
  const order = attack?.type === 'contest' ? scene.order(speaker, accuser) : null
  const contested = order === null ? say.CONTESTED : [...say.CONTESTED, ...say.SAME_ROLE[order].contested]
  const asked = scene.attack(speaker, accuser)?.intent.type === 'question'
  const snappedAt = [...say.SNAPPED_AT, ...(attack?.type === 'snap' && attack.blurt === null ? say.SNAPPED_AT_ME : []), ...(asked ? say.ONLY_ASKED : [])]
  /** Whoever is spoken to by name cannot be talked about in the same breath. */
  const addressed = call.length > 0 && also.length < 2 ? [accuser, ...also].map((id) => scene.name(id)) : []
  const clashes = (phrase: string) => ['x', 'y'].some((key) => phrase.includes(`{${key}}`) && addressed.includes(details[key] ?? ''))
  // A crowd cannot be called "you".
  const fitting = (body: readonly string[]) => body.filter((phrase) => !(also.length > 0 && phrase.includes('{you}')) && !clashes(phrase))
  const reply = (body: readonly string[], extra: Vars = {}, mood: Mood = 'reply'): Plan =>
    ({
      parts: [call, fitting(body).length > 0 ? fitting(body) : also.length > 0 ? say.ANSWER_ALL : say.NOT_ME],
      vars: scene.vars({ who: scene.name(accuser), other: also.length > 0 ? scene.name(also[0]!) : '', ...details, ...extra }),
      mood,
      direct: true,
      called: call.length > 0,
      manner: { kind: 'evasive' },
    })
  /** An answer to the very thing that was said. */
  const toThePoint = (plan: Plan): Plan => (matter === null ? plan : { ...plan, manner: { kind: 'direct', about: matter } })
  /** Asks for a hearing instead of giving an answer, so it does not announce one either. */
  const waving = (hey: readonly string[]): Plan => ({ ...reply(say.ANSWER_ALL), parts: [hey, say.ANSWER_ALL] })
  const hey = also.length > 1 ? say.HEY_ALL : say.HEY_TWO
  const snap = (plan: Plan): Plan => (scene.heated ? { ...plan, extra: hot.cornered } : plan)
  const { wit } = scene.context.personality
  const general = snap(reply([...say.NOT_ME, ...own.notMe, ...(isSharp(wit) ? say.REASONED : [])], {}, 'object'))
  /** Some never find the words. */
  const lost = isSlow(wit) && !scene.heated ? [reply(say.FUMBLED)] : []
  const outburst = scene.heated ? [reply(hot.cornered)] : []

  if (slip) return [reply(say.SLIPS[slip].said)]
  if (attack?.type === 'snap' && also.length === 0) return [{ ...reply(snappedAt), ...(scene.heated && { mood: null, direct: false }) }]
  if (clearedBy !== undefined) return [snap(reply(say.WAS_CLEARED, { seer: scene.name(clearedBy) }, 'object'))].map(toThePoint)
  if (attack?.type === 'question' && attack.reason.kind === 'gut') {
    const after = scene.wanted(accuser, speaker)
    return [reply(after === 'suspect' && scene.context.day <= 1 ? [...say.NOT_SURE.suspect, ...say.NOT_SURE_FIRST_DAY] : say.NOT_SURE[after], {}, 'muse')]
  }
  if (also.length > 0) {
    const main = attack && 'reason' in attack ? answers : attack?.type === 'claim_result' ? say.FALSE_RESULT : attack?.type === 'contest' ? contested : attack?.type === 'dispute' ? say.DOUBTED : attack?.type === 'snap' ? snappedAt : say.NOT_ME
    const role: Vars = attack?.type === 'contest' || attack?.type === 'dispute' ? { role: say.ROLE_NAME[attack.role] } : {}
    const answer = reply(main, role)
    // Calming someone down asks for a hearing already.
    const point = toThePoint(snap(attack?.type === 'snap' ? { ...answer, parts: [hey, ...answer.parts.slice(1)] } : answer))
    const wave = also.length > 1 ? [snap(waving(hey)), snap(waving([]))] : [snap(waving(hey))]
    return fitting(main).length > 0 ? [...wave.map(() => point), point, ...wave] : wave
  }
  if (attack?.type === 'side') return [reply(say.SIDED, { x: scene.name(attack.with) })]
  if (attack?.type === 'threaten') return [snap(reply(say.THREATENED))]
  if (attack?.type === 'contest') return [snap(reply(contested, { role: say.ROLE_NAME[attack.role] }, 'object'))]
  if (attack?.type === 'dispute') return [reply(attack.role === 'villager' ? say.DOUBTED : [...say.DOUBTED, ...say.DOUBTED_SPECIAL], { role: say.ROLE_NAME[attack.role] }, 'object')]
  if (attack?.type === 'claim_result') return [toThePoint(reply(say.FALSE_RESULT, {}, 'object')), ...(answered ? [general] : [])]
  if (!attack || !('reason' in attack)) return [general]
  const direct = toThePoint(snap(reply(attack.reason.kind === 'seer_said' && attack.reason.by === accuser ? say.FALSE_RESULT : answers)))
  if (explained) return [reply([...say.ALREADY_SAID, ...own.alreadySaid]), reply(own.alreadySaid), direct, ...outburst]
  if (attack.type === 'vote') return [direct, direct, reply(say.VOTED), general, ...outburst, ...lost]
  return [direct, direct, ...lost]
}

function pressing(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const vars = scene.vars({ ...scene.details(reason, target), T: scene.name(target) })
  const call = scene.spokeJustNow(target) && scene.rng() < 0.6 ? [] : ['{T}']
  const extra = scene.heated ? scene.voice.hot.attack : []
  const plan = (parts: Plan['parts'], mood: Mood | null = null): Plan => ({ parts: [call, ...parts], extra, vars, mood, direct: true })
  const last = scene.attack(speaker, target)?.intent
  if (last && isMild(last) && reason.kind === 'gut') return [plan([say.PRESS_ASKED[scene.wanted(speaker, target)]], 'reply')]
  const matter = matterOf(reason, speaker)
  const reply = scene.replyFrom(target, matter)
  // Someone who explained it once and only grumbles now has still answered.
  if (reply === 'direct' || scene.hasExplained(target, matter)) {
    const back = reason.kind === 'seer_said' && reason.by === speaker ? say.PRESS_CHECKED : (say.PRESS_BACK[reason.kind] ?? say.PRESS_DOUBT)
    const pointed: Plan = { ...plan([back], 'reply'), extra: [...extra, ...(back === say.PRESS_DOUBT ? [] : say.PRESS_DOUBT.filter((phrase) => !isQuestion(phrase)))] }
    return [pointed, pointed, plan([say.PRESS_DOUBT])]
  }
  return [...(reply === 'evasive' ? [plan([say.PRESS_DODGED, say.PRESS_ON])] : []), plan([say.PRESS_ON], 'reply')]
}

/** Gives in: to an answer, to someone who will not give one, or to one who was only asked a question. */
function accepting(target: PlayerId, scene: Scene): Plan[] {
  const vars = scene.vars({ T: scene.name(target) })
  const plan = (options: readonly string[]): Plan => ({ parts: [options], vars, mood: null })
  const asked = scene.attack(scene.context.speaker, target)?.intent
  if (asked && isMild(asked)) return [plan(say.ACCEPT_REPLY)]
  const matter = asked && 'reason' in asked ? matterOf(asked.reason, scene.context.speaker) : null
  return scene.replyFrom(target, matter) === 'direct' ? [plan(say.ACCEPT), plan(scene.voice.own.accept)] : [plan(say.ACCEPT_ANYWAY)]
}

function defending(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const T = scene.name(target)
  if (reason.kind === 'cleared') {
    const { speaker } = scene.context
    const changed = scene.today.some((h) => h.speaker === speaker && attackedBy(h.intent) === target)
    return [{ parts: [changed ? say.CLEARED_NOW : say.NOTICED.cleared], vars: scene.vars({ ...scene.details(reason, target), t: T }), mood: null }]
  }
  if (reason.kind !== 'gut') return [{ parts: [noticed(reason, target, scene)], vars: scene.vars({ ...scene.details(reason, target), t: T }), mood: null }]
  if (scene.snappedToday(target)) return [{ parts: [say.CALM], vars: scene.vars({ T }), mood: null }]
  // Being asked something, or being cleared by an inspection, leaves nothing to object to.
  const accuser = scene.today.findLast(
    ({ speaker, intent }) =>
      speaker !== scene.context.speaker && (intent.type === 'accuse' || (intent.type === 'claim_result' && intent.isWolf)) && intent.target === target,
  )?.speaker
  if (accuser === undefined) return [{ parts: [say.DEFEND], vars: scene.vars({ T }), mood: null }]
  return [{ parts: [say.DEFEND_FROM], vars: scene.vars({ T, who: scene.name(accuser) }), mood: null, direct: true }]
}

function voting({ target, reason, from, betrays }: Extract<SpeechIntent, { type: 'vote' }>, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const base = { ...scene.details(reason, target), T: scene.name(target), t: 'เขา' }
  const vars = scene.vars({ ...base, from: from === null ? '' : scene.name(from) })
  const heads = from !== null ? (scene.isJester(from) ? say.VOTE_MOVE_JESTER : say.VOTE_MOVE) : betrays ? say.VOTE_FRIEND : scene.standsAgainst(target) ? [...say.VOTE_SAME, ...say.VOTE] : say.VOTE
  const said = scene.whoSaid(reason, target)
  const mood = scene.heated ? 'point' : null
  if (said.length === 0) return [{ parts: [heads, noticed(reason, target, scene)], vars, mood }]

  const ally = said.findLast((id) => id !== speaker)
  const brief =
    reason.kind === 'seer_said' ? (reason.by === speaker ? say.VOTE_CHECKED : say.VOTE_SEER)
    : reason.kind === 'gut' ? say.VOTE_AGAIN_GUT
    : reason.kind === 'crowd' ? say.VOTE_CROWD
    : [...scene.again(say.VOTE_AGAIN, target, reason), ...(new Set(said).size > 1 ? say.VOTE_TALKED_OUT : [])]
  const short: Plan = { parts: [heads, brief], vars, mood }
  if (ally === undefined || reason.kind === 'seer_said') return [short]
  return [short, short, { parts: [heads, say.VOTE_ALLY], vars: { ...vars, ally: scene.name(ally) }, mood: null }]
}

function reporting({ night, target, isWolf, rival }: Extract<SpeechIntent, { type: 'claim_result' }>, scene: Scene): Plan[] {
  const { speaker, day, heard } = scene.context
  const vars = scene.vars({
    T: scene.name(target),
    night: nightWord(night, day),
    result: isWolf ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า',
    x: rival === undefined ? '' : scene.name(rival),
  })
  const known = heard.some((h) => h.speaker === speaker && (h.intent.type === 'claim_result' || (h.intent.type === 'introduce' && h.intent.role === 'seer')))
  const intro = rival !== undefined ? say.CLAIM_RIVAL : known ? say.CLAIM_MORE : say.CLAIM_SEER
  return [{ parts: [intro, say.RESULT], vars, mood: null }]
}

function crediting(seer: PlayerId, wolf: PlayerId, scene: Scene): Plan[] {
  const { speaker, heard, died } = scene.context
  const vars = scene.vars({ T: scene.name(seer), x: scene.name(wolf) })
  const claimed = heldRoles(heard).get(seer)?.since ?? Infinity
  const against = (who: PlayerId) =>
    heard.some(({ speaker: by, intent }, i) => by === who && ((intent.type === 'dispute' && intent.target === seer && intent.role === 'seer') || (intent.type === 'side' && intent.against === seer && claimed < i) || (intent.type === 'vote' && intent.target === seer)))
  if (against(speaker)) return [{ parts: [say.ADMIT], vars, mood: null }]
  const rival = heldRoles(heard).get(wolf)?.role === 'seer'
  const lines = [...say.CREDIT, ...(rival ? say.CREDIT_RIVAL : []), ...(died === seer ? say.CREDIT_DEAD : [])]
  const opposed = heard.some((h) => h.speaker !== wolf && h.speaker !== speaker && against(h.speaker))
  return [{ parts: [lines], extra: opposed ? say.CREDIT_NEXT : [], vars, mood: null }]
}

function remarking({ note }: Extract<SpeechIntent, { type: 'remark' }>, scene: Scene): Plan[] {
  const { speaker, living, wolves } = scene.context
  if (note) return [{ parts: [say.WORKED_OUT[note]], vars: scene.vars({ n: ` ${living} `, w: ` ${wolves} ` }), mood: 'point' }]
  if (scene.today.slice(-4).some((h) => h.speaker !== speaker && h.intent.type === 'snap')) return [{ parts: [say.REMARK_SNAP], vars: scene.vars(), mood: null }]
  /** A vote has shown whose inspections were right, so nobody wonders who the real seer is. */
  const settled = scene.context.heard.some(({ intent }) => intent.type === 'claim_result' && intent.isWolf && scene.context.caught.includes(intent.target))
  const fight = scene.today.findLast((h) => h.intent.type === 'contest' && !(h.intent.role === 'seer' && settled))
  if (fight?.intent.type === 'contest' && fight.speaker !== speaker && fight.intent.target !== speaker) {
    const role = scene.sharedRole(fight.speaker, fight.intent.target)
    if (role) return [{ parts: [say.REMARK_ROLES], vars: scene.vars({ role }), mood: 'muse' }]
  }
  if (scene.context.day === 0) return [{ parts: [say.CHAT], vars: scene.vars(), mood: 'muse' }]
  if (scene.heated) return [{ parts: [scene.voice.hot.remark], vars: scene.vars(), mood: null }, ...scene.clock().map((plan) => ({ ...plan, once: true }))]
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

function plansFor(intent: SpeechIntent, context: SpeechContext, rng: Rng, heated: boolean, manners: ReadonlyMap<number, Manner>): Plan[] {
  const scene = new Scene(context, rng, heated, manners)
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
      return accusing(intent, scene)
    case 'question':
      return asking(intent.target, intent.reason, scene)
    case 'defend':
      return defending(intent.target, intent.reason, scene)
    case 'deny':
      return denying(intent, scene)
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
      return remarking(intent, scene)
    case 'accept':
      return accepting(intent.target, scene)
    case 'side': {
      const role = scene.sharedRole(intent.with, intent.against)
      return plain([role ? say.SIDE_ROLE : say.SIDE], { w: scene.name(intent.with), a: scene.name(intent.against), role: role ?? '' })
    }
    case 'snap': {
      const { blurt, target } = intent
      const slip = blurt === null ? say.SNAP_AT : blurt === 'wolf' ? say.SNAP_WOLF : say.SNAP_ROLE
      return plain([scene.voice.hot.snap, slip], { T: scene.name(target), role: blurt === null || blurt === 'wolf' ? '' : say.ROLE_NAME[blurt] })
    }
    case 'contest': {
      const mine = heldRoles(context.heard).get(speaker)
      const lines = mine?.role !== intent.role ? say.CONTEST : [...say.CONTEST_AGAIN, ...(scene.order(speaker, intent.target) === 'first' ? say.CONTEST_FIRST : say.CONTEST_LATER)]
      return plain([lines], { T: scene.name(intent.target), role: say.ROLE_NAME[intent.role] })
    }
    case 'dispute': {
      const rival = intent.role === 'seer' && heldRoles(context.heard).get(speaker)?.role === 'seer'
      const lines = rival ? say.DISPUTE_RIVAL : intent.role === 'cub' ? say.DISPUTE_CUB : intent.role === 'jester' ? [...say.DISPUTE_JESTER, ...say.DISPUTE] : say.DISPUTE
      return plain([lines], { T: scene.name(intent.target), role: say.ROLE_NAME[intent.role] })
    }
    case 'credit':
      return crediting(intent.target, intent.wolf, scene)
    case 'warn':
      return plain([say.WARN], { T: scene.name(intent.target) })
    case 'plead':
      return plain([say.PLEAD], { T: scene.name(intent.target) }).map((plan) => ({ ...plan, direct: true }))
    case 'refuse':
      return plain([say.REFUSE], { T: scene.name(intent.target) }).map((plan) => ({ ...plan, direct: true }))
    case 'mourn': {
      const guilty = intent.how === 'innocent' && context.heard.some((h) => h.speaker === speaker && h.day === day - 1 && h.intent.type === 'vote' && h.intent.target === intent.target)
      return plain([say.MOURN[guilty ? 'guilty' : intent.how]], { T: scene.name(intent.target) })
    }
    case 'claim_role':
      if (intent.role === 'villager') return plain([say.BACK_DOWN])
      return plain([intent.role === 'jester' ? say.CLAIM_JESTER : say.CLAIM_ROLE], { role: say.ROLE_NAME[intent.role] })
    case 'react': {
      const about = intent.to ?? context.died
      return plain([say.REACT[intent.what]], { T: about === null ? '' : scene.name(about) })
    }
    case 'threaten':
      return plain([say.THREATEN], { T: scene.name(intent.target) })
    case 'claim_guard':
      return plain([say.CLAIM_GUARD], { night: nightWord(intent.night, day), T: intent.target === speaker ? 'ตัวเอง' : scene.name(intent.target) })
  }
}
