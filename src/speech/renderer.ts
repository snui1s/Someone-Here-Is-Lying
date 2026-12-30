import { attackedBy, claimedIn, heldRoles, isMild, reliesOn, rolePoint, speaksFor, strikes, struckBy, UNIQUE_ROLES } from '../brain/facts.ts'
import { pusherOf } from '../brain/lures.ts'
import type { Personality } from '../brain/personality.ts'
import { clashesBetween, type Clash } from '../brain/rival.ts'
import type { TableMood } from '../brain/table.ts'
import { isNews, linkOf, peopleIn } from '../brain/thread.ts'
import { createRng, pick, type Rng } from '../engine/rng.ts'
import type { ClaimedRole, PlayerId, Reason, Slip, SpeechIntent } from '../engine/types.ts'
import { EVENINGS, type Evening } from './moods.ts'
import { byName, endsWell } from './particles.ts'
import * as say from './phrases.ts'
import { reactionsOf, type Shock } from './reactions.ts'
import { AUNT, callsThem, voiceOf, type Mood, type Voice } from './voices.ts'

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
  /** Everyone who has left the game, by night or by vote. */
  readonly gone: readonly PlayerId[]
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
  /** Dealt with these very matters. */
  | { readonly kind: 'direct'; readonly about: readonly string[] }
  /** Said something, though not about what was asked. */
  | { readonly kind: 'evasive' }
  | { readonly kind: 'asked'; readonly after: say.Asked }
  /** Asked for someone to begin. */
  | { readonly kind: 'inviting' }

/** What the table got to hear of a line, which may be a good deal less than what it meant. */
interface Sound {
  readonly text: string
  /** Everyone it called by name. */
  readonly names: ReadonlySet<PlayerId>
  /** Whether it said why. */
  readonly reasoned: boolean
}

/** What the lines so far did, by their position in the talk. */
interface Minutes {
  readonly manners: ReadonlyMap<number, Manner>
  readonly sounds: ReadonlyMap<number, Sound>
  /** Which of them led over from something else in so many words. */
  readonly bridged: ReadonlySet<number>
  /** Which of them brought up yesterday out of the blue. */
  readonly recalled: ReadonlySet<number>
  /** Who has gone after whom in spite of an inspection, and has said so. */
  readonly waved: ReadonlySet<string>
}

/** Words that lead from the last line to one about something else. */
interface Bridge {
  readonly options: readonly string[]
  /** More of them for lines that talk about someone rather than to them. */
  readonly behind?: readonly string[]
  readonly vars?: Vars
  /** They already turn to whoever the line speaks to. */
  readonly calls?: boolean
  /** They bring up yesterday, and lead over from nothing. */
  readonly recalls?: boolean
  /** They say more than what the line is about, so a name at the start of it does not make up for them. */
  readonly needed?: boolean
}

/** One way to build a sentence: a phrase from each part, in order. */
interface Plan {
  readonly parts: readonly (readonly string[])[]
  /** Sometimes said first. */
  readonly lead?: { readonly options: readonly string[]; readonly vars: Vars }
  /** Sometimes added at the end, when the sentence is still short. Left out, that is a word on the mood. */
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
  /** Ways to lead into it, the most fitting first. */
  readonly bridges?: readonly Bridge[]
  /** Does not say whom it is about, so a bridge has to. */
  readonly unnamed?: boolean
  /** Is a comment on the last line in itself, so nothing has to lead into it. */
  readonly tied?: boolean
  /** Says in so many words whom it goes along with or against. */
  readonly sided?: boolean
  /** Whom it goes along with by name. */
  readonly ally?: PlayerId
  /** No moment to be flippant. */
  readonly grave?: boolean
  /** Goes after this player in spite of an inspection, and says so. */
  readonly waves?: PlayerId
  /** Keeps its reason to itself, or leaves it to others. */
  readonly vague?: boolean
  /** Brings up an earlier day by itself. */
  readonly recalls?: boolean
  readonly manner?: Manner
}

/** A sentence with a bridge in front of it. */
interface Crossing {
  readonly bridge: string
  readonly recalls: boolean
  /** The bridge as it sounds here, then what is left to say after it. */
  readonly parts: readonly string[]
  readonly vars: Vars
}

/** How often a sentence starts with an interjection. */
const OPENING: Readonly<Record<Mood, number>> = { point: 0.3, spot: 0.3, muse: 0.35, reply: 0.4, object: 0.4, agree: 0.4, against: 0.4 }
/** How often someone who changes the subject says so, calmly and in anger. */
const BRIDGING = { calm: 0.95, heated: 0.6 }
/** How often a line that begins with the name of its subject needs no other word before it, and how early that is. */
const PLAIN = 0.85
const FIRST_WORDS = 18
/** Nothing leads into a sentence that would grow longer than this. It leaves room for a particle. */
const TOO_LONG = 68
/** How often an answer that gives none starts by naming the matter, calmly and in anger. */
const TAKING_UP = { calm: 0.65, heated: 0.4 }
/** An open question this many lines back is still in everyone's ears. */
const ECHO = 3
const EXTRA_CHANCE = 0.2
/** How often a question comes without first saying what it is about. */
const TO_THE_POINT = 0.45
/** Below this stress nobody loses their temper. Above it, ever more of their lines come out heated. */
const SIMMER = 0.3
/** How often a heated line starts with an outburst. */
const OUTBURST = 0.4
/** How often someone mentions how little time is left. */
const CLOCK = 0.15
/** People stop adding to a sentence that is already this long. */
const LONG = 45
/** What was said this few lines ago needs no repeating. */
const IN_THE_AIR = 3
/** How often someone who goes after a second person mentions the first. */
const OWNING_UP = 0.6
/** How often someone who sticks to a choice says so with their vote. */
const AS_BEFORE = 0.25
/** An attack this many lines back still gets a retort rather than a fresh accusation. */
const RETORT_WINDOW = 8
/** Anything longer than this is worth a few more tries at saying it in fewer words, all the more right after a long line. */
const BREATH = 70
const AFTER_LONG = 36
const LONG_LINE = 55
const SHORTER = 5
/** A word thrown in is never more than this. */
const GASP = 25
/** How often someone falls back on the opener or the ending they have taken to this evening. */
const HABIT = 0.55
/** How often an opener is one that the whole table has taken to. */
const CATCHING = 0.45
/** How much of what anyone is free to say comes from the evening. */
const SHARE = 1 / 3
/** How often someone brings up yesterday when there is reason to, and how many lines later the next one may. */
const RECALLING = 0.6
/** The same for whoever has an old score to settle. */
const RESENTING = 0.85
const PAUSE = 4
/** A bank this small is used whole. Of a larger one about half belongs to an evening, and no more than so many phrases. */
const SMALL_BANK = 3
const FAVOURITES = 6
/** Hearing so few words again bothers nobody. */
const BRIEF = 16
/** Words said this few lines ago are still in everyone's ears, so they had better be others. */
const FRESH = 12
/** A turn of phrase this few lines old would sound copied. */
const ECHOING = 8
/** Nor does a line start the way another did this few lines ago. */
const STALE = 5
/** What it costs to speak in someone else's words. */
const FOREIGN = 4
/** How often someone reaches for words of their own first. The rest of the time those are as good as any, or they would say the same thing every game. */
const OWN_WORDS = 0.7
/** What it costs to say what is nobody's in particular, and more so when it comes easier to others. */
const COMMON = 1
const UNLIKELY = 1
/** The same for a sentence somebody else has said tonight. */
const TAKEN = 2
/** Of all that belongs to nobody, everyone leans towards one phrase in so many. */
const LEANING = 3
const ATTEMPTS = 500
/** After this many repeats, any line may start with an interjection to tell it apart. */
const STUCK = 60

export class TemplateRenderer implements SpeechRenderer {
  private readonly lines = new Set<string>()
  /** How often each phrase was used in this game. The least used go first. */
  readonly uses = new Map<string, number>()
  /** Who has said it. */
  private readonly sayers = new Map<string, Set<PlayerId>>()
  /** Which line last used it. */
  private readonly lately = new Map<string, number>()
  /** How well a phrase suits this evening. Drawn once a game, so no two evenings reach for the same words. */
  private readonly taste: (phrase: string) => number
  private readonly minutes = { manners: new Map<number, Manner>(), sounds: new Map<number, Sound>(), bridged: new Set<number>(), recalled: new Set<number>(), waved: new Set<string>() }
  private readonly rng: Rng
  private readonly evening: Evening
  /** How long the last line was. */
  private length = 0
  private speaker: PlayerId = 0
  private isInOwnWords = true
  /** What the line being tried starts with, if it has an opener, and the particle it ends with. */
  private opener: string | null = null
  private ending = ''
  /** The particle each speaker's last line ended with. */
  private readonly closings = new Map<PlayerId, string>()

  constructor(rng: Rng, mood: TableMood = 'earnest') {
    this.rng = rng
    this.evening = EVENINGS[mood]
    this.taste = tasteOf(String(rng()))
  }

  render(intent: SpeechIntent, context: SpeechContext): string {
    this.speaker = context.speaker
    this.isInOwnWords = this.rng() < OWN_WORDS
    const heated = this.rng() < (context.stress - SIMMER) * 1.5
    // An aside is only worth hearing once a game.
    const unheard = (phrases: readonly string[] = []) => phrases.filter((phrase) => !this.uses.has(phrase))
    const plans = this.fresh(plansFor(intent, context, this.rng, heated, this.minutes, this.evening)).filter((plan) => !plan.once || plan.parts.every((options) => unheard(options).length > 0))
    const calm = voiceOf(context.speaker)
    const voice = heated ? { ...calm, tell: calm.hot.tell, ask: calm.hot.ask } : calm
    const at = context.heard.length
    const thrownIn = intent.type === 'react'
    // A name given in answer to somebody is about a third person.
    const you = intent.type === 'accuse' && intent.answers !== undefined ? null : addresseeOf(intent)
    /** How long a line may be, less and less strictly the longer it takes to find one. */
    const room = (attempt: number) => {
      // Long names and few words left leave nothing that short.
      if (thrownIn) return attempt < STUCK ? GASP : Infinity
      if (intent.type === 'accuse' && intent.links) return Infinity
      const patience = Math.floor(attempt / SHORTER) + (this.length > LONG_LINE ? 0 : 2)
      return [AFTER_LONG, LONG_LINE, BREATH, BREATH][patience] ?? Infinity
    }
    const rejected = new Map<string, number>()
    const reject = (phrases: readonly string[]) => phrases.forEach((phrase) => rejected.set(phrase, (rejected.get(phrase) ?? 0) + 1))
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const plan = pick(this.rng, plans)
      const chosen = plan.parts.filter((options) => options.length > 0).map((options) => this.leastUsed(plan.once ? unheard(options) : options, rejected))
      const isPlain = !plan.unnamed && !plan.bridges?.some(({ recalls, needed }) => recalls || needed) && namesIn(fill(chosen.join(' '), plan.vars).slice(0, FIRST_WORDS), context).size > 0 && this.rng() < PLAIN
      const crossing = isPlain ? null : this.cross(plan, chosen, rejected)
      if (plan.unnamed && !crossing) continue
      // There is often a shorter way to put it, one that leaves room for the bridge.
      if (plan.bridges && !crossing && !isPlain && attempt < SHORTER) {
        reject(chosen)
        continue
      }
      if (crossing) chosen.unshift(crossing.bridge)
      else {
        const [extra, lead] = [unheard(plan.extra).filter((tail) => !echoes(tail, chosen.join(' '))), unheard(plan.lead?.options)]
        const isShort = fill(chosen.join(' '), plan.vars).length < LONG
        // Nothing follows a question but its answer.
        if (extra.length > 0 && !/[?.]$/.test(chosen.at(-1)!) && this.rng() < EXTRA_CHANCE && isShort) chosen.push(this.leastUsed(extra, rejected))
        if (lead.length > 0 && isShort) chosen.unshift(this.leastUsed(lead, rejected))
      }
      const spoken =
        crossing ? this.compose({ ...plan, vars: crossing.vars }, crossing.parts, voice, null)
        : this.compose({ ...plan, vars: { ...plan.vars, ...plan.lead?.vars }, mood: plan.mood ?? (attempt > STUCK && !thrownIn ? 'reply' : null) }, chosen, voice, heated ? 'heated' : 'calm')
      const named = voice.byName && you !== null && intent.type !== 'claim_result' ? byName(spoken, callsThem(context.speaker, you, context.names[you]!), !crossing) : spoken
      const line = named ?? spoken
      if (!this.lines.has(line) && line.length <= room(attempt) && (named !== null || attempt > STUCK)) {
        this.lines.add(line)
        this.length = line.length
        if (plan.manner) this.minutes.manners.set(at, plan.manner)
        if (plan.waves !== undefined) this.minutes.waved.add(`${context.speaker}:${plan.waves}`).add(`${context.day}:${plan.waves}`)
        if (!thrownIn) this.minutes.sounds.set(at, { text: line, names: namesIn(line, context), reasoned: !plan.vague })
        if (crossing && !crossing.recalls) this.minutes.bridged.add(at)
        if (crossing?.recalls || plan.recalls) this.minutes.recalled.add(at)
        for (const phrase of chosen) {
          this.uses.set(phrase, (this.uses.get(phrase) ?? 0) + 1)
          this.sayers.set(phrase, new Set([...(this.sayers.get(phrase) ?? []), context.speaker]))
          this.lately.set(phrase, this.lines.size)
        }
        if (this.opener !== null) this.lately.set(`opener:${this.opener}`, this.lines.size)
        this.closings.set(context.speaker, this.ending)
        return line
      }
      reject(chosen)
    }
    throw new Error(`ran out of lines for ${intent.type}`)
  }

  /** The same plans without the jokes that are somebody else's, or that the table has heard. */
  private fresh(plans: readonly Plan[]): readonly Plan[] {
    const tellable = (options: readonly string[]) => options.filter((phrase) => !say.isJoke(phrase) || (say.suits(phrase, this.speaker) && !this.uses.has(phrase)))
    const left = plans.flatMap((plan) => {
      const parts = plan.parts.map(tellable)
      return parts.some((part, i) => part.length === 0 && plan.parts[i]!.length > 0) ? [] : [{ ...plan, parts, ...(plan.extra && { extra: tellable(plan.extra) }) }]
    })
    return left.length > 0 ? left : plans
  }

  private leastUsed(options: readonly string[], rejected: ReadonlyMap<string, number>): string {
    const tonight = this.repertoire(options.filter((phrase) => say.suits(phrase, this.speaker)))
    const isFresh = (phrase: string) => this.lines.size - (this.lately.get(phrase) ?? -Infinity) < FRESH
    const natural = leaningOf(this.speaker, options)
    const isTaken = (phrase: string) => phrase.length >= BRIEF && [...(this.sayers.get(phrase) ?? [])].some((id) => id !== this.speaker)
    /** What it takes to say this rather than something of one's own. */
    const distance = (phrase: string) => {
      // What is true of this very case only says more than anything that would fit any other.
      if (say.STARTED_IT.includes(phrase)) return 0
      if (say.isTheirs(phrase, this.speaker)) return this.isInOwnWords ? 0 : COMMON
      const usual = tonight.has(phrase) ? 0 : phrase.length < BRIEF ? 2 : 1
      return isInVoice(this.speaker, phrase) ? usual : COMMON + usual + (natural.has(phrase) || say.isAmongTheirs(phrase, this.speaker) ? 0 : UNLIKELY)
    }
    const cost = (phrase: string) => (this.uses.get(phrase) ?? 0) + (rejected.get(phrase) ?? 0) + distance(phrase) + (isTaken(phrase) ? TAKEN : 0) + (isFresh(phrase) ? 2 : 0) + (say.suits(phrase, this.speaker) ? 0 : FOREIGN)
    const least = Math.min(...options.map(cost))
    return pick(this.rng, options.filter((phrase) => cost(phrase) === least))
  }

  /** One that fits, and more often than not the one somebody has taken to this evening. */
  private habit(all: readonly string[], fitting: readonly string[]): string {
    const favourite = all.reduce((best, one) => (this.taste(`${all.join()}:${one}`) < this.taste(`${all.join()}:${best}`) ? one : best))
    return fitting.includes(favourite) && this.rng() < HABIT ? favourite : pick(this.rng, fitting)
  }

  /** What people keep reaching for tonight out of all they could say. The rest waits until that has worn thin. */
  private repertoire(options: readonly string[]): ReadonlySet<string> {
    if (options.length <= SMALL_BANK) return new Set(options)
    const size = Math.min(FAVOURITES, Math.max(SMALL_BANK, Math.ceil(options.length / 2)))
    return new Set([...options].sort((a, b) => this.taste(a) - this.taste(b)).slice(0, size))
  }

  /** The first kind of bridge that has something to go with this sentence. */
  private cross(plan: Plan, chosen: readonly string[], rejected: ReadonlyMap<string, number>): Crossing | null {
    for (const bridge of plan.bridges ?? []) {
      const fitting = crossingsOver(bridge, plan, chosen)
      if (fitting.length === 0) continue
      const best = this.leastUsed(fitting.map((crossing) => crossing.bridge), rejected)
      return fitting.find((crossing) => crossing.bridge === best)!
    }
    return null
  }

  /** `opening` is the temper in which something may be said first. Null when the sentence has its start already. */
  private compose({ vars, mood, direct = false, called = false, grave = false }: Plan, chosen: readonly string[], voice: Voice, opening: 'calm' | 'heated' | null): string {
    const last = chosen.at(-1)!
    // The mark tells which ending it takes. Three dots are part of the sentence.
    const plain = chosen.map((phrase) => phrase.replace(/\?$|(?<!\.)\.$/, ''))
    // "I vote for you, you did it" stumbles where "well, you did it" does not.
    const words = plain.map((phrase, i) => fill(i > 0 && vars.t === voice.you && plain[i - 1]!.endsWith('{you}') ? phrase.replace(/^\{t\}(?!ก็)/, 'ก็{t}') : phrase, vars))
    const { length } = words.join(' ')
    // A nod to the last line goes with a long sentence too, as long as the two fit in one breath.
    const nods = mood === 'agree' || mood === 'against'
    const short = length < LONG || nods
    const openWith = (options: readonly string[], at = 0) => {
      const recent = (opener: string) => this.lines.size - (this.lately.get(`opener:${opener}`) ?? -Infinity) < STALE
      const fitting = options.filter((opener) => !recent(opener) && !repeats(opener, words[0]!, words.join(' ')) && !(opener.includes(voice.me) && words[0]!.includes(voice.me)) && !(nods && opener.length + length > TOO_LONG))
      if (fitting.length === 0) return
      this.opener = this.habit(options, fitting)
      words.splice(at, 0, this.opener)
    }
    this.opener = null
    this.ending = ''
    /** A nod right before a name would seem to be for whoever is named. */
    const callsFirst = nods && /^\{[Tt]\}( |\.?$)/.test(chosen[0]!)
    if (callsFirst) this.opener = null
    else if (opening === 'heated' && short && (mood || direct) && this.rng() < OUTBURST) openWith(voice.hot.openers)
    else if (opening === 'calm' && mood && short && this.rng() < OPENING[mood]) openWith(this.rng() < CATCHING ? caughtUp(mood, this.evening) ?? openersFor(mood, voice) : openersFor(mood, voice), mood === 'muse' && called ? 1 : 0)
    const body = tidy(words.join(' '))
    if (last.endsWith('.')) return body
    // A rough particle loses its bite when it comes twice.
    const manner = last.endsWith('?') ? voice.ask : voice.tell
    const endings = manner.filter((ending) => endsWell({ body, me: voice.me, direct, grave, last: this.closings.get(this.speaker) }, ending))
    const ending = endings.length > 0 ? this.habit(manner, endings) : ''
    this.ending = ending
    // "สิคะ" is what people say, whatever they mean by it, and so with these others.
    if (/(สิ|ไง|นี่|นะ|ล่ะ|เหรอ)$/.test(body) && ending === 'ค่ะ') return `${body}คะ`
    return tidy(`${body}${/[ๆ"\d]$/.test(body) && ending !== '!' ? ' ' : ''}${ending}`)
  }
}

const voiced = new Map<PlayerId, ReadonlySet<string>>()
/** Whether this comes from the lines written for this character's voice. */
function isInVoice(speaker: PlayerId, phrase: string): boolean {
  const { own, hot } = voiceOf(speaker)
  const lines = voiced.get(speaker) ?? new Set([...Object.values(own), ...Object.values(hot)].flat())
  voiced.set(speaker, lines)
  return lines.has(phrase)
}

const leanings = new Map<string, number>()
/** What comes easiest to this one out of what anybody may say. It is the same in every game, for it is part of who they are. */
function leaningOf(speaker: PlayerId, options: readonly string[]): ReadonlySet<string> {
  const pull = (phrase: string) => {
    const key = `${speaker}:${phrase}`
    const known = leanings.get(key) ?? createRng('leaning', key)()
    leanings.set(key, known)
    return known
  }
  const common = options.filter((phrase) => say.suits(phrase, speaker) && !say.isAmongTheirs(phrase, speaker) && !isInVoice(speaker, phrase))
  return new Set([...common].sort((a, b) => pull(a) - pull(b)).slice(0, Math.max(2, Math.ceil(common.length / LEANING))))
}

/** A number for every phrase, the same all evening. */
function tasteOf(evening: string): (phrase: string) => number {
  const known = new Map<string, number>()
  return (phrase) => {
    const taste = known.get(phrase) ?? createRng(evening, phrase)()
    known.set(phrase, taste)
    return taste
  }
}

/** A discovery may also open like any other point, and an objection like any other answer. */
const openersFor = (mood: Mood, { openers }: Voice): readonly string[] =>
  mood === 'spot' ? [...openers.spot, ...openers.point] : mood === 'object' ? [...openers.object, ...openers.reply] : openers[mood]

/** What the whole table says before such a line this evening, if anything. */
const caughtUp = (mood: Mood, { openers }: Evening): readonly string[] | null =>
  mood === 'point' || mood === 'spot' ? openers.point : mood === 'muse' ? openers.muse : mood === 'reply' || mood === 'object' ? openers.reply : null

/** One word to start with is enough. */
const INTERJECTION = /^(เอ้า|เอ๊ะ|นี่ |เดี๋ยว|อ้าว|โห|โถ่|แหม|แหน่ะ|เฮ้ย|โอเค|หา |อ๋อ|หืม|เอ่อ|โอ๊ย|เออ )/
/** "Wait, wait first" and the like. */
const repeats = (opener: string, start: string, line: string): boolean =>
  start.startsWith(opener) || INTERJECTION.test(start) || (opener.startsWith('ก็') && start.startsWith('ก็')) || (/นะ(ครับ|คะ|ๆ)?$/.test(opener) && line.endsWith('นะ')) || ['ก่อน', 'เดี๋ยว', 'ใจเย็น', 'ฟัง'].some((word) => opener.includes(word) && start.includes(word)) ||
  // "I'll answer: I have answered", and "enough" twice over.
  (opener.includes('ตอบ') && line.includes('ตอบ')) || (opener.includes('พอ') && /พอ(เถอะ|เหอะ|ที|ๆ|เลย|ก่อน|แล้ว)/.test(line))

/** Whether what is added at the end says a word of the line again. */
const echoes = (tail: string, line: string): boolean => (/นะ\.?$/.test(tail) && /นะ( |\.?$)/.test(line)) || tail.replace(/[?.]$/, '').split(' ').some((word) => line.includes(word.replace(/ไหม$/, '')))

/** Words that would give a bridge away as an extra piece if the rest of the line said them again. */
const TELLING = ['ก่อน', 'เดี๋ยว', 'ใจเย็น', 'ฟัง', 'เรื่อง', 'เมื่อกี้', 'เมื่อวาน', 'เมื่อคืน', 'กลับ', 'เดิม', 'ตอบ', 'บอก', 'ว่าแต่', 'หน่อย', 'เพื่อน', 'ถาม', 'พูด', 'จี้', 'ขู่', 'ช่วย', 'พัก', 'ลืม', 'จำ', 'จบ', 'ส่วน', 'คาใจ', 'ดูแล้ว']

/** Every way this bridge can lead into a sentence: whoever it names is not called or named again. */
function crossingsOver({ options, behind = [], vars: own, calls = false, recalls = false }: Bridge, plan: Plan, chosen: readonly string[]): Crossing[] {
  return [...options, ...(plan.direct ? [] : behind)].flatMap((bridge) => {
    const names = bridge.includes('{T}')
    if (plan.unnamed && !names) return []
    // Nobody speaks of someone and to them in one breath.
    if (plan.direct && recalls && names) return []
    const rest = !names && !calls ? chosen : plan.called ? chosen.slice(1) : chosen.map((phrase, i) => (i === 0 ? phrase.replace(/^\{T\} /, '') : phrase))
    const mine: Vars = { ...plan.vars, ...own }
    let vars = names && mine.t === mine.T ? { ...plan.vars, t: 'เขา' } : plan.vars
    const start = fill(bridge, mine)
    // Whoever the charge was about has been named with it.
    const told = ['x', 'y'].filter((key) => vars[key] && start.includes(vars[key]))
    if (told.length > 1 || (told.length > 0 && rest.some((phrase) => phrase.includes('{x}') && phrase.includes('{y}')))) return []
    // With an ally named as well, nobody could tell who "they" are.
    if (names && plan.ally !== undefined) return []
    for (const key of told) vars = { ...vars, [key]: 'เขา' }
    const body = fill(rest.join(' '), vars)
    const named = [...bridge.matchAll(/\{(T|S|E|who|other)\}/g)].map(([, key]) => mine[key!]!)
    const clashes = named.some((name) => body.includes(name)) || (start.endsWith('นะ') && /นะ\.?$/.test(rest.at(-1)!)) || body.slice(0, 4) === start.slice(0, 4) || TELLING.some((word) => start.includes(word) && body.includes(word)) || (/^ขอ(รวบ)?ตอบ/.test(start) && (isQuestion(rest.at(-1)!) || plan.manner?.kind === 'evasive'))
    return clashes || start.length + body.length > TOO_LONG ? [] : [{ bridge, recalls, parts: [start, ...rest], vars }]
  })
}

const isQuestion = (phrase: string) => phrase.endsWith('?')

/** Everyone a line calls by name, apart from whoever says it. */
const namesIn = (line: string, { names, speaker }: SpeechContext): Set<PlayerId> => new Set(names.flatMap((name, id) => (id !== speaker && line.includes(name) ? [id] : [])))

/** Reasons of one kind make the same point in other words. */
const FAMILIES: readonly (readonly Reason['kind'][])[] = [
  ['changed_story', 'retracted', 'late_claim', 'same_role', 'fake_seer', 'false_claim', 'claimed_cub', 'hid_role'],
  ['mismatch', 'moved_vote', 'switched'],
  ['vouched', 'shielded', 'cosy', 'defended_wolf', 'friend_was_wolf'],
  ['snapped', 'blurted_wolf', 'slipped', 'nervous', 'took_bait'],
]
const isSameFamily = (a: Reason, b: Reason): boolean => a.kind === b.kind || FAMILIES.some((kinds) => kinds.includes(a.kind) && kinds.includes(b.kind))

/** Fell for something, though only after somebody had turned it on them. */
const isPushed = (reason: Reason): reason is Extract<Reason, { kind: 'took_bait' }> & { readonly pushedBy: PlayerId } => reason.kind === 'took_bait' && reason.pushedBy !== undefined

/** What a reason comes down to. "You accused me" is another matter in every mouth. */
const matterOf = (reason: Reason, by: PlayerId): string => (isPersonal(reason) ? `${by}:` : '') + JSON.stringify(reason)
const isPersonal = ({ kind }: Reason) => kind === 'accused_me' || kind === 'voted_me' || kind === 'betrayed_me' || kind === 'voted_out_friend' || kind === 'friend'
/** Asking what someone thinks is a matter of its own. */
const OPEN = 'what they think'
/** Whether a line replies to something `asker` said. */
const answers = (intent: SpeechIntent, asker: PlayerId): boolean =>
  (intent.type === 'deny' && (intent.accuser === asker || (intent.also?.includes(asker) ?? false))) || (intent.type === 'accuse' && intent.answers === asker)
/** Whether a line is about who really holds a role. */
const isAboutRole = (intent: SpeechIntent) => intent.type === 'dispute' || intent.type === 'contest' || ('reason' in intent && (intent.reason.kind === 'same_role' || intent.reason.kind === 'late_claim' || intent.reason.kind === 'fake_seer'))

/** Phrases may hold other phrases, such as a topic that names someone. */
function fill(phrase: string, vars: Vars): string {
  const filled = phrase.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = vars[key]
    if (value === undefined) throw new Error(`no value for {${key}} in "${phrase}"`)
    return value
  })
  return filled.includes('{') ? fill(filled, vars) : filled
}

const tidy = (text: string) => text.replace(/ๆ(?=[ก-ๅ็-๙])/g, 'ๆ ').replace(/ +/g, ' ').replace(/(?<= )แต่ (?=[ก-๙])/g, 'แต่').trim()

/** Dates are left out for the same day about half the time, as people do. */
const dayWord = (day: number, today: number, rng: Rng) =>
  day === 0 ? 'ตอนเริ่มเกม' : day === today ? (rng() < 0.4 ? 'เมื่อกี้' : '') : day === today - 1 ? 'เมื่อวาน' : day === 1 ? 'วันแรก' : day === today - 2 ? 'เมื่อวานซืน' : 'วันก่อนโน้น'
const nightWord = (night: number, today: number) => (night === today ? 'เมื่อคืน' : night === 1 ? 'คืนแรก' : `คืนที่ ${night} `)

/** Whoever a line would call "you". */
const addresseeOf = (intent: SpeechIntent): PlayerId | null => (intent.type === 'deny' ? intent.accuser : 'target' in intent ? intent.target : null)

/** Everyone takes their turn at these, whatever was said before. */
const STANDS_ALONE: readonly SpeechIntent['type'][] = ['introduce', 'vote']

/** Nobody finds a fitting way to begin these. */
const BURSTS_OUT: readonly SpeechIntent['type'][] = ['snap', 'react']

/** Everything about one line that the wording depends on. */
class Scene {
  readonly context: SpeechContext
  readonly voice: Voice
  readonly rng: Rng
  readonly today: readonly Heard[]
  /** The line just before. Null when that leaves nothing to follow up: a new day, an introduction or a declared vote. */
  readonly before: Heard | null
  /** This line is on something else than the last one, and says so. */
  readonly bridging: boolean
  /** The speaker is in the mood to bring up yesterday, and has not done so today. */
  readonly recalling: boolean
  /** Stress has got the better of the speaker for this line. */
  readonly heated: boolean
  readonly evening: Evening
  private readonly manners: ReadonlyMap<number, Manner>
  private readonly sounds: ReadonlyMap<number, Sound>
  private readonly waved: ReadonlySet<string>
  private readonly recalled: ReadonlySet<number>
  /** Neither the speaker today nor anyone just now has brought up the past. */
  private readonly isPastQuiet: boolean
  /** Whether an old score comes to the speaker's lips. Settled once a line, and only when there is one. */
  private isResenting: boolean | null = null

  constructor(intent: SpeechIntent, context: SpeechContext, rng: Rng, heated: boolean, { manners, sounds, bridged, recalled, waved }: Minutes, evening: Evening) {
    this.manners = manners
    this.sounds = sounds
    this.waved = waved
    this.recalled = recalled
    this.evening = evening
    this.heated = heated
    this.context = context
    const voice = voiceOf(context.speaker)
    this.voice = addresseeOf(intent) === AUNT.id ? { ...voice, you: AUNT.name } : voice
    this.rng = rng
    this.today = context.heard.filter((h) => h.day === context.day)
    const last = this.today.at(-1)
    this.before = last && !STANDS_ALONE.includes(last.intent.type) ? last : null
    // An answer to something said a while ago does not follow from what the same person has said since.
    const isStale = intent.type === 'deny' && this.before !== null && this.before.speaker === intent.accuser && !strikes(this.before.intent, context.speaker)
    const jumps = this.before !== null && !STANDS_ALONE.includes(intent.type) && !BURSTS_OUT.includes(intent.type) && (isStale || linkOf(this.before, { speaker: context.speaker, intent }) === 'jump')
    // Twice running it would become a habit.
    const again = bridged.has(context.heard.findLastIndex((h) => h.speaker === context.speaker))
    this.bridging = jumps && !again && rng() < BRIDGING[heated ? 'heated' : 'calm']
    const justNow = context.heard.length - PAUSE
    this.isPastQuiet = !heated && !context.heard.some((h, at) => h.day === context.day && recalled.has(at) && (h.speaker === context.speaker || at >= justNow))
    this.recalling = this.isPastQuiet && rng() < RECALLING
  }

  name(id: PlayerId): string {
    const { speaker, names } = this.context
    return id === speaker ? this.voice.me : callsThem(speaker, id, names[id]!)
  }

  /** Who said a line, and whom it was about, for whoever remarks on it. */
  cast({ speaker, intent }: Heard): Vars {
    const about = 'target' in intent ? this.name(intent.target) : ''
    return { S: this.name(speaker), T: about, role: 'role' in intent && intent.role !== null ? say.ROLE_NAME[intent.role] : '' }
  }

  /** Remarks about how little time is left. */
  timeLeft(): Plan[] {
    const { living, wolves } = this.context
    /** A wrong vote and one more night would hand the pack the game. */
    const lastChance = living - 2 <= wolves * 2
    return lastChance || living - 3 <= wolves * 2 ? [{ parts: [lastChance ? say.LAST_CHANCE : say.LATE], vars: this.vars({ n: ` ${living} ` }), mood: 'muse' }] : []
  }

  /** The same, or about losing the one who claimed to see. */
  clock(): Plan[] {
    const { died, heard } = this.context
    const lost = died !== null && this.stillClaims(died, 'seer') && heard.some((h) => h.speaker === died && h.intent.type === 'claim_result')
    const held = heldRoles(heard)
    const replaced = this.today.some((h) => held.get(h.speaker)?.role === 'seer')
    return [
      ...(lost ? [{ parts: [replaced ? say.SEER_LOST : [...say.SEER_LOST, ...say.NO_SEER_LEFT]], vars: this.vars({ lost: this.name(died) }), mood: 'muse' } as const] : []),
      ...this.timeLeft(),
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
  inParticular(reason: Reason, about: PlayerId, kind: 'noticed' | 'topic' | 'point' | 'answer'): say.Phrases {
    if (reason.kind === 'slipped') return kind === 'answer' ? [] : say.SLIPS[reason.what][kind]
    if (reason.kind === 'voted_for') return reason.ousted && (kind === 'noticed' || kind === 'point') ? say.OUSTED[kind] : []
    if (reason.kind === 'accused_me') return kind === 'noticed' && this.startedIt(about) ? say.STARTED_IT : []
    const order = reason.kind === 'same_role' ? this.order(about, reason.with) : null
    return order === null ? [] : say.SAME_ROLE[order][kind]
  }

  /** What there is to say to a charge, as far as it still makes sense. */
  answersFor(reason: Reason, about: PlayerId): say.Phrases {
    if (this.isAboutTheGone(reason, about) && say.ANSWER_GONE[reason.kind]) return say.ANSWER_GONE[reason.kind]!
    if (reason.kind === 'voted_seer') {
      const since = this.context.heard.find(({ speaker, intent }) => speaker === reason.seer && claimedIn(intent) === 'seer')?.day ?? Infinity
      // Nobody could have thought them a fake before they had said a word.
      if (since > reason.day) return say.ANSWER_BEFORE_CLAIM
    }
    if (isPushed(reason)) return say.PUSHED.answer
    if (reason.kind === 'meant_you' && reason.about !== null) return say.NO_VIEW
    if (reason.kind === 'took_bait' && reason.about !== null) return say.TOOK_NAME_ANSWER
    if (reason.kind === 'left_word' && !this.context.gone.includes(reason.by)) return say.LEFT_MINE_ANSWER
    return [...say.ANSWER[reason.kind], ...this.inParticular(reason, about, 'answer')]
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
      case 'victim_voted':
        return named(reason.victim)
      case 'hunted':
        return named(reason.wolf)
      case 'convinced':
        return named(reason.by)
      case 'mismatch':
        return named(reason.said, reason.voted)
      case 'moved_vote':
        return named(reason.from, reason.to)
      case 'seer_said':
        return named(reason.by)
      case 'false_claim':
      case 'false_alarm':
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
      case 'took_bait':
        return { ...named(reason.by, reason.about ?? reason.by), ...(reason.pushedBy !== undefined && { p: this.name(reason.pushedBy) }) }
      case 'meant_you':
        return named(reason.by, reason.about ?? reason.by)
      case 'read_bait':
        return named(reason.by)
      case 'misquote':
      case 'sounding':
        return named(reason.about)
      case 'how_saved':
        return named(reason.whom)
      case 'went_along':
        return named(reason.by, reason.about)
      case 'made_up':
        return named(reason.whom, reason.about)
      case 'choose':
        return named(reason.one, reason.other)
      case 'chose':
        return named(reason.over, reason.by)
      case 'spared_wolf':
        return named(reason.wolf, reason.chosen)
      case 'dragged_in':
        return named(reason.by, reason.whom)
      case 'double_act':
        return named(reason.with, reason.over)
      case 'odd_save':
        return named(reason.whom)
      case 'unchecked':
      case 'took_their_word':
        return named(reason.seer)
      case 'cleared_by_wolf':
        return named(reason.wolf)
      case 'left_word':
        return named(reason.by)
      case 'outlived_word':
        return named(reason.about)
      case 'quick_to_blame':
        return named(reason.victim, reason.against)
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

  /** The latest thing `by` held against `on`, to compare with others. */
  lastReason(by: PlayerId, on: PlayerId): string | null {
    const attack = this.attack(by, on)?.intent
    return attack && 'reason' in attack ? JSON.stringify(attack.reason) : null
  }

  /** What a reason comes down to in a few words. Null when they would only confuse whoever hears `about` say them to `asker`. */
  retold(reason: Reason, about: PlayerId, asker: PlayerId, alone: boolean): Vars | null {
    // "You accused me" is what the accuser said. The accused turns it around.
    const details = this.details(reason, about)
    const topic = details.topic!.replace('{me}', '{you}')
    const isClear = (alone || !topic.includes('{you}')) && !fill(topic, this.vars(details)).includes(this.name(asker))
    return isClear ? { ...details, topic } : null
  }

  /** What someone else holds against the speaker, in the speaker's words. Null when it is between the two of them. */
  charge(reason: Reason): Vars | null {
    if (isPersonal(reason) || reason.kind === 'gut') return null
    const { point } = this.again(reason, this.context.speaker)
    return { ...this.details(reason, this.context.speaker), t: this.voice.me, charge: pick(this.rng, point) }
  }

  /** Whether the last line was aimed at the speaker by this player, so that a reply needs no name. */
  isAddressedBy(id: PlayerId): boolean {
    const last = this.context.heard.at(-1)
    return last?.speaker === id && strikes(last.intent, this.context.speaker)
  }

  /** Whether anyone has said something like this in the last few lines. */
  justHeard(words: RegExp): boolean {
    return this.today.some((_, place) => place >= this.today.length - ECHOING && words.test(this.soundOf(place).text))
  }

  /** Whether `id` has said something like this today. */
  hasHeard(id: PlayerId, words: RegExp): boolean {
    return this.today.some(({ speaker }, place) => speaker === id && words.test(this.soundOf(place).text))
  }

  /** Everyone else who has made this very point about `target` today. The latest comes last. */
  voicesOver(reason: Reason, target: PlayerId): PlayerId[] {
    return [...new Set(this.whoSaid(reason, target).filter((id) => id !== this.context.speaker).reverse())].reverse()
  }

  /** Whether `target` has answered anyone since this point about them was first made today. */
  hasSpokenSince(reason: Reason, target: PlayerId): boolean {
    const raised = this.linesOn(reason, target)[0]
    return raised !== undefined && this.today.slice(raised + 1).some((h) => h.speaker === target && h.intent.type === 'deny')
  }

  /** Whether that line gave a reason anyone could hear. */
  gaveReason(line: Heard): boolean {
    return this.sounds.get(this.context.heard.lastIndexOf(line))?.reasoned ?? true
  }

  /** Whether anyone a reason mentions, other than whom it is held against, has left the game. */
  isAboutTheGone(reason: Reason, about: PlayerId): boolean {
    return Object.entries(reason).some(([key, value]) => key !== 'day' && typeof value === 'number' && value !== about && this.context.gone.includes(value))
  }

  /** Whether this player has said anything of late that a friend could not have missed. */
  hasSpokenLately(id: PlayerId): boolean {
    return this.today.slice(-RETORT_WINDOW).some((h) => h.speaker === id)
  }

  spokeJustNow(id: PlayerId): boolean {
    return this.context.heard.at(-1)?.speaker === id
  }

  /** What was heard of the line at this place of today's talk. Without a record of it, it is taken to have said all that it means. */
  private soundOf(place: number): Sound {
    const { heard } = this.context
    const at = heard.length - this.today.length + place
    return this.sounds.get(at) ?? { text: '', names: new Set(peopleIn(heard[at]!.intent)), reasoned: true }
  }

  /** Whether the last thing `id` said about anyone today was against `target`, and by name. */
  isAfter(id: PlayerId, target: PlayerId): boolean {
    const place = this.today.findLastIndex((h) => h.speaker === id && takesSides(h.intent))
    return place >= 0 && struckBy(this.today[place]!.intent).includes(target) && this.soundOf(place).names.has(target)
  }

  /** What the evening puts before a point. Nothing if the line starts with something else already, or after someone's grief. */
  headsFor(reason: Reason, recalls: boolean): readonly string[] {
    if (this.bridging || recalls || this.today.at(-1)?.intent.type === 'mourn') return []
    const isFresh = 'day' in reason && reason.day === this.context.day
    // Nobody needs their memory for what was said just now.
    return isFresh ? this.evening.quarrel.point.filter((phrase) => !/จำ|ย้อน/.test(phrase)) : this.evening.quarrel.point
  }

  /** Whoever has made this very point about `target` in so many words, and is still after them. The latest comes last. */
  alliesOver(reason: Reason, target: PlayerId): PlayerId[] {
    const making = this.linesOn(reason, target).filter((place) => this.soundOf(place).reasoned && this.soundOf(place).names.has(target))
    return [...new Set(making.map((place) => this.today[place]!.speaker))].filter((id) => id !== this.context.speaker && this.isAfter(id, target))
  }

  /** Whoever went after `target` in one of the last few lines, unless the speaker has something to answer for first. */
  allyOn(target: PlayerId): { readonly id: PlayerId; readonly atOnce: boolean; readonly reason: Reason | null } | null {
    if (this.isUnderFire()) return null
    const place = this.today.findLastIndex(({ speaker, intent }, at) => speaker !== this.context.speaker && (intent.type === 'accuse' || intent.type === 'press' || (intent.type === 'claim_result' && intent.isWolf && this.stillClaims(speaker, 'seer'))) && intent.target === target && this.soundOf(at).names.has(target))
    if (place < this.today.length - IN_THE_AIR || place < 0) return null
    const { speaker, intent } = this.today[place]!
    // Whatever they have said since is what an ally would seem to agree with.
    if (!this.isAfter(speaker, target) || this.today.findLastIndex((h) => h.speaker === speaker) !== place) return null
    const reason: Reason | null = intent.type === 'claim_result' ? { kind: 'seer_said', by: speaker } : 'reason' in intent ? intent.reason : null
    return { id: speaker, atOnce: place === this.today.length - 1, reason: this.soundOf(place).reasoned ? reason : null }
  }

  /** Whether the last line went for the speaker. */
  isUnderFire(): boolean {
    const last = this.today.at(-1)?.intent
    return last !== undefined && strikes(last, this.context.speaker) && !isMild(last)
  }

  /** Whether someone has just said there is no proof. */
  lacksProof(): boolean {
    return this.today.some((_, place) => place >= this.today.length - IN_THE_AIR && this.soundOf(place).text.includes('ไม่มีหลักฐาน'))
  }

  /** Whether `other` was the first of the two to go after the other one. */
  startedIt(other: PlayerId): boolean {
    const { speaker, heard } = this.context
    // Even a name that had to be given is a name.
    return heard.find(({ speaker: by, intent }) => (!isMild(intent) || intent.type === 'accuse') && ((by === speaker && strikes(intent, other)) || (by === other && strikes(intent, speaker))))?.speaker === other
  }

  /** Whether the speaker takes this player at their word: the votes have proven them right, or the speaker has backed them. */
  hasFaithIn(id: PlayerId): boolean {
    const { heard, caught } = this.context
    return this.hasTrusted(id) || heard.some(({ speaker, intent }) => speaker === id && intent.type === 'claim_result' && this.stillClaims(id, 'seer') && intent.isWolf && caught.includes(intent.target))
  }

  /** Whether the speaker has ever stood up for this player. */
  hasTrusted(id: PlayerId): boolean {
    return this.context.heard.some(({ speaker, intent }) => speaker === this.context.speaker && speaksFor(intent, id))
  }

  /** Whether the speaker has ever gone after this player by name. */
  hasNamed(id: PlayerId): boolean {
    return this.context.heard.some(({ speaker, intent }, at) => speaker === this.context.speaker && strikes(intent, id) && !isMild(intent) && (this.sounds.get(at)?.names.has(id) ?? true))
  }

  /** Whether the speaker says they are the cub. */
  isCub(): boolean {
    return heldRoles(this.context.heard).get(this.context.speaker)?.role === 'cub'
  }

  /** Whether the speaker has said before that they are this. */
  hasClaimed(role: ClaimedRole): boolean {
    return this.context.heard.some(({ speaker, intent }) => speaker === this.context.speaker && claimedIn(intent) === role)
  }

  /** Whether the speaker has lost their temper with this player today. */
  hasScreamedAt(id: PlayerId): boolean {
    return this.today.some(({ speaker, intent }) => speaker === this.context.speaker && intent.type === 'snap' && intent.target === id)
  }

  snappedToday(id: PlayerId): boolean {
    return this.today.some((h) => h.speaker === id && h.intent.type === 'snap')
  }

  /** Who of those not claiming that role have already made something of two people claiming it today, apart from the speaker. */
  roleVoices(role: ClaimedRole): PlayerId[] {
    const held = heldRoles(this.context.heard)
    return [...new Set(this.today.flatMap((h) => (h.speaker !== this.context.speaker && held.get(h.speaker)?.role !== role && rolePoint(held, h.intent) === role ? [h.speaker] : [])))]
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
    return this.context.heard.findLast(({ speaker, intent }) => speaker === by && strikes(intent, on) && (intent.type !== 'claim_result' || this.stillClaims(by, 'seer')))
  }

  /** Whether this player still says they are what they spoke as. What they saw or saved goes when the claim does. */
  stillClaims(id: PlayerId, role: 'seer' | 'bodyguard'): boolean {
    return heldRoles(this.context.heard).get(id)?.role === role
  }

  /** Whether `target` went after the speaker recently enough to have it thrown back. Someone who has just fallen apart accused nobody. */
  provokedBy(target: PlayerId): boolean {
    const { speaker, day, heard } = this.context
    const at = heard.findLastIndex((h) => h.day === day && h.speaker === target && strikes(h.intent, speaker) && !isMild(h.intent))
    return at >= 0 && heard.length - at <= RETORT_WINDOW && this.today.findLast((h) => h.speaker === target)?.intent.type !== 'snap'
  }

  /** How far the table has been over this today: the very point, no more than the person, or not at all. */
  trodden(intent: SpeechIntent & { readonly target: PlayerId }): 'point' | 'person' | null {
    const { type, target } = intent
    if (type === 'press' || ('reason' in intent && this.whoSaid(intent.reason, target).length > 0)) return 'point'
    const about = this.today.filter((h) => (struckBy(h.intent).includes(target) && !isMild(h.intent)) || speaksFor(h.intent, target))
    // Standing up for someone is about whatever they were accused of, and doubting a role about their claim to it.
    if (type === 'defend' && about.length > 0) return 'point'
    if ((type === 'dispute' || type === 'contest') && this.today.some((h) => h.speaker === target && h.intent.type !== 'introduce' && claimedIn(h.intent) === intent.role)) return 'point'
    if (about.some((h) => (type === 'warn' && h.intent.type === 'warn') || (isAboutRole(intent) && isAboutRole(h.intent)))) return 'point'
    return about.length > 0 ? 'person' : null
  }

  /** What someone else was openly asked a moment ago. */
  justAsked(target: PlayerId): say.Asked | null {
    const { heard, day } = this.context
    const at = heard.findLastIndex((h) => h.day === day && h.intent.type === 'question' && h.intent.reason.kind === 'gut')
    const manner = heard.length - at <= ECHO ? this.manners.get(at) : undefined
    return manner?.kind === 'asked' && !strikes(heard[at]!.intent, target) ? manner.after : null
  }

  /** What was said and voted the day before. The first morning is no day to look back on. */
  private get yesterday(): readonly Heard[] {
    const { heard, day } = this.context
    return day < 2 ? [] : heard.filter((h) => h.day === day - 1)
  }

  /** Whether the speaker went after `target` yesterday, in words or only with a vote. */
  heldYesterday(target: PlayerId): 'said' | 'voted' | null {
    const own = this.yesterday.filter((h) => h.speaker === this.context.speaker)
    if (own.some(({ intent }) => (intent.type === 'accuse' || intent.type === 'press') && intent.target === target)) return 'said'
    const vote = own.findLast((h) => h.intent.type === 'vote')?.intent
    return vote?.type === 'vote' && vote.target === target ? 'voted' : null
  }

  /** Someone the speaker helped to vote out yesterday, who was no wolf. */
  misjudged(): PlayerId | null {
    const votes = new Map(this.yesterday.flatMap(({ speaker, intent }) => (intent.type === 'vote' ? [[speaker, intent.target] as const] : [])))
    const against = (id: PlayerId) => [...votes.values()].filter((target) => target === id).length
    const mine = votes.get(this.context.speaker)
    const isOut = mine !== undefined && [...votes.values()].every((id) => id === mine || against(id) < against(mine))
    return isOut && !this.context.caught.includes(mine) ? mine : null
  }

  /** Whether one of these two went at the other yesterday, and heard back. A plain question starts no quarrel. */
  fellOutWith(other: PlayerId): boolean {
    const { speaker } = this.context
    const said = (by: PlayerId, matches: (intent: SpeechIntent) => boolean) => this.yesterday.some((h) => h.speaker === by && matches(h.intent))
    const wentAt = (by: PlayerId, on: PlayerId) => said(by, (intent) => intent.type !== 'vote' && intent.type !== 'question' && strikes(intent, on))
    const answered = (by: PlayerId, to: PlayerId) => said(by, (intent) => intent.type === 'deny' && answers(intent, to))
    return [[speaker, other] as const, [other, speaker] as const].some(([one, two]) => wentAt(one, two) && (wentAt(two, one) || answered(two, one)))
  }

  /** The latest clash between the speaker and this player on an earlier day, if the speaker is one to keep such things in mind and to say so. Once either has brought up the past today, that is enough. */
  oldScoreWith(other: PlayerId): Clash | null {
    const { speaker, day, heard, personality } = this.context
    const isPair = ({ speaker: by, intent }: Heard) => (by === speaker && addresseeOf(intent) === other) || (by === other && addresseeOf(intent) === speaker)
    if (!this.isPastQuiet || !isSharp(personality.wit) || heard.some((h, at) => h.day === day && this.recalled.has(at) && isPair(h))) return null
    const clashes = clashesBetween(heard, speaker, other, day)
    if (clashes.length === 0) return null
    this.isResenting ??= this.rng() < RESENTING
    return this.isResenting ? clashes.find((clash) => clash.day === clashes.at(-1)!.day)! : null
  }

  /** Whether the last line asked for someone to begin. */
  invited(): boolean {
    return this.manners.get(this.context.heard.length - 1)?.kind === 'inviting'
  }

  /** The suspect `id` gave when the speaker last asked them for one. */
  namedBy(id: PlayerId): PlayerId | null {
    const { speaker } = this.context
    const last = this.today.findLast(({ speaker: by, intent }) => (by === speaker && strikes(intent, id)) || (by === id && answers(intent, speaker)))?.intent
    return last?.type === 'accuse' && last.answers === speaker ? last.target : null
  }

  /** Who already made this very point about `target` today. */
  whoSaid(reason: Reason, target: PlayerId): PlayerId[] {
    return this.linesOn(reason, target).map((place) => this.today[place]!.speaker)
  }

  /** The places in today's talk where that was. */
  private linesOn(reason: Reason, target: PlayerId): number[] {
    const { speaker } = this.context
    // "They accused me" means something else in another mouth.
    const personal = isPersonal(reason)
    const wanted = JSON.stringify(reason)
    return this.today.flatMap(({ speaker: by, intent }, place) => {
      if (personal && by !== speaker) return []
      // A vote may keep its reason to itself.
      if (intent.type === 'vote' && !this.soundOf(place).reasoned) return []
      if (intent.type === 'claim_result') return reason.kind === 'seer_said' && reason.by === by && intent.isWolf && intent.target === target ? [place] : []
      if (!('reason' in intent) || intent.target !== target || intent.reason.kind !== reason.kind || intent.type === 'defend') return []
      // An open question makes no point that anyone could share.
      if (intent.type === 'question' && reason.kind === 'gut') return []
      return JSON.stringify(intent.reason) === wanted ? [place] : []
    })
  }

  /** How an answer went. Without a record of it, one given to a single person is taken to be to the point. */
  private mannerOf(at: number): Manner | null {
    const { speaker, intent } = this.context.heard[at]!
    if (intent.type === 'accuse' && intent.answers !== undefined) return { kind: 'direct', about: [OPEN] }
    if (intent.type !== 'deny' || intent.accuser === null) return null
    const known = this.manners.get(at)
    if (known) return known
    const attack = this.context.heard.slice(0, at).findLast((h) => h.speaker === intent.accuser && strikes(h.intent, speaker))?.intent
    return attack && 'reason' in attack && !intent.also?.length ? { kind: 'direct', about: [matterOf(attack.reason, intent.accuser)] } : { kind: 'evasive' }
  }

  /** Whether `id` has given a real answer to this matter today. */
  hasExplained(id: PlayerId, matter: string): boolean {
    return this.context.heard.some((h, at) => {
      if (h.day !== this.context.day || h.speaker !== id) return false
      const manner = this.mannerOf(at)
      return manner?.kind === 'direct' && manner.about.includes(matter)
    })
  }

  /** What the speaker last got out of `id` today on a matter: an answer, an evasion, or a word on something else. */
  replyFrom(id: PlayerId, matter: string | null): 'direct' | 'evasive' | 'elsewhere' {
    const { speaker, day, heard } = this.context
    const at = heard.findLastIndex(({ day: when, speaker: by, intent }) => when === day && by === id && answers(intent, speaker))
    const manner = at < 0 ? null : this.mannerOf(at)
    if (manner?.kind === 'direct') return matter === null || manner.about.includes(matter) ? 'direct' : 'elsewhere'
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

  /** The matter once more in a few words, and what to add by whether `target` has answered for it. */
  again(reason: Reason, target: PlayerId): { readonly point: say.Phrases; readonly state: 'open' | 'answered' } {
    return { point: isPushed(reason) ? say.PUSHED.point : [...say.POINT[reason.kind], ...this.inParticular(reason, target, 'point')], state: this.hasExplained(target, matterOf(reason, this.context.speaker)) ? 'answered' : 'open' }
  }

  /** What the speaker last said about `target` on that day, for or against. */
  private lastWordOn(target: PlayerId, talk: readonly Heard[]): 'for' | 'against' | null {
    // Letting someone go for now, without believing them, is no word for them.
    const heard = talk.filter((line) => line.intent.type !== 'accept' || this.gaveReason(line))
    const last = heard.findLast(({ speaker, intent }) => speaker === this.context.speaker && ((strikes(intent, target) && !isMild(intent)) || standOf(intent).for.includes(target)))
    return last === undefined ? null : standOf(last.intent).for.includes(target) ? 'for' : 'against'
  }

  /** Whether going after `target` takes back something the speaker said: that they believed them, or that they were after someone else. Only at length does anyone go back to yesterday. */
  changeOfMind(target: PlayerId, atLength: boolean): { readonly from: 'today' | 'yesterday' } | { readonly other: PlayerId } | null {
    const word = this.lastWordOn(target, this.today)
    if (word === 'for') return { from: 'today' }
    // Whoever has been after them all along changes nothing.
    if (word === 'against') return null
    if (word === null && atLength && this.lastWordOn(target, this.yesterday) === 'for') return { from: 'yesterday' }
    const last = this.today.findLast((h) => h.speaker === this.context.speaker && takesSides(h.intent))
    // Preferring one of two is not yet going after the other.
    const other = last === undefined || last.intent.type === 'side' ? undefined : struckBy(last.intent).find((id) => id !== target && !this.context.gone.includes(id))
    return other === undefined || !this.standsAgainst(other) ? null : { other }
  }

  /** Whether the speaker has turned on someone they once stood up for. */
  hasTurnedOn(id: PlayerId): boolean {
    return this.lastWordOn(id, this.context.heard) === 'against'
  }

  /** Who vouches for `target` with an inspection or a night on guard, in case the speaker has not dealt with it yet. */
  clearedBy(target: PlayerId, reason: Reason): { readonly by: PlayerId; readonly how: 'checked' | 'guarded' } | null {
    const { speaker, heard } = this.context
    const last = heard.findLast(({ speaker: by, intent }) => by !== speaker && by !== target && ((intent.type === 'claim_result' && !intent.isWolf && this.stillClaims(by, 'seer')) || (intent.type === 'claim_guard' && this.stillClaims(by, 'bodyguard') && !heard.some((h) => h.speaker === by && (h.intent.type === 'set_right' || h.intent.type === 'unmask') && h.intent.said === target))) && intent.target === target && !this.context.caught.includes(by) && !Object.entries(reason).some(([key, value]) => key !== 'day' && value === by))
    return last === undefined || this.waved.has(`${speaker}:${target}`) || this.waved.has(`${this.context.day}:${target}`) ? null : { by: last.speaker, how: last.intent.type === 'claim_guard' ? 'guarded' : 'checked' }
  }

  /** Whether the speaker was heard to accuse `target` today, and has gone after nobody else since. */
  standsAgainst(target: PlayerId): boolean {
    const last = this.today.findLast((h) => h.speaker === this.context.speaker && takesSides(h.intent))?.intent
    return last !== undefined && ACCUSES.includes(last.type) && attackedBy(last) === target && this.isAfter(this.context.speaker, target)
  }

  othersWho(type: SpeechIntent['type'], target: PlayerId): PlayerId | undefined {
    return this.today.findLast((h) => h.speaker !== this.context.speaker && h.intent.type === type && 'target' in h.intent && h.intent.target === target)?.speaker
  }
}

/** Wit shows in the way people talk, as it does in how they play. */
const isSharp = (wit: number) => wit >= 0.6
const isSlow = (wit: number) => wit < 0.35

const noticed = (reason: Reason, target: PlayerId, scene: Scene): say.Phrases =>
  reason.kind === 'gut' && scene.hasScreamedAt(target) ? say.FED_UP :
  reason.kind === 'double_act' && scene.context.caught.includes(reason.with) ? say.ACT_EXPOSED :
  isPushed(reason) ? (reason.about === null ? say.PUSHED.noticed : say.PUSHED.noticedName) :
  reason.kind === 'took_bait' && reason.about !== null ? (reason.by === scene.context.speaker ? say.TOOK_MY_NAME : say.TOOK_NAME) :
  reason.kind === 'took_bait' && reason.by === scene.context.speaker ? say.TOOK_MINE :
  reason.kind === 'left_word' && reason.by === scene.context.speaker ? say.LEFT_MINE :
  reason.kind === 'went_along' && reason.by === scene.context.speaker ? say.MADE_THAT_UP :
  reason.kind !== 'seer_said' ? toTheFacts([...say.NOTICED[reason.kind], ...scene.inParticular(reason, target, 'noticed')], reason, target, scene) : reason.by === scene.context.speaker ? say.I_CHECKED : say.SEER_SAID

/** With someone else named first, "they" would seem to be that one. */
function clear(phrases: say.Phrases): say.Phrases {
  const good = phrases.filter((phrase) => !phrase.includes('{t}') || !/\{[xy]\}[^{]*\{t\}/.test(phrase.slice(0, phrase.indexOf('{t}') + 3)))
  return good.length > 0 ? good : phrases
}

/** What is left to say about someone just named, over a point the table has heard. */
const stillAgainst = (reason: Reason, target: PlayerId, scene: Scene): say.Phrases =>
  reason.kind === 'seer_said' ? (reason.by === scene.context.speaker ? say.STILL_MINE : say.STILL_SEER) : reason.kind === 'gut' ? say.STILL_GUT : scene.again(reason, target).point

/** Names a suspect because `asker` wanted to know. */
function naming({ target, reason, betrays }: Extract<SpeechIntent, { type: 'accuse' }>, asker: PlayerId, scene: Scene): Plan[] {
  const { voice, context } = scene
  const who = scene.name(asker)
  /** Whoever asked is the one spoken to, also where the reason is about them. */
  const details = Object.fromEntries(Object.entries(scene.details(reason, target)).map(([key, value]) => [key, value === who ? voice.you : value]))
  const why = scene.whoSaid(reason, target).length > 0 ? stillAgainst(reason, target, scene) : reason.kind === 'gut' ? say.NAMED_GUT : noticed(reason, target, scene)
  const call = scene.spokeJustNow(asker) ? [] : ['{who}']
  const asked = scene.attack(asker, context.speaker)?.intent
  if (asked?.type === 'question' && asked.reason.kind === 'sounding') return [{ parts: [call, say.THINKS_ILL, why], extra: [], vars: scene.vars({ ...details, T: scene.name(target), t: 'เขา', who }), mood: null, direct: true, called: call.length > 0 }]
  if (reason.kind === 'chose') return [{ parts: [call, say.CHOSE], extra: [], vars: scene.vars({ ...details, T: scene.name(target), who }), mood: null, direct: true, called: call.length > 0 }]
  if (asked?.type === 'question' && asked.reason.kind === 'meant_you') return [{ parts: [call, say.GOES_ALONG], extra: [], vars: scene.vars({ T: scene.name(target), who }), mood: null, direct: true, called: call.length > 0, vague: true }]
  return [{ parts: [call, betrays ? say.NAMED_FRIEND : say.NAMED[scene.wanted(asker, context.speaker)], why], vars: scene.vars({ ...details, T: scene.name(target), t: 'เขา', who }), mood: 'muse', direct: true, called: call.length > 0 }]
}

/** Several things about one player, told as one story. Everything in it has been seen by all. */
function piecing(target: PlayerId, reasons: readonly Reason[], scene: Scene): Plan {
  const T = scene.name(target)
  const told = reasons.map((reason, i) => {
    // In a story, who and whom matter more than keeping it short.
    const all = [...(reason.kind === 'mismatch' || reason.kind === 'victim_voted' ? say.NOTICED[reason.kind] : []), ...scene.again(reason, target).point].filter((phrase) => !isQuestion(phrase))
    const named = all.filter((phrase) => phrase.includes('{x}'))
    const facts = named.length > 0 ? named : all
    return fill(pick(scene.rng, i === 0 ? clear(facts) : facts), scene.vars({ ...scene.details(reason, target), T, t: i === 0 ? T : 'เขา' }))
  })
  const [first, link, third] = told
  // A wolf that is gone may have said more than it meant to.
  const { caught, heard } = scene.context
  const loose = heard.find(({ speaker, intent }) => caught.includes(speaker) && intent.type === 'deny' && intent.slip === 'we' && speaker !== target)?.speaker
  const isTold = loose !== undefined && scene.context.heard.some(({ day, intent }) => day > 1 && intent.type === 'accuse' && intent.links !== undefined)
  return { parts: [loose !== undefined && !isTold ? say.STORY.partner : say.STORY.open, ['{first}'], say.STORY.second, ...(third === undefined ? [] : [say.STORY.third]), say.STORY.close], extra: [], vars: scene.vars({ T, w: loose === undefined ? '' : scene.name(loose), first: first!, link: link!, ...(third !== undefined && { third }) }), mood: null }
}

function accusing(intent: Extract<SpeechIntent, { type: 'accuse' }>, scene: Scene): Plan[] {
  const { target, reason, betrays } = intent
  const { context, voice, rng } = scene
  const { speaker, personality } = context
  if (intent.answers !== undefined) return naming(intent, intent.answers, scene)
  if (intent.links && intent.links.length > 0) return [piecing(target, [reason, ...intent.links], scene)]
  const T = scene.name(target)
  const base: Vars = { ...scene.details(reason, target), T }
  const [byName, asThey, toFace] = [T, 'เขา', voice.you].map((t) => scene.vars({ ...base, t }))
  const facts = noticed(reason, target, scene)
  const gut = reason.kind === 'gut'
  const said = scene.whoSaid(reason, target)
  const recalls = recallsFor(intent, scene).length > 0

  if (scene.provokedBy(target)) {
    // There is nothing more to add to "you came after me".
    if (reason.kind === 'accused_me') return [{ parts: [retortsTo(target, scene)], extra: [], vars: toFace!, mood: null, sided: true, tied: true }]
    return [{ parts: [say.RETORT, said.length > 0 && !gut && reason.kind !== 'seer_said' ? scene.again(reason, target).point : facts], vars: toFace!, mood: null, direct: true, called: true, sided: true }]
  }

  // Turning on a friend calls for a word of its own, the first time.
  if (betrays && !scene.today.some((h) => h.speaker === speaker && attackedBy(h.intent) === target)) return [{ parts: [say.TURN_ON, facts], vars: toFace!, mood: null, direct: true, sided: true }]

  // What was said for someone has to be taken back, or answered for, before anything is said against them.
  const change = scene.changeOfMind(target, true)
  const cleared = reason.kind === 'seer_said' ? null : scene.clearedBy(target, reason)
  const own = facts.filter((phrase) => !isQuestion(phrase))
  const after = (options: say.Phrases, extra: Vars = {}): Plan => ({ parts: [options, clear(own.length > 0 ? own : facts)], extra: [], vars: { ...asThey!, ...(options.some((phrase) => phrase.includes('{T}')) ? {} : { t: T }), ...extra }, mood: null, sided: true })
  // The day has just been named.
  if (change && 'from' in change && !scene.justHeard(/ไม่แล้ว/)) return [after(say.TURNED[change.from], base.on === (change.from === 'today' ? 'เมื่อกี้' : 'เมื่อวาน') ? { on: '' } : {})]
  if (cleared) return [{ ...after(say.DESPITE[cleared.how][scene.hasFaithIn(cleared.by) ? 'still' : 'doubting'], { other: scene.name(cleared.by), t: T }), waves: target }]
  const ally = scene.allyOn(target)
  // Nobody agrees with someone and then brings them up as a case in point.
  const agreeing = ally !== null && !Object.entries(reason).some(([key, value]) => key !== 'day' && value === ally.id) && rng() < 0.55
  const allied = scene.vars({ ...base, t: T, ally: ally === null ? '' : scene.name(ally.id) })
  if (said.length > 0) {
    const third = oneMoreVoice(target, reason, scene)
    if (third) return [third]
    const again: Plan = { parts: [stillAgainst(reason, target, scene)], vars: byName!, mood: null, unnamed: true }
    if (reason.kind === 'seer_said') {
      return [again, { parts: [reason.by === speaker ? say.AGAIN_MINE : say.AGAIN_SEER], vars: byName!, mood: 'point' }]
    }
    const isTheirs = JSON.stringify(ally?.reason) === JSON.stringify(reason)
    // The point may well be someone else's than the last one who spoke.
    const owner = isTheirs ? ally?.id : scene.alliesOver(reason, target).findLast((id) => scene.today.slice(-IN_THE_AIR).some((h) => h.speaker === id && struckBy(h.intent).includes(target)))
    if (agreeing && owner !== undefined) {
      const full: Plan = { parts: [isTheirs ? [...say.AGREE, ...say.AS_THEY_SAID] : say.AGREE, gut ? say.AGREE_GUT : scene.again(reason, target).point], vars: { ...allied, ally: scene.name(owner) }, mood: null, sided: true, ally: owner }
      return isTheirs ? [full, { parts: [ally.atOnce ? [...say.AGREE_BRIEF.any, ...say.AGREE_BRIEF.atOnce] : say.AGREE_BRIEF.any], extra: [], vars: allied, mood: null, sided: true, vague: true }] : [full]
    }
    const { point: words, state } = scene.again(reason, target)
    // "Still" and "as ever" are for those who have said it themselves.
    const mine = said.includes(speaker)
    const point: Plan = { parts: [gut ? (mine ? say.AGAIN_GUT : say.SUSPECT_GUT) : words], vars: byName!, mood: 'point' }
    const unsettled: Plan = gut ? point : { parts: [words, state === 'open' && scene.hasSpokenSince(reason, target) ? say.NO_ANSWER_THAT : say.UNSETTLED[state]], extra: [], vars: byName!, mood: null }
    const heads = scene.headsFor(reason, recalls)
    const inTheMood: Plan = gut ? { ...point, parts: [scene.evening.quarrel.hunch], vague: true } : heads.length === 0 ? unsettled : { ...unsettled, parts: [heads, words], sided: true }
    const brief: Plan = { parts: [say.AGAIN_BRIEF], extra: [], vars: byName!, mood: null, vague: true }
    return [...(mine ? [again] : []), point, unsettled, inTheMood, inTheMood, ...(mine ? [brief] : [])]
  }
  // They went after the same person over something else.
  const statements = facts.filter((phrase) => !isQuestion(phrase))
  if (agreeing) {
    // Whoever adds something has to add something new.
    const adds = ally.reason !== null && ally.reason.kind !== 'gut' && !isSameFamily(ally.reason, reason)
    return [{ parts: gut ? [say.AGREE, say.AGREE_GUT] : [adds ? say.AGREE_PLUS : say.AGREE, statements.length > 0 ? statements : facts], vars: allied, mood: null, sided: true, ally: ally.id }]
  }

  if (change && 'other' in change && rng() < OWNING_UP) return [after(say.ALSO, { other: scene.name(change.other) })]
  const friend = scene.othersWho('defend', target)
  if (friend !== undefined) return [{ parts: [say.DEFENDED, facts], vars: scene.vars({ ...base, t: T, friend: scene.name(friend) }), mood: null, sided: true }]

  const tone = gut ? say.VERDICT.gut : personality.boldness > 0.66 ? say.VERDICT.firm : personality.boldness < 0.33 ? say.VERDICT.soft : say.VERDICT.middle
  const verdict = [...tone, ...(gut ? [] : voice.own.verdict), ...(isSlow(personality.wit) ? say.JUST_SAYING : gut || !isSharp(personality.wit) ? [] : say.SURE_OF_IT)]
  const plain: Plan = { parts: [facts], extra: reason.kind === 'same_role' ? [] : gut ? verdict : scene.heated ? voice.hot.attack : rng() < SHARE ? scene.evening.tag : verdict, vars: byName!, mood: gut ? 'muse' : 'spot' }
  const { quarrel } = scene.evening
  // One word to start with is enough.
  const heads = scene.headsFor(reason, recalls)
  const inTheMood: Plan = gut ? { parts: [quarrel.hunch], extra: [], vars: byName!, mood: null, vague: true } : heads.length === 0 ? plain : { parts: [heads, facts], extra: [], vars: byName!, mood: null, sided: true }
  return [
    plain,
    inTheMood,
    inTheMood,
    inTheMood,
    { parts: gut ? [say.SUSPECT_GUT, say.NAMED_GUT] : [say.SUSPECT, clear(facts)], vars: asThey!, mood: null },
    gut || statements.length === 0 ? plain : { parts: [['{T}.'], statements, say.CHALLENGE], vars: toFace!, mood: null, direct: true, called: true },
  ]
}

function asking(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const vars = scene.vars({ ...scene.details(reason, target), T: scene.name(target), t: scene.voice.you })
  if (reason.kind === 'friend') return [{ parts: [say.ASK_FRIEND], vars, mood: null, direct: true }]
  if (reason.kind === 'gut') {
    const plan = (lines: readonly string[], after: say.Asked): Plan => ({ parts: [lines], vars, mood: null, direct: true, manner: { kind: 'asked', after } })
    const same = scene.justAsked(target)
    if (same) return [plan(say.ASK_NEXT[same], same)]
    const lines = scene.context.day === 0 ? say.ASK_CHAT : say.ASK_ANYTHING
    // Mostly it is the same thing everyone wants to know.
    return (['suspect', 'suspect', 'suspect', 'trust', 'odd', 'mind'] as const).flatMap((after) => [plan(lines[after], after), plan(scene.evening.ask[after], after)])
  }
  if (reason.kind === 'meant_you' && reason.about !== null) return [{ parts: [say.ASK_NAME], vars, mood: null, direct: true }]
  if (reason.kind === 'misquote') return [{ parts: [say.MISQUOTE], extra: [], vars, mood: null, direct: true, called: true }]
  if (reason.kind === 'sounding') return [{ parts: [say.SOUND_OUT], extra: [], vars, mood: null, direct: true, called: true }]
  if (reason.kind === 'how_saved') return [{ parts: [say.HOW_SAVED], extra: [], vars, mood: null, direct: true, called: true }]
  if (reason.kind === 'choose') return [{ parts: [say.CHOOSE], extra: [], vars, mood: null, direct: true, called: true }]
  if (reason.kind === 'made_up' && reason.whom === scene.context.speaker) return [{ parts: [say.NEVER_SAID], extra: [], vars, mood: null, direct: true, called: true }]
  if (scene.whoSaid(reason, target).length > 0) {
    const voices = scene.voicesOver(reason, target).length
    if (voices > 1 && !scene.whoSaid(reason, target).includes(scene.context.speaker)) return [{ parts: [say.LET_THEM_ANSWER], vars: { ...vars, n: ` ${voices} ` }, mood: null, vague: true, direct: true }]
    const { point, state } = scene.again(reason, target)
    return [{ parts: [['{T}'], point, say.EXPLAIN[state]], vars, mood: null, direct: true, called: true }]
  }
  const brief = scene.isAboutTheGone(reason, target) || isPushed(reason) ? undefined : say.ASK_SHORT[reason.kind]
  if (brief && scene.rng() < TO_THE_POINT) return [{ parts: [brief], vars, mood: null, direct: true }]
  // What already is a question needs no other after it.
  const facts = noticed(reason, target, scene)
  const [questions, statements] = [facts.filter(isQuestion), facts.filter((phrase) => !isQuestion(phrase))]
  const tail = reason.kind === 'quiet' ? say.ASK_QUIET : say.NOT_THEIR_DOING.includes(reason.kind) || reason.kind === 'slipped' ? say.ASK_ANSWER : say.ASK_WHY
  const plan = (parts: Plan['parts']): Plan => ({ parts: [['{T}'], ...parts], vars, mood: null, direct: true, called: true })
  return [...statements.map(() => plan([statements, tail])), ...questions.map(() => plan([questions]))]
}

function denying({ accuser, also = [], clearedBy, slip, stung }: Extract<SpeechIntent, { type: 'deny' }>, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const { own, hot } = scene.voice
  if (accuser === null) return [{ parts: [scene.isCub() ? say.ANSWER.claimed_cub : scene.today.some((h) => h.speaker !== speaker && h.intent.type === 'withhold') ? say.STUNG : say.UNPROMPTED], vars: scene.vars(), mood: null }]
  const apart = slip ? null : answerApart(accuser, also, scene)
  if (apart) return [apart]
  const line = scene.attack(accuser, speaker)
  const said = line?.intent
  const pusher = pusherOf(scene.today, speaker, scene.context.day)
  // Being called a fake is about the role, not about whoever was inspected.
  const attack: SpeechIntent | undefined = said?.type === 'claim_result' && said.target !== speaker ? { type: 'contest', target: speaker, role: 'seer' }
    : said?.type === 'unmask' ? { type: 'accuse', target: speaker, reason: { kind: 'took_bait', day: scene.context.day, by: accuser, about: null } }
    : said?.type === 'spring' ? { type: 'accuse', target: speaker, reason: { kind: 'took_bait', day: scene.context.day, by: accuser, about: said.about, ...(pusher !== null && { pushedBy: pusher }) } }
    : said
  const matter = attack && 'reason' in attack ? matterOf(attack.reason, accuser) : attack?.type === 'claim_result' ? matterOf({ kind: 'seer_said', by: accuser }, accuser) : null
  /** Answering the same thing twice wears anyone out. */
  const explained = matter !== null && scene.hasExplained(speaker, matter)
  const answered = scene.today.some((h) => h.speaker === speaker && h.intent.type === 'deny' && (h.intent.accuser === accuser || h.intent.also?.includes(accuser)))
  // Someone who spoke just before knows they are being answered.
  const call =
    also.length > 1 ? say.CALL_ALL
    : also.length === 1 ? say.CALL_TWO
    : scene.isAddressedBy(accuser) && scene.rng() < 0.85 ? []
    : ['{who}']
  const details: Vars = attack && 'reason' in attack ? scene.details(attack.reason, speaker) : {}
  const why = attack && 'reason' in attack ? attack.reason : null
  /** Nobody defends having stood by someone they have gone after since, or who was found to be a wolf. */
  const hasTurned = why !== null && (why.kind === 'vouched' || why.kind === 'shielded') && (scene.hasTurnedOn(why.for) || scene.context.heard.some(({ intent }) => intent.type === 'claim_result' && intent.isWolf && intent.target === why.for))
  /** Both say they are the same one, so there is no third person to point at. */
  const overRole = why?.kind === 'same_role' && why.with === accuser
  const order = attack?.type === 'contest' || overRole ? scene.order(speaker, accuser) : null
  const contested = order === null ? say.CONTESTED : [...say.CONTESTED, ...say.SAME_ROLE[order].contested]
  const answers = why === null ? [] : hasTurned ? say.NO_LONGER : overRole ? contested : scene.answersFor(why, speaker)
  const asked = scene.attack(speaker, accuser)?.intent.type === 'question'
  const snappedAt = [...say.SNAPPED_AT, ...(attack?.type === 'snap' && attack.blurt === null ? say.SNAPPED_AT_ME : []), ...(asked ? say.ONLY_ASKED : [])]
  /** Whoever is spoken to by name cannot be talked about in the same breath. */
  const addressed = call.length > 0 ? [accuser, ...also].map((id) => scene.name(id)) : []
  const clashes = (phrase: string) => ['x', 'y'].some((key) => phrase.includes(`{${key}}`) && addressed.includes(details[key] ?? ''))
  /** Someone who calls themselves the cub denies nothing, and nobody asks for the proof they were just told there is none of. */
  const isIdle = (phrase: string) => (scene.isCub() && /(?<!ถ้า)ไม่ใช่(หมาป่า|\{me\}|ผม|หนู|ฉัน|เรา|พี่|ป้า)|\{me\}ไม่ใช่|หมาป่า(ตัวจริง|ที่ไหน)|หมาป่าก็ยิ้ม|เสีย(เสียง|คน|เวลา|โหวต)|ผิดคน|เข้าใจผิด|เปล่าเลย/.test(phrase)) || (scene.lacksProof() && /หลักฐาน(บ้าง)?ล่ะ/.test(phrase)) || isOutOfPlace(phrase, scene)
  // A crowd cannot be called "you".
  const fitting = (body: readonly string[]) => body.filter((phrase) => !(also.length > 0 && phrase.includes('{you}')) && !clashes(phrase) && !isIdle(phrase))
  const reply = (body: readonly string[], extra: Vars = {}, mood: Mood = 'reply'): Plan =>
    ({
      parts: [call, fitting(body).length > 0 ? fitting(body) : scene.isCub() ? say.ANSWER.claimed_cub : also.length > 0 ? say.ANSWER_ALL : say.NOT_ME],
      vars: scene.vars({ who: scene.name(accuser), other: also.length > 0 ? scene.name(also[0]!) : '', ...details, ...extra }),
      mood,
      direct: true,
      called: call.length > 0,
      manner: { kind: 'evasive' },
    })
  /** Others who hold the same thing against the speaker get the same answer. */
  const alike = attack && 'reason' in attack ? also.filter((id) => scene.lastReason(id, speaker) === JSON.stringify(attack.reason)).map((id) => matterOf(attack.reason, id)) : []
  /** An answer to the very thing that was said. */
  const toThePoint = (plan: Plan): Plan => (matter === null ? plan : { ...plan, manner: { kind: 'direct', about: [matter, ...alike] } })
  const retold = attack && 'reason' in attack && !isMild(attack) && alike.length === also.length ? scene.retold(attack.reason, speaker, accuser, also.length === 0) : null
  /** "That vote? It wasn't me" would deny the vote. */
  const admitting = (body: readonly string[]): readonly string[] => {
    const good = body.filter((phrase) => !/ไม่ใช่\{me\}|\{me\}ไม่ใช่/.test(phrase))
    return good.length > 0 ? good : body
  }
  /** Gives no answer, but half the time at least says what it is about. */
  const vague = (plan: Plan): Plan =>
    retold === null || why?.kind === 'friend' || scene.bridging || scene.rng() >= TAKING_UP[scene.heated ? 'heated' : 'calm'] ? plan : { ...plan, parts: [plan.parts[0]!, explained ? say.TAKE_UP.again : say.TAKE_UP.first, ...plan.parts.slice(1).map(admitting)], vars: { ...plan.vars, ...retold } }
  /** Asks for a hearing instead of giving an answer, so it does not announce one either. */
  const waving = (hey: readonly string[]): Plan => vague({ ...reply(say.ANSWER_ALL), parts: [hey, fitting(say.ANSWER_ALL)], called: hey.length > 0, extra: [] })
  const hey = also.length > 1 ? say.HEY_ALL : say.HEY_TWO
  const snap = (plan: Plan): Plan => (scene.heated ? { ...plan, extra: hot.cornered } : plan)
  const { wit } = scene.context.personality
  // The evening trails off after an answer, not after a denial.
  const general = snap({ ...reply([...say.NOT_ME, ...own.notMe, ...(isSharp(wit) ? say.REASONED : [])], {}, 'object'), extra: [] })
  const voted: Plan = { ...reply(say.VOTED), extra: [] }
  /** The sharp would rather argue. */
  const arguing = isSharp(wit) ? [snap({ ...reply(say.REASONED), extra: [] })] : []
  /** Nothing here calls for a defence. */
  const isSmall = why?.kind === 'hid_role' || why?.kind === 'friend'
  /** Some never find the words. */
  const lost = isSlow(wit) && !scene.heated && !isSmall ? [{ ...reply(say.FUMBLED), extra: [], mood: null }] : []
  const outburst: Plan[] = scene.heated ? [{ ...reply(hot.cornered), extra: [], tied: true }] : []

  if (slip) return [{ ...reply(slipsOf(slip, scene)), extra: [], mood: null }]
  if (stung) return [toThePoint({ ...reply(why?.kind === 'misquote' ? say.AGREES_TO_IT : say.STUNG_BY), extra: [], mood: null })]
  if (attack?.type === 'snap' && attack.blurt === 'wolf' && also.length === 0) return [{ ...reply(say.SNAPPED_WOLF), mood: null, direct: false, extra: [] }]
  if (attack?.type === 'snap' && also.length === 0) return [{ ...reply(snappedAt), ...(scene.heated && { mood: null, direct: false }) }]
  if (attack?.type === 'accuse' && attack.links && also.length === 0) return [{ ...reply([]), parts: [call, say.STORY_ANSWER, say.ANSWER[attack.reason.kind].filter((phrase) => !/^(แค่|ก็)/.test(phrase))], mood: null, extra: [] }]
  if (clearedBy !== undefined) return [snap(reply(say.WAS_CLEARED, { seer: scene.name(clearedBy) }, 'object'))].map(toThePoint)
  if (attack?.type === 'question' && attack.reason.kind === 'gut') {
    const after = scene.wanted(accuser, speaker)
    return [{ ...reply(after === 'suspect' && scene.context.day <= 1 ? [...say.NOT_SURE.suspect, ...say.NOT_SURE_FIRST_DAY] : say.NOT_SURE[after], {}, 'muse'), extra: [] }]
  }
  if (attack?.type === 'question' && attack.reason.kind === 'meant_you' && attack.reason.about !== null && also.length === 0) return [toThePoint({ ...reply(say.NO_VIEW, {}, 'muse'), extra: [] })]
  if (also.length > 0) {
    const main = attack && 'reason' in attack ? answers : attack?.type === 'claim_result' ? say.FALSE_RESULT : attack?.type === 'contest' ? contested : attack?.type === 'dispute' ? say.DOUBTED : attack?.type === 'snap' ? snappedAt : say.NOT_ME
    const role: Vars = attack?.type === 'contest' || attack?.type === 'dispute' ? { role: say.ROLE_NAME[attack.role] } : {}
    const answer = reply(main, role)
    // Calming someone down asks for a hearing already.
    const point = toThePoint(snap(attack?.type === 'snap' ? { ...answer, parts: [hey, ...answer.parts.slice(1)] } : answer))
    const moody: Plan[] = scene.isCub() || scene.heated ? [] : [{ ...waving(hey), parts: [hey, scene.evening.quarrel.reply], mood: null, direct: false, tied: true }]
    const wave = [...(also.length > 1 ? [snap(waving(hey)), snap(waving([]))] : [snap(waving(hey))]), ...moody]
    const isRoleDoubted = attack?.type === 'dispute' && also.every((id) => scene.attack(id, speaker)?.intent.type === 'dispute')
    if (isRoleDoubted && fitting(main).length > 0) return [point]
    // An answer to one of them would be lost on the others.
    if (why !== null && alike.length < also.length) return wave
    return fitting(main).length > 0 ? [...wave.map(() => point), point, ...wave] : wave
  }
  if (attack?.type === 'side') return [reply(say.SIDED, { x: scene.name(attack.with) })]
  if (attack?.type === 'threaten') return [snap(reply(say.THREATENED))]
  if (attack?.type === 'bequeath') return [snap(reply(say.BLAMED_AHEAD))]
  if (attack?.type === 'contest') return [snap(reply(contested, { role: say.ROLE_NAME[attack.role] }, 'object'))]
  if (attack?.type === 'dispute') return [{ ...reply(attack.role === 'villager' ? say.DOUBTED : [...say.DOUBTED, ...say.DOUBTED_SPECIAL], { role: say.ROLE_NAME[attack.role] }, 'object'), extra: [] }]
  if (attack?.type === 'claim_result') return [toThePoint(reply(say.FALSE_RESULT, {}, 'object')), ...(answered ? [general] : [])]
  if (!attack || !('reason' in attack)) return [general]
  const direct = toThePoint(snap(reply(attack.reason.kind === 'seer_said' && attack.reason.by === accuser ? say.FALSE_RESULT : answers)))
  // Nobody can answer a reason they were not given.
  if (attack.type === 'vote' && !scene.gaveReason(line!)) return [voted, general, ...arguing, ...outburst]
  const words = attack.type !== 'vote' && !hasTurned && !overRole && !scene.isAboutTheGone(attack.reason, speaker) ? (isPushed(attack.reason) ? undefined : attack.reason.kind === 'took_bait' && attack.reason.about !== null ? say.TOOK_NAME_BRIEF : say.ANSWER_BRIEF[attack.reason.kind]) : undefined
  /** The same answer without wasting any breath on it. */
  const brief = words && fitting(words).length > 0 ? [toThePoint({ ...reply(words), extra: [], mood: null })] : []
  // Asked the same thing again, someone at the end of their tether has little left but that.
  if (explained) return [...(scene.isCub() || scene.heated || isSmall ? [] : [{ ...reply(scene.evening.quarrel.reply), mood: null, direct: false, extra: [], tied: true }]), ...[[...say.ALREADY_SAID, ...own.alreadySaid], own.alreadySaid].map((body) => ({ ...vague(reply(body)), extra: [] })), direct, ...outburst, ...outburst]
  /** What the mood of the evening makes of it. It stands alone: no answer fits behind a retort. A charge that rests on nothing gets no other. */
  const retort: Plan = { ...reply(scene.evening.quarrel.reply), mood: null, direct: false, extra: [], tied: true }
  const inTheMood: Plan[] = scene.isCub() || isSmall || isPersonal(attack.reason) || attack.type === 'question' ? [] : [attack.reason.kind === 'gut' ? toThePoint(retort) : retort]
  if (attack.type === 'vote') return [direct, voted, general, ...arguing, ...inTheMood, ...outburst, ...lost]
  // Anger takes more words than that.
  return [direct, direct, direct, ...brief, ...(scene.heated ? [] : brief), ...inTheMood, ...lost, ...lost]
}

function pressing(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const vars = scene.vars({ ...scene.details(reason, target), T: scene.name(target) })
  const call = scene.isAddressedBy(target) && scene.rng() < 0.6 ? [] : ['{T}']
  const extra = scene.heated ? scene.voice.hot.attack : []
  const plan = (parts: Plan['parts'], mood: Mood | null = null): Plan => ({ parts: [call, ...parts], extra, vars, mood, direct: true, called: call.length > 0, vague: true })
  /** Only these bring the matter up again. The rest is about the answer. */
  const { point } = scene.again(reason, target)
  const pointed: Plan = { ...plan([point, say.EXPLAIN.open]), vars: { ...vars, t: scene.voice.you }, vague: false }
  const short = scene.isAboutTheGone(reason, target) || isPushed(reason) ? undefined : say.ASK_SHORT[reason.kind]?.map((phrase) => phrase.replace('{T} ', ''))
  const pointedly: Plan[] = [pointed, ...(short ? [{ ...plan([say.ASK_ONCE_MORE, short]), vague: false }] : [])]
  const last = scene.attack(speaker, target)?.intent
  if (last && isMild(last) && reason.kind === 'gut') {
    const suspect = scene.namedBy(target)
    if (suspect !== null) return [{ ...plan([say.PRESS_NAMED], 'reply'), vars: { ...vars, x: scene.name(suspect) } }]
    return [plan([say.PRESS_ASKED[scene.wanted(speaker, target)]], 'reply')]
  }
  // Nobody has dodged what they were never told.
  if (reason.kind !== 'gut' && scene.whoSaid(reason, target).length === 0) return asking(target, reason, scene)
  const matter = matterOf(reason, speaker)
  const reply = scene.replyFrom(target, matter)
  // Whoever still stands by being the cub has given the only answer there is.
  const stands = reason.kind === 'claimed_cub' && scene.today.some((h) => h.speaker === target && h.intent.type === 'deny')
  // Someone who explained it once and only grumbles now has still answered.
  if (reply === 'direct' || stands || scene.hasExplained(target, matter)) {
    const back = reason.kind === 'seer_said' && reason.by === speaker ? say.PRESS_CHECKED : isPushed(reason) ? say.PUSHED.back : (say.PRESS_BACK[reason.kind] ?? say.PRESS_DOUBT)
    const doubting: Plan = { ...plan([back]), extra: [...extra, ...(back === say.PRESS_DOUBT ? [] : say.PRESS_DOUBT.filter((phrase) => !isQuestion(phrase)))] }
    return [doubting, plan([scene.evening.quarrel.press]), plan([scene.evening.quarrel.press]), plan([say.PRESS_DOUBT]), plan([say.PRESS_BRIEF.doubted])]
  }
  return [...(reply === 'evasive' ? [plan([say.PRESS_DODGED, say.PRESS_TOPIC]), plan([say.PRESS_BRIEF.dodged])] : []), ...pointedly]
}

/** Gives in: to an answer, to someone who will not give one, or to one who was only asked a question. */
function accepting(target: PlayerId, scene: Scene): Plan[] {
  const vars = scene.vars({ T: scene.name(target) })
  const plan = (options: readonly string[]): Plan => ({ parts: [options], vars, mood: null })
  const asked = scene.attack(scene.context.speaker, target)?.intent
  const suspect = scene.namedBy(target)
  if (suspect !== null) return [{ ...plan(say.ACCEPT_NAMED), vars: { ...vars, x: scene.name(suspect) } }]
  if (asked && isMild(asked)) return [plan(say.ACCEPT_REPLY)]
  const matter = asked && 'reason' in asked ? matterOf(asked.reason, scene.context.speaker) : null
  return scene.replyFrom(target, matter) === 'direct' ? [plan(say.ACCEPT), plan(scene.voice.own.accept)] : [{ ...plan(say.ACCEPT_ANYWAY), vague: true }]
}

function defending(target: PlayerId, reason: Reason, scene: Scene): Plan[] {
  const T = scene.name(target)
  const them: Plan = { parts: [say.DEFEND_THEM], vars: scene.vars({ T }), mood: null, unnamed: true }
  if (reason.kind === 'cleared') {
    const { speaker } = scene.context
    const changed = scene.today.some((h) => h.speaker === speaker && attackedBy(h.intent) === target)
    return [{ parts: [changed ? say.CLEARED_NOW : say.NOTICED.cleared], vars: scene.vars({ ...scene.details(reason, target), t: T }), mood: null, sided: changed }]
  }
  if (reason.kind === 'victim_suspected' || reason.kind === 'victim_voted' || reason.kind === 'left_word') return [{ parts: [say.SET_UP], vars: scene.vars({ ...scene.details(reason, target), T }), mood: null }]
  if (reason.kind === 'still_alive') return [{ parts: [say.SPARED], vars: scene.vars({ T }), mood: null }]
  if (reason.kind !== 'gut') return [{ parts: [noticed(reason, target, scene)], vars: scene.vars({ ...scene.details(reason, target), t: T }), mood: null }]
  const believing = takesAtTheirWord(target, scene)
  if (believing) return [believing]
  if (scene.snappedToday(target)) return [{ parts: [say.CALM], vars: scene.vars({ T }), mood: null, sided: true }]
  // Being asked something, or being cleared by an inspection, leaves nothing to object to.
  const accuser = scene.today.findLast(
    ({ speaker, intent }) =>
      speaker !== scene.context.speaker && (intent.type === 'accuse' || (intent.type === 'claim_result' && intent.isWolf && scene.stillClaims(speaker, 'seer'))) && intent.target === target,
  )?.speaker
  /** Whoever has moved on to someone else needs no answer. */
  const isAfterThem = accuser !== undefined && scene.isAfter(accuser, target)
  const brief: Plan = { parts: [say.DEFEND_BRIEF], extra: [], vars: scene.vars({ T }), mood: null }
  if (!isAfterThem) {
    // With nobody after them there is nothing to hold back from.
    const plain: Plan = { parts: [say.DEFEND.filter((phrase) => !/อย่าเพิ่ง|โอกาส|เข้าใจผิด/.test(phrase))], vars: brief.vars, mood: null }
    return [them, plain, plain, brief]
  }
  const objecting: Plan = { parts: [say.DEFEND_FROM], vars: scene.vars({ T, who: scene.name(accuser) }), mood: null, direct: true, sided: true }
  return [them, objecting]
}

/** How a vote is put: in a word or two, to the face of whoever it is for, or with what speaks against them. */
type Ballot = 'brief' | 'face' | 'told'
/** How often each of the first two is chosen, by whether the reason is news to the table. The rest is told. */
const BALLOTS = { news: { brief: 0.22, face: 0.4 }, old: { brief: 0.4, face: 0.36 }, forced: { brief: 0.4, face: 0 } }
/** How often someone who votes to somebody's face leaves it at that. */
const CURT = 0.3

function voting({ target, reason, from, betrays }: Extract<SpeechIntent, { type: 'vote' }>, scene: Scene): Plan[] {
  const { speaker } = scene.context
  const { rng, voice } = scene
  const T = scene.name(target)
  const base = { ...scene.details(reason, target), T, t: 'เขา' }
  const stands = scene.standsAgainst(target)
  const change = from === null && !betrays ? scene.changeOfMind(target, false) : null
  const cleared = from === null && !betrays && reason.kind !== 'seer_said' ? scene.clearedBy(target, reason) : null
  const isPlain = from === null && !betrays && !change
  const heads = change ? ('from' in change ? say.VOTE_BELIEVED : say.VOTE_INSTEAD) : from !== null ? (scene.isJester(from) ? say.VOTE_MOVE_JESTER : say.VOTE_MOVE) : betrays ? say.VOTE_FRIEND : stands && rng() < AS_BEFORE ? say.VOTE_SAME : say.VOTE
  const said = scene.whoSaid(reason, target)
  const vars = scene.vars({ ...base, from: from === null ? '' : scene.name(from), other: change && 'other' in change ? scene.name(change.other) : '' })
  const mood = scene.heated ? 'point' : null
  if (cleared) return [{ parts: [say.DESPITE[cleared.how][scene.hasFaithIn(cleared.by) ? 'still' : 'doubting'], say.VOTE_ANYWAY], extra: [], vars: { ...vars, other: scene.name(cleared.by) }, mood: null, vague: true, waves: target }]

  // Once others have spelled out that one of two claims must be false, a vote need only nod to it.
  const held = heldRoles(scene.context.heard)
  const point = rolePoint(held, { type: 'accuse', target, reason })
  if (point && held.get(speaker)?.role !== point && scene.roleVoices(point).length >= 2) {
    const ally = scene.alliesOver(reason, target).findLast((id) => id !== from && !(change && 'other' in change && change.other === id))
    const along: Plan = { parts: [heads, say.VOTE_TALKED_OUT], extra: [], vars, mood, vague: true, sided: change !== null }
    return ally === undefined ? [along] : [{ parts: [heads, say.VOTE_ALLY], extra: [], vars: { ...vars, ally: scene.name(ally) }, mood: null, sided: true, vague: true }, along]
  }

  const chance = BALLOTS[!isPlain && !betrays ? 'forced' : said.length > 0 ? 'old' : 'news']
  const roll = rng()
  const ballot: Ballot = roll < chance.brief ? 'brief' : roll < chance.brief + chance.face ? 'face' : 'told'
  const facts = noticed(reason, target, scene)
  const allies = scene.alliesOver(reason, target)
  /** Three people have given this reason by now, so nobody wants to hear it in full again. */
  const isWorn = scene.voicesOver(reason, target).length > 2
  // Nobody drops someone and follows them in one breath.
  const ally = allies.findLast((id) => id !== from && !(change && 'other' in change && change.other === id))
  /** What there is against them, in as many words as it still takes. */
  const why =
    said.length === 0 ? facts
    : reason.kind === 'seer_said' ? (reason.by === speaker ? say.VOTE_CHECKED : say.VOTE_SEER)
    : reason.kind === 'gut' ? (said.includes(speaker) ? say.VOTE_AGAIN_GUT : say.NAMED_GUT)
    : reason.kind === 'crowd' ? (allies.length > 1 ? say.VOTE_CROWD : facts)
    : scene.again(reason, target).point
  const vague = why === say.VOTE_CROWD

  if (ballot === 'brief') {
    const last = scene.today.at(-1)?.intent
    const follows = isPlain && last?.type === 'vote' && last.target === target
    const usual = follows ? [say.VOTE_ECHO] : isPlain && stands && said.includes(speaker) ? [say.VOTE_AS_SAID, heads] : [heads]
    return [...usual, ...(isPlain ? [scene.evening.vote] : [])].map((lines) => ({ parts: [lines], extra: [], vars, mood, sided: follows || change !== null, vague: true }))
  }
  if (ballot === 'face') {
    const you = scene.vars({ ...base, t: voice.you })
    const plan = (parts: Plan['parts'], isVague = vague): Plan => ({ parts, extra: [], vars: you, mood: null, direct: true, vague: isVague })
    if (betrays) return [plan([say.VOTE_FRIEND_FACE, why])]
    if (rng() < CURT) return [plan([say.VOTE_FACE.bare], true)]
    // One "but" is enough.
    const smooth = why.filter((phrase) => !phrase.includes('แต่') && !phrase.startsWith('ก็'))
    return [plan([say.VOTE_FACE.lead, why]), ...(smooth.length > 0 ? [plan([say.VOTE_FACE.but, smooth])] : [])]
  }
  // Nobody nods along and then says they have thought again.
  const told: Plan = { parts: [heads, clear(why)], vars, mood, vague, sided: change !== null }
  /** The same in the words of the evening. There is no wavering over what somebody saw. */
  const mixed = (plan: Plan): Plan[] => (!isPlain || reason.kind === 'seer_said' ? [plan] : [plan, { ...plan, parts: [scene.evening.vote, ...plan.parts.slice(1)] }])
  /** What they did comes first now and then, and the vote follows from it. */
  const first = isPlain ? concluding(why, { ...vars, t: T }, mood) : []
  const talkedOut: Plan[] = allies.length > 1 && reason.kind !== 'gut' ? [{ ...told, parts: [heads, say.VOTE_TALKED_OUT], vague: true }] : []
  const followed: Plan[] = said.length > 0 && ally !== undefined && reason.kind !== 'seer_said' ? mixed({ parts: [heads, say.VOTE_ALLY], vars: { ...vars, ally: scene.name(ally) }, mood: null, sided: true, vague: true }) : []
  // A worn point is not said in full again while there is a shorter way to stand with it.
  if (isWorn && followed.length > 0) return [...followed, ...talkedOut]
  return [...mixed(told), ...first, ...followed, ...talkedOut]
}

/** A charge that names whom it is about, and the vote that follows from it. */
function concluding(why: say.Phrases, vars: Vars, mood: Mood | null): Plan[] {
  const charges = why.filter((phrase) => phrase.includes('{t}') && !isQuestion(phrase))
  const isAlone = (phrase: string) => !/\{(x|y)\}/.test(phrase)
  const plan = (facts: say.Phrases, close: say.Phrases): Plan[] => (facts.length === 0 ? [] : [{ parts: [facts, close], extra: [], vars, mood }])
  return [...plan(charges.filter(isAlone), say.VOTE_CLOSE.plain), ...plan(charges.filter((phrase) => !isAlone(phrase)), say.VOTE_CLOSE.named)]
}

function reporting({ night, target, isWolf, rival }: Extract<SpeechIntent, { type: 'claim_result' }>, scene: Scene): Plan[] {
  const { speaker, day, heard, gone } = scene.context
  const vars = scene.vars({
    T: scene.name(target),
    night: nightWord(night, day),
    result: isWolf ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า',
    x: rival === undefined ? '' : scene.name(rival),
  })
  const hasReported = heard.some((h) => h.speaker === speaker && h.intent.type === 'claim_result')
  const turned = rival !== undefined && !scene.hasClaimed('seer') && heard.some((h) => h.speaker === speaker && reliesOn(h.intent, rival))
  const intro = turned ? (gone.includes(rival) ? say.CLAIM_OUTLIVED : say.CLAIM_TURNED) : rival !== undefined ? (gone.includes(rival) ? say.CLAIM_AFTER : say.CLAIM_RIVAL) : hasReported ? say.CLAIM_MORE : scene.hasClaimed('seer') ? say.CLAIM_FIRST : say.CLAIM_SEER
  return [{ parts: [intro, say.RESULT], vars, mood: null }]
}

function crediting(seer: PlayerId, wolf: PlayerId, scene: Scene): Plan[] {
  const { speaker, heard, died } = scene.context
  const vars = scene.vars({ T: scene.name(seer), x: scene.name(wolf) })
  const claimed = heldRoles(heard).get(seer)?.since ?? Infinity
  const against = (who: PlayerId) =>
    heard.some(({ speaker: by, intent }, i) => by === who && ((intent.type === 'dispute' && intent.target === seer && intent.role === 'seer') || (intent.type === 'side' && intent.against === seer && claimed < i) || (intent.type === 'vote' && intent.target === seer)))
  if (against(speaker) && scene.hasNamed(seer)) {
    const last = scene.today.at(-1)
    const isSecond = last?.intent.type === 'credit' && last.speaker !== speaker && against(last.speaker)
    return [{ parts: [isSecond ? say.ADMIT_TOO : say.ADMIT], vars, mood: null, sided: isSecond, grave: true }]
  }
  const rival = heldRoles(heard).get(wolf)?.role === 'seer'
  const lines = [...say.CREDIT, ...(rival ? say.CREDIT_RIVAL : []), ...(died === seer ? say.CREDIT_DEAD : [])]
  const opposed = heard.some((h) => h.speaker !== wolf && h.speaker !== speaker && against(h.speaker))
  return [{ parts: [lines], extra: opposed ? say.CREDIT_NEXT : [], vars, mood: null }]
}

/** What there is to say about the line before, for someone who has nothing of their own. */
function commentOn(line: Heard, scene: Scene): say.Comment | null {
  const { speaker, intent } = line
  if (speaker === scene.context.speaker || peopleIn(intent).includes(scene.context.speaker)) return null
  switch (intent.type) {
    case 'accuse':
    case 'press':
      return 'charge'
    case 'question':
    case 'side':
      return intent.type
    case 'deny': {
      if (intent.accuser === null) return 'unprompted'
      const asked = scene.attack(intent.accuser, speaker)?.intent
      return intent.slip ? 'slip' : asked?.type === 'question' && asked.reason.kind === 'gut' ? 'unsure' : 'answer'
    }
    case 'remark':
      return intent.note ? 'counting' : line.day === 0 ? 'small_talk' : scene.invited() ? 'inviting' : 'musing'
    default:
      return COMMENTS[intent.type] ?? newsIn(intent)
  }
}
const COMMENTS: Readonly<Partial<Record<SpeechIntent['type'], say.Comment>>> = {
  defend: 'support', dispute: 'doubt', contest: 'claim_clash', mourn: 'grief', warn: 'warning', accept: 'letting_go', credit: 'credit', plead: 'plea', refuse: 'refusal', vote: 'ballot', bequeath: 'foreboding',
}

/** What kind of news a line brings, if any, as far as it calls for words of its own. */
function newsIn(intent: SpeechIntent): Exclude<say.News, 'outburst'> | null {
  switch (intent.type) {
    case 'claim_role':
      return intent.role === 'villager' ? 'backed_down' : 'role'
    case 'claim_result':
      return 'result'
    case 'claim_guard':
    case 'set_right':
      return 'save'
    case 'threaten':
      return 'threat'
    case 'withhold':
      return 'withheld'
    case 'spring':
    case 'unmask':
      return 'sprung'
    default:
      return intent.type === 'deny' && intent.slip ? 'slip' : null
  }
}

/** A gasp or a tease in one's own words, or in those of the evening. */
function throwingIn({ what, to }: Extract<SpeechIntent, { type: 'react' }>, scene: Scene): Plan[] {
  const { heard, died } = scene.context
  const own = reactionsOf(scene.context.speaker)
  const last = heard.at(-1)
  const about = to ?? died
  const vars = scene.vars(what === 'news' && last ? scene.cast(last) : { T: about === null ? '' : scene.name(about) })
  const plan = (lines: say.Phrases): Plan => ({ parts: [lines], vars, mood: null, grave: what === 'died' })
  if (what === 'news' && last?.intent.type === 'claim_guard' && last.intent.target === scene.context.speaker || (what === 'news' && last?.intent.type === 'set_right' && last.intent.real === scene.context.speaker)) return [{ ...plan(say.SAVED_ME), vars: scene.vars({ T: scene.name(last!.speaker) }) }]
  // An inspection may be of someone long gone, who has nothing to fear or hope from it, and nobody is thanked for looking after themselves.
  const isMoot = (last?.intent.type === 'claim_result' && scene.context.gone.includes(last.intent.target)) || (last?.intent.type === 'claim_guard' && last.intent.target === last.speaker)
  const shocks = what === 'news' && last && !isMoot ? own.news[shockOf(last.intent)] : []
  const mine = what === 'news' ? [...shocks, ...own.gasp] : own[what]
  return [plan(shocks.length > 0 ? shocks : mine), plan(mine), plan(scene.evening.react[what])]
}

/** What there is to gasp at. */
function shockOf(intent: SpeechIntent): Shock {
  if (intent.type === 'claim_result') return intent.isWolf ? 'wolf' : 'cleared'
  const news = newsIn(intent)
  return news === null || news === 'result' ? 'outburst' : news
}

function remarking({ note }: Extract<SpeechIntent, { type: 'remark' }>, scene: Scene): Plan[] {
  const { speaker, living, wolves, day } = scene.context
  /** With somebody claiming to be the seer already, nobody is left to call forward. */
  const isSeerOut = [...heldRoles(scene.context.heard).values()].some(({ role }) => role === 'seer')
  if (note) return [{ parts: [isSeerOut ? say.WORKED_OUT[note].filter((phrase) => !phrase.includes('เปิดตัว')) : say.WORKED_OUT[note]], vars: scene.vars({ n: ` ${living} `, w: ` ${wolves} ` }), mood: 'point' }]
  if (scene.today.slice(-4).some((h) => h.speaker !== speaker && h.intent.type === 'snap')) return [{ parts: [say.REMARK_SNAP], vars: scene.vars(), mood: null, tied: true }]
  const muse = (lines: readonly string[]): Plan => ({ parts: [lines], vars: scene.vars(), mood: 'muse' })
  const last = scene.today.at(-1)
  const comment = last ? commentOn(last, scene) : null
  /** Whoever has picked a side does not say that they have not. */
  const isTaken = scene.today.some((h) => h.speaker === speaker && h.intent.type === 'side')
  const fitting = (lines: say.Phrases): say.Phrases => (isTaken ? lines.filter((phrase) => !/เข้าข้าง|เลือกข้าง/.test(phrase)) : lines)
  const reaction: Plan[] = last && comment ? [{ parts: [fitting(say.REMARK_ON[comment])], vars: scene.vars(scene.cast(last)), mood: null, tied: true }] : []
  // Nobody changes the subject on someone in mourning.
  if (comment === 'grief') return reaction
  // Nor does anyone muse about the weather while the table is still reeling.
  if (last && isNews(last.intent) && reaction.length > 0 && !scene.heated) return [...reaction, ...reaction, ...reaction, { parts: [scene.evening.comment], vars: scene.vars(scene.cast(last)), mood: null, tied: true }]
  /** A vote has shown whose inspections were right, so nobody wonders who the real seer is. */
  const settled = scene.context.heard.some(({ speaker: by, intent }) => intent.type === 'claim_result' && scene.stillClaims(by, 'seer') && intent.isWolf && scene.context.caught.includes(intent.target))
  const fight = scene.today.findLast((h) => h.intent.type === 'contest' && !(h.intent.role === 'seer' && settled))
  if (fight?.intent.type === 'contest' && fight.speaker !== speaker && fight.intent.target !== speaker) {
    const role = scene.sharedRole(fight.speaker, fight.intent.target)
    // Whoever has picked one of them no longer wonders.
    const rivals = [fight.speaker, fight.intent.target]
    const hasPicked = scene.today.some(({ speaker: by, intent }) => by === speaker && ((intent.type === 'side' && rivals.includes(intent.with)) || ((intent.type === 'side' || intent.type === 'dispute') && rivals.some((id) => strikes(intent, id)))))
    const held = heldRoles(scene.context.heard).get(fight.speaker)?.role
    if (role && !hasPicked && held && scene.roleVoices(held).length < 2) return [...reaction, { parts: [say.REMARK_ROLES], vars: scene.vars({ role }), mood: 'muse' }]
  }
  const { evening } = scene
  // What the evening adds is about whoever spoke last too, though not about anything they said.
  const passing: Plan[] = reaction.length > 0 && last ? [{ parts: [evening.comment], vars: scene.vars(scene.cast(last)), mood: null, tied: true }] : []
  if (day === 0) return [...reaction, ...reaction, ...passing, muse(say.CHAT), muse(evening.chat)]
  if (scene.heated) return [{ ...muse(scene.voice.hot.remark), mood: null }, ...scene.clock().map((plan) => ({ ...plan, once: true }))]
  const [own, usual] = [fitting(scene.voice.own.remark), fitting(say.REMARK)]
  const missing = scene.clock().map((plan): Plan => ({ ...plan, once: true }))
  if (reaction.length > 0) return [...reaction, ...reaction, ...reaction, ...reaction, ...passing, ...passing, ...missing, ...missing, ...missing, ...missing, muse(evening.idle), muse([...own, ...usual]), { ...muse(say.REMARK_BRIEF), extra: [], mood: null }]
  const early = scene.today.length < 4 ? say.REMARK_EARLY : []
  const first = day === 1 ? say.REMARK_FIRST_DAY : []
  return [muse(own), muse(usual), muse(evening.idle), ...missing, ...missing, ...missing, ...(first.length > 0 ? [{ ...muse(first), mood: null }] : []), ...(early.length > 0 ? [{ ...muse(early), mood: null, manner: { kind: 'inviting' } as const }] : [])]
}

/** What a line that leaves the last one for something else may start with. */
function bridgesTo(intent: SpeechIntent, scene: Scene): Bridge[] {
  const { before, bridging, heated, context } = scene
  // The same question to someone else needs no other word, and a passing remark is about the last line anyway.
  const follows = intent.type === 'remark' ? !intent.note && context.day > 0 : intent.type === 'question' && intent.reason.kind === 'gut' && scene.justAsked(intent.target) !== null
  // Whoever takes a hint for themself is answering it.
  if (!before || !bridging || follows || (before.intent.type === 'withhold' && intent.type === 'deny')) return []
  const news = before.speaker === context.speaker ? null : before.intent.type === 'snap' ? 'outburst' : newsIn(before.intent)
  const leaves = news !== null || peopleIn(before.intent).length > 0
  if (heated && intent.type === 'deny' && intent.accuser !== null) return intent.also?.length ? [] : [{ options: say.LATE_ANSWER.heated, calls: true, needed: true }]
  if (heated) return leaves ? [{ options: say.LEAD_IN.heated, needed: true }] : []
  const T: Vars = 'target' in intent ? { T: scene.name(intent.target) } : {}
  // Whoever is named next to an inspection would seem to be part of it.
  return news && intent.type !== 'claim_result' ? [{ options: say.PASS_OVER[news], vars: scene.cast(before), needed: true }] : waysTo(intent, scene, leaves).map((bridge) => ({ ...bridge, vars: { ...T, ...bridge.vars } }))
}

/** The same, apart from any news in between. `leaves` tells whether the last line was about anything at all. */
function waysTo(intent: SpeechIntent, scene: Scene, leaves: boolean): Bridge[] {
  const { speaker } = scene.context
  // Nobody waves away someone's grief.
  const fresh = [...say.NEW.any, ...(leaves && scene.before?.intent.type !== 'mourn' ? say.NEW.leaving : [])]
  const old = [...(leaves ? say.BACK.matter : []), ...say.BACK.on]
  switch (intent.type) {
    case 'deny': {
      const { accuser, also = [] } = intent
      if (accuser === null) return []
      if (also.length > 0) return [{ options: also.length > 1 ? say.LATE_ANSWER.all : say.LATE_ANSWER.two, calls: true, needed: true }]
      const attack = scene.attack(accuser, speaker)?.intent
      // "What you asked just now" is only true of something put to the speaker today.
      const isToday = scene.today.some((h) => h.speaker === accuser && strikes(h.intent, speaker))
      const how = !isToday || attack === undefined || attack.type === 'snap' ? [] : say.LATE_ANSWER[attack.type === 'question' ? 'asked' : attack.type === 'press' ? 'pressed' : 'said']
      // By now nobody remembers what it was about.
      const charge = attack && 'reason' in attack && attack.type !== 'question' ? scene.charge(attack.reason) : null
      return [...(charge ? [{ options: say.LATE_ANSWER.charge, vars: charge, calls: true, needed: true }] : []), { options: [...say.LATE_ANSWER.any, ...how], calls: true, needed: true }]
    }
    case 'claim_role':
    case 'claim_result':
    case 'claim_guard':
    case 'threaten': {
      const known = scene.context.heard.some((h) => h.speaker === speaker && h.intent.type === intent.type)
      const attackers = new Set(scene.today.flatMap((h) => (strikes(h.intent, speaker) && !isMild(h.intent) ? [h.speaker] : [])))
      return [{ options: attackers.size > 1 && !known ? say.LEAD_IN.cornered : say.LEAD_IN.claim }]
    }
    case 'accept':
    case 'plead':
    case 'refuse':
    case 'mourn':
    case 'credit':
      return [{ options: say.LEAD_IN[intent.type] }]
    case 'side': {
      const { with: friend, against } = intent
      const argued = scene.today.some((h) => (h.speaker === friend && peopleIn(h.intent).includes(against)) || (h.speaker === against && peopleIn(h.intent).includes(friend)))
      return [{ options: argued ? [...say.LEAD_IN.side, ...old] : fresh }]
    }
    case 'remark':
      return [{ options: intent.note ? say.LEAD_IN.counting : fresh }]
    case 'accuse':
      if (intent.answers !== undefined) return [{ options: [...say.LATE_ANSWER.any, ...say.LATE_ANSWER.asked], calls: true, needed: true }]
      if (!scene.provokedBy(intent.target)) return waysToSomeone(intent, scene, fresh, old)
      return [{ options: [...say.LATE_RETORT.any, ...(scene.attack(intent.target, speaker)?.intent.type === 'question' ? [] : say.LATE_RETORT.said)], needed: true }]
    case 'question':
    case 'press':
    case 'defend':
    case 'dispute':
    case 'contest':
    case 'warn':
      return waysToSomeone(intent, scene, fresh, old)
    default:
      return []
  }
}

type AboutSomeone = Extract<SpeechIntent, { type: 'accuse' | 'question' | 'press' | 'defend' | 'dispute' | 'contest' | 'warn' }>
/** Back to someone the table has talked about today, or on to someone it has not. `fresh` and `old` fit any subject of either kind. */
function waysToSomeone(intent: AboutSomeone, scene: Scene, fresh: say.Phrases, old: say.Phrases): Bridge[] {
  const { type, target } = intent
  // Asking what someone thinks goes back to nothing that was said about them.
  if (isMild(intent)) return [{ options: [...fresh, ...say.NEW.named, ...say.NEW.toThem] }]
  const leading = (options: say.Phrases): Bridge[] =>
    type === 'defend' ? [{ options: say.LEAD_IN.defend }, { options }] : [{ options: type === 'dispute' || type === 'contest' ? [...say.LEAD_IN.role, ...options] : options }]
  switch (scene.trodden(intent)) {
    case 'point':
      return leading([...old, ...(type === 'defend' || type === 'warn' ? [] : say.BACK.nagging), ...say.BACK.about])
    case 'person':
      return leading([...(scene.standsAgainst(target) ? say.BACK.person : []), ...say.BACK.about, ...say.NEW.any])
    case null: {
      const options = [...fresh, ...say.NEW.named, ...(type === 'question' ? say.NEW.toThem : [])]
      if (type !== 'accuse') return leading(options)
      const another = scene.before !== null && standOf(scene.before.intent).against.length > 0 ? say.NEW.another : []
      return [{ options: [...options, ...another], behind: say.NEW.behind }]
    }
  }
}

/** What someone may say about an old score with whoever a line is for: before they start on them once more, or because that one has just done so. */
function oldScores(intent: SpeechIntent, scene: Scene): Bridge[] {
  const other = intent.type === 'deny' ? (intent.also?.length || intent.slip || intent.clearedBy !== undefined ? null : intent.accuser) : (intent.type === 'accuse' && intent.answers === undefined && !intent.betrays) || intent.type === 'question' ? intent.target : null
  const clash = other === null ? null : scene.oldScoreWith(other)
  if (other === null || clash === null) return []
  // An inspection is news, whatever lies between them.
  if ('reason' in intent && intent.reason.kind === 'seer_said') return []
  const { speaker, day, heard } = scene.context
  const wasHit = heard.some((h) => h.day === clash.day && h.speaker === other && strikes(h.intent, speaker) && !isMild(h.intent))
  const when = clash.day === day - 1 ? 'yesterday' : 'again'
  // Once someone else has spoken in between, they still have to be called.
  if (scene.provokedBy(other)) return wasHit ? [{ options: say.OLD_SCORES.back[when], calls: scene.isAddressedBy(other), recalls: true }] : []
  // Whoever takes up what somebody has just said is not going back to anything older.
  if ((intent.type !== 'accuse' && intent.type !== 'question') || scene.trodden(intent) === 'point') return []
  if (scene.today.some((h) => (h.speaker === speaker && strikes(h.intent, other)) || (h.speaker === other && strikes(h.intent, speaker)))) return []
  const what = clash.how === 'caught' ? say.OLD_SCORES[clash.by === speaker ? 'caughtThem' : 'caughtMe'] : clash.how === 'seen_through' ? [] : say.OLD_SCORES[clash.how]
  return [{ options: [...(when === 'yesterday' ? say.OLD_SCORES.yesterday : []), ...say.OLD_SCORES.again, ...what], vars: { T: scene.name(other), on: dayWord(clash.day, day, scene.rng) }, recalls: true }]
}

/** What someone may say about yesterday before a line that has reason to bring it up. */
function recallsFor(intent: SpeechIntent, scene: Scene): Bridge[] {
  const old = oldScores(intent, scene)
  if (old.length > 0 || !scene.recalling) return old
  const recall = (options: say.Phrases, vars: Vars = {}): Bridge[] => [{ options, vars, recalls: true }]
  if (intent.type === 'side' || (intent.type === 'defend' && intent.reason.kind === 'gut')) return scene.fellOutWith(intent.type === 'side' ? intent.with : intent.target) ? recall(say.YESTERDAY.quarrelled, { T: scene.name(intent.type === 'side' ? intent.with : intent.target) }) : []
  if (intent.type !== 'accuse' && intent.type !== 'vote') return []
  const { target } = intent
  // Nobody has been after anyone since yesterday over what only came out today.
  if (intent.reason.kind === 'victim_suspected' || intent.reason.kind === 'victim_voted' || intent.reason.kind === 'convinced' || intent.reason.kind === 'left_word' || intent.reason.kind === 'seer_said') return []
  // Hitting back is about what was just said.
  if (intent.type === 'accuse' && scene.provokedBy(target)) return []
  if (scene.today.some((h) => h.speaker === scene.context.speaker && strikes(h.intent, target))) return []
  const before = scene.heldYesterday(target)
  if (before) return recall(say.YESTERDAY[before], { T: scene.name(target) })
  const lost = scene.misjudged()
  const isMourned = lost !== null && scene.context.heard.some((h) => h.speaker === scene.context.speaker && h.intent.type === 'mourn' && h.intent.target === lost)
  return lost === null ? [] : recall(scene.context.personality.boldness > 0.6 && !isMourned ? say.YESTERDAY.shrug : say.YESTERDAY.regret, { E: scene.name(lost) })
}

/** Whom a line speaks for, and whom against. Asking what someone thinks, or shouting at them, is neither. */
function standOf(intent: SpeechIntent): { readonly for: readonly PlayerId[]; readonly against: readonly PlayerId[] } {
  const backed = intent.type === 'defend' || intent.type === 'accept' || intent.type === 'credit' || (intent.type === 'claim_result' && !intent.isWolf) ? [intent.target] : intent.type === 'side' ? [intent.with] : []
  return { for: backed, against: isMild(intent) || intent.type === 'snap' || intent.type === 'threaten' ? [] : struckBy(intent) }
}

/** Asking somebody something, or doubting their role, is not yet going after them. */
const ACCUSES: readonly SpeechIntent['type'][] = ['accuse', 'press', 'side', 'claim_result', 'vote']
/** Whether a line says anything for or against anyone. */
const takesSides = (intent: SpeechIntent): boolean => (struckBy(intent).length > 0 && !isMild(intent)) || intent.type === 'defend' || intent.type === 'accept' || intent.type === 'credit'

/** These say what the speaker thinks of someone. */
const OPINIONS: readonly SpeechIntent['type'][] = ['accuse', 'question', 'press', 'dispute', 'contest', 'side', 'defend', 'credit', 'vote']

/** Whether a line goes along with the one before it, or against it. Null when it talks to that speaker, or the two are not about the same person. */
function earFor(intent: SpeechIntent, scene: Scene): 'agree' | 'against' | null {
  const last = scene.today.at(-1)
  const { speaker } = scene.context
  if (!last || last.speaker === speaker || !OPINIONS.includes(intent.type) || (intent.type === 'accuse' && intent.answers !== undefined) || linkOf(last, { speaker, intent }) !== 'same') return null
  const [then, now] = [standOf(last.intent), standOf(intent)]
  const meet = (a: readonly PlayerId[], b: readonly PlayerId[]) => a.some((id) => b.includes(id))
  const [along, across] = [meet(then.for, now.for) || meet(then.against, now.against), meet(then.for, now.against) || meet(then.against, now.for)]
  if (along === across) return null
  // A vote speaks for itself. At most it falls in with the last one.
  if (intent.type === 'vote' && (across || intent.from !== null || intent.betrays)) return null
  return along ? 'agree' : 'against'
}

function plansFor(intent: SpeechIntent, context: SpeechContext, rng: Rng, heated: boolean, minutes: Minutes, evening: Evening): Plan[] {
  const scene = new Scene(intent, context, rng, heated, minutes, evening)
  const old = oldScores(intent, scene)
  const bridges = old.length > 0 ? old : bridgesTo(intent, scene)
  const plans = wordingsOf(intent, scene).filter((plan) => !plan.unnamed || bridges.length > 0)
  if (old.length > 0 && intent.type === 'deny' && intent.accuser !== null && scene.isAddressedBy(intent.accuser)) plans.push({ parts: [say.OLD_SCORES.back.brief], extra: [], vars: scene.vars(), mood: null, direct: true, tied: true, vague: true, recalls: true, manner: { kind: 'evasive' } })
  if (bridges.length > 0) return plans.map((plan) => (plan.tied ? plan : { ...plan, bridges }))
  const memories = recallsFor(intent, scene)
  if (memories.length > 0) return plans.map((plan) => ({ ...plan, bridges: memories, grave: memories.some(({ options }) => options === say.YESTERDAY.regret) }))
  if (scene.recalling && plans.some(({ ally }) => ally !== undefined && scene.fellOutWith(ally))) {
    return plans.map((plan) => (plan.ally === undefined ? plan : { ...plan, bridges: [{ options: say.YESTERDAY.quarrelled, recalls: true }] }))
  }
  const clock = scene.timeLeft()
  if (clock.length > 0 && (intent.type === 'vote' || intent.type === 'side') && rng() < CLOCK) {
    const { parts, vars } = pick(rng, clock)
    return plans.map((plan) => ({ ...plan, mood: null, lead: { options: parts[0]!, vars } }))
  }
  const ear = earFor(intent, scene)
  const nodding = ear ? plans.map((plan) => (plan.sided || plan.direct ? plan : { ...plan, mood: ear })) : plans
  return heated || MATTER_OF_FACT.includes(intent.type) || ('reason' in intent && GRIM.includes(intent.reason.kind)) ? nodding : nodding.map((plan) => ({ ...plan, extra: plan.extra ?? evening.tail[intent.type === 'deny' ? 'reply' : 'view'] }))
}
/** Nor over these, whatever the line. */
const GRIM: readonly Reason['kind'][] = ['seer_said', 'victim_suspected', 'victim_voted', 'asked_victim', 'blurted_wolf', 'claimed_cub', 'betrayed_me']
/** Nobody trails off with a mood after these. */
const MATTER_OF_FACT: readonly SpeechIntent['type'][] = ['introduce', 'claim_role', 'claim_result', 'claim_guard', 'threaten', 'withhold', 'float', 'bequeath', 'spring', 'unmask', 'set_right', 'snap', 'mourn', 'react', 'plead', 'refuse', 'credit', 'contest', 'question', 'press', 'vote', 'remark', 'defend', 'side', 'accept']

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
      const about = intent.role === null ? [say.AM_HIDING] : intent.role === 'villager' ? [say.AM_VILLAGER, say.AM_VILLAGER, scene.evening.villager] : [say.AM_SPECIAL]
      // Two people who put it the same way would sound like an echo.
      return about.flatMap((lines) => plain([scene.voice.own.hello, lines], { T: context.names[context.speaker]!, role: intent.role === null ? '' : say.ROLE_NAME[intent.role] })).map((plan) => ({ ...plan, once: true }))
    }
    case 'claim_result':
      return reporting(intent, scene)
    case 'remark':
      return remarking(intent, scene)
    case 'accept':
      return accepting(intent.target, scene)
    case 'side': {
      const role = scene.sharedRole(intent.with, intent.against)
      // Someone is only right about what they have just said.
      const isRight = scene.spokeJustNow(intent.with) && !scene.isUnderFire()
      const [full, brief] = [role ? say.SIDE_ROLE : say.SIDE, isRight ? say.SIDE_BRIEF : say.SIDE_BRIEF.filter((phrase) => !phrase.includes('พูดถูก'))].map((lines) => plain([lines], { w: scene.name(intent.with), a: scene.name(intent.against), role: role ?? '' })[0]!)
      return [full!, full!, { ...brief!, extra: [] }]
    }
    case 'snap': {
      const { blurt, target } = intent
      const slip = blurt === null ? say.SNAP_AT : blurt === 'wolf' ? say.SNAP_WOLF : scene.hasClaimed(blurt) ? say.SNAP_ROLE_AGAIN : say.SNAP_ROLE
      return plain([scene.voice.hot.snap, slip], { T: scene.name(target), role: blurt === null || blurt === 'wolf' ? '' : say.ROLE_NAME[blurt] })
    }
    case 'contest': {
      const mine = heldRoles(context.heard).get(speaker)
      const crossed = context.heard.some((h) => h.speaker === speaker && h.intent.type === 'contest' && h.intent.target === intent.target)
      const lines = mine?.role !== intent.role ? say.CONTEST : [...say.CONTEST_AGAIN, ...(crossed ? say.CONTEST_TIRED : []), ...(scene.order(speaker, intent.target) === 'first' ? say.CONTEST_FIRST : say.CONTEST_LATER)]
      // Being voted out is what a jester wants.
      const fair = intent.role === 'jester' ? lines.filter((phrase) => !phrase.includes('โดนโหวต')) : lines
      return plain([fair], { T: scene.name(intent.target), role: say.ROLE_NAME[intent.role] })
    }
    case 'dispute': {
      const rival = intent.role === 'seer' && heldRoles(context.heard).get(speaker)?.role === 'seer'
      const lines = rival ? say.DISPUTE_RIVAL : intent.role === 'cub' ? say.DISPUTE_CUB : intent.role === 'jester' ? [...say.DISPUTE_JESTER, ...say.DISPUTE] : say.DISPUTE
      return plain([lines], { T: scene.name(intent.target), role: say.ROLE_NAME[intent.role] })
    }
    case 'credit':
      return crediting(intent.target, intent.wolf, scene)
    case 'withhold':
      return plain([say.WITHHOLD])
    case 'set_right':
      return plain([say.SET_RIGHT], { night: nightWord(intent.night, day), x: scene.name(intent.said), y: intent.real === speaker ? 'ตัวเอง' : scene.name(intent.real) })
    case 'unmask':
      return plain([say.UNMASK], { T: scene.name(intent.target), x: scene.name(intent.said), y: intent.real === speaker ? 'ตัวเอง' : scene.name(intent.real) })
    case 'float':
      return plain([say.FLOAT], { T: scene.name(intent.target) })
    case 'bequeath':
      return plain([say.BEQUEATH], { T: scene.name(intent.target) })
    case 'spring': {
      const pusher = pusherOf(scene.today, intent.target, day)
      if (pusher !== null) return plain([intent.about === null ? say.PUSHED.spring : say.PUSHED.floated], { T: scene.name(intent.target), p: scene.name(pusher), x: intent.about === null ? '' : scene.name(intent.about) })
      if (intent.about !== null) return plain([say.SPRING.floated], { T: scene.name(intent.target), x: scene.name(intent.about) })
      return plain([scene.today.some((h) => h.speaker === intent.target && h.intent.type === 'deny' && h.intent.accuser === null) ? [...say.SPRING.any, ...say.SPRING.denied] : say.SPRING.any], { T: scene.name(intent.target) })
    }
    case 'warn':
      return plain([scene.isJester(intent.target) ? [...say.WARN_CLAIMED, ...say.WARN_CLAIMED, ...say.WARN.filter((phrase) => !/อาจ|ดูอยาก/.test(phrase))] : say.WARN], { T: scene.name(intent.target) })
    case 'plead':
      return plain([scene.hasSpokenLately(intent.target) ? say.PLEAD.filter((phrase) => !phrase.includes('เงียบ')) : say.PLEAD], { T: scene.name(intent.target) }).map((plan) => ({ ...plan, direct: true }))
    case 'refuse':
      return plain([say.REFUSE], { T: scene.name(intent.target) }).map((plan) => ({ ...plan, direct: true }))
    case 'mourn': {
      const guilty = intent.how === 'innocent' && context.heard.some((h) => h.speaker === speaker && h.day === day - 1 && takesSides(h.intent) && strikes(h.intent, intent.target))
      const vindicated = intent.how === 'innocent' && !guilty && scene.hasTrusted(intent.target)
      return plain([guilty ? say.MOURN.guilty : vindicated ? [...say.MOURN.innocent, ...say.MOURN.vindicated] : intent.how === 'wolf' && scene.hasTrusted(intent.target) ? say.MOURN.trusted : say.MOURN[intent.how]], { T: scene.name(intent.target) }).map((plan) => ({ ...plan, grave: true }))
    }
    case 'claim_role':
      if (intent.role === 'villager') return plain([say.BACK_DOWN])
      return plain([intent.role === 'jester' ? say.CLAIM_JESTER : scene.hasClaimed(intent.role) ? say.CLAIM_ROLE_AGAIN : say.CLAIM_ROLE], { role: say.ROLE_NAME[intent.role] })
    case 'react':
      return throwingIn(intent, scene)
    case 'debunk':
      return plain([intent.whom === speaker ? say.DEBUNK.mine : say.DEBUNK.theirs], { x: scene.name(intent.by), T: scene.name(intent.whom) })
    case 'threaten':
      return plain([say.THREATEN], { T: scene.name(intent.target) })
    case 'claim_guard':
      if (intent.exposes !== undefined) return [{ parts: [say.TAKES_IT_BACK], extra: [], vars: scene.vars({ night: nightWord(intent.night, day), T: intent.target === speaker ? 'ตัวเอง' : scene.name(intent.target), x: scene.name(intent.exposes) }), mood: null }]
      return plain([scene.hasClaimed('bodyguard') ? say.CLAIM_GUARD_AGAIN : say.CLAIM_GUARD], { night: nightWord(intent.night, day), T: intent.target === speaker ? 'ตัวเอง' : scene.name(intent.target) })
  }
}

/*
 * Keeping to what has been said. The brain sees to it that a charge is true. These see to it that the
 * words are as well, and that nobody answers something else than what they heard.
 */

/** Leaves out what only fits another history: having suspected them all along, or a question they have answered before it was asked. */
function toTheFacts(phrases: say.Phrases, { kind }: Reason, target: PlayerId, scene: Scene): say.Phrases {
  if (kind === 'crowd' && !scene.hasNamed(target)) return phrases.filter((phrase) => !phrase.startsWith('ไม่ใช่แค่{me}'))
  if (kind === 'same_role' && scene.hasHeard(target, /รอดู/)) return phrases.filter((phrase) => !phrase.includes('ทำไมปล่อยให้'))
  return phrases
}

/** Whoever has given a reason is not asked for one. */
function retortsTo(target: PlayerId, scene: Scene): say.Phrases {
  const attack = scene.attack(target, scene.context.speaker)
  const isGiven = attack !== undefined && 'reason' in attack.intent && attack.intent.reason.kind !== 'gut' && scene.gaveReason(attack)
  return isGiven ? say.RETORT_ACCUSED.filter((phrase) => !/เหตุผล|อยู่ๆ/.test(phrase)) : say.RETORT_ACCUSED
}

/** Attacks from this many lines and up have been going on for a while. */
const NOT_SUDDEN = 2
/** Nobody is surprised at what has been going on all day, or asks for the reason they have just heard. */
function isOutOfPlace(phrase: string, scene: Scene): boolean {
  if (/อยู่ดีๆ/.test(phrase)) return scene.today.filter((h) => strikes(h.intent, scene.context.speaker) && !isMild(h.intent)).length > NOT_SUDDEN
  if (!/เหตุผล(เป็นข้อๆ )?(หน่อย|ล่ะ)|หลักฐาน(บ้าง)?ล่ะ/.test(phrase)) return false
  const attack = scene.today.findLast((h) => strikes(h.intent, scene.context.speaker))
  return attack !== undefined && 'reason' in attack.intent && attack.intent.reason.kind !== 'gut' && scene.gaveReason(attack)
}

/** "We" is no slip from someone who always says it when they mean themself. */
const slipsOf = (slip: Slip, { voice }: Scene): say.Phrases => (slip === 'we' && voice.me === 'เรา' ? say.SLIPS.we.said.filter((phrase) => /พวก|ตกลงกัน/.test(phrase)) : say.SLIPS[slip].said)

/** Answers that owe nothing to the usual ones: those of a self-declared cub, of someone a friend has turned down, and of whoever is asked why they waited. */
function answerApart(accuser: PlayerId, also: readonly PlayerId[], scene: Scene): Plan | null {
  const { speaker, heard, gone } = scene.context
  const who = scene.name(accuser)
  const call = also.length > 0 || (scene.isAddressedBy(accuser) && scene.rng() < 0.6) ? [] : ['{who}']
  const answer = (options: say.Phrases, extra: Vars = {}): Plan => ({ parts: [call, options], extra: [], vars: scene.vars({ who, other: also.length > 0 ? scene.name(also[0]!) : '', ...extra }), mood: null, direct: true, called: call.length > 0 })
  if (scene.isCub()) {
    const sworn = heard.findLast((h) => h.speaker === speaker && h.intent.type === 'threaten')?.intent
    const victim = sworn?.type === 'threaten' && !gone.includes(sworn.target) && sworn.target !== accuser && !also.includes(sworn.target) ? sworn.target : null
    const lines = [...say.CUB_STANDS, ...say.ANSWER.claimed_cub].filter((phrase) => victim !== null || !phrase.includes('{x}'))
    return { ...answer(lines, { x: victim === null ? '' : scene.name(victim) }), manner: { kind: 'evasive' }, tied: true }
  }
  const last = scene.today.findLast((h) => h.speaker === accuser && (strikes(h.intent, speaker) || (h.intent.type === 'refuse' && h.intent.target === speaker)))?.intent
  if (last?.type === 'refuse') return { ...answer(say.TURNED_DOWN), tied: true }
  if (last?.type !== 'question' || last.reason.kind !== 'same_role' || also.length > 0 || !scene.hasHeard(accuser, /ทำไมปล่อยให้/)) return null
  const isHunted = last.reason.role === 'seer' || last.reason.role === 'bodyguard'
  return { ...answer(isHunted ? [...say.WAITED.any, ...say.WAITED.hunted] : say.WAITED.any, { x: scene.name(last.reason.with) }), manner: { kind: 'direct', about: [matterOf(last.reason, accuser)] } }
}

/** What two others have said already needs no saying in full. Null when it is not that yet, or when the speaker was one of them. */
function oneMoreVoice(target: PlayerId, reason: Reason, scene: Scene): Plan | null {
  const others = scene.voicesOver(reason, target)
  if (others.length < 2 || reason.kind === 'gut' || scene.whoSaid(reason, target).includes(scene.context.speaker)) return null
  return { parts: [say.SAME_HERE], extra: [], vars: scene.vars({ T: scene.name(target), ally: scene.name(others.at(-1)!) }), mood: null, sided: true, vague: true }
}

/** A claim is this fresh as long as so many lines have passed since. */
const JUST_CLAIMED = 8
/** Someone has just said that they hold a power, and the speaker takes their word for it. That is what the line is about, not that they look harmless. */
function takesAtTheirWord(target: PlayerId, scene: Scene): Plan | null {
  const { heard, speaker, day } = scene.context
  const at = heard.findLastIndex((h) => h.day === day && h.speaker === target && (claimedIn(h.intent) === 'seer' || claimedIn(h.intent) === 'bodyguard'))
  if (at < 0 || day === 0 || heard.length - at > JUST_CLAIMED || heard.slice(at + 1).some((h) => h.speaker === speaker && peopleIn(h.intent).includes(target))) return null
  return { parts: [say.BELIEVES], vars: scene.vars({ T: scene.name(target), role: say.ROLE_NAME[claimedIn(heard[at]!.intent)!] }), mood: null }
}
