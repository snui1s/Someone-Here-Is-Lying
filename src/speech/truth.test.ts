import { describe, expect, it } from 'vitest'
import { attackedBy, claimedIn, speaksFor, strikes, struckBy } from '../brain/facts.ts'
import { NAMES } from '../engine/game.ts'
import type { PlayerId, SpeechIntent } from '../engine/types.ts'
import * as say from './phrases.ts'
import { spend, type Line } from './recorded.ts'

/* Whatever a line claims about the talk is held against the words the table really heard. */

interface Told extends Line {
  /** The talk before it, without the words thrown in. */
  readonly before: readonly Told[]
}
const GAMES = Array.from({ length: 60 }, (_, i) => {
  const told: Told[] = []
  for (const line of spend(`truth-${i}`, (['easy', 'normal', 'hard'] as const)[i % 3]!).lines) if (line.intent.type !== 'react') told.push({ ...line, before: [...told] })
  return told
})
const LINES = GAMES.flat()

const leaves = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [])
const names = ({ text }: Line, id: PlayerId) => text.includes(NAMES[id]!)
const today = ({ before, context }: Told) => before.filter((line) => line.context.day === context.day)
const by = (lines: readonly Told[], id: PlayerId) => lines.filter((line) => line.context.speaker === id)
const uses = ({ phrases }: Line, ...banks: unknown[]) => leaves(banks).some((phrase) => phrases.includes(phrase))

/** Whoever a phrase of this bank names in the place of `key`. */
function namedIn(line: Line, bank: unknown, key: string): PlayerId[] {
  return leaves(bank).flatMap((phrase) => {
    if (!line.phrases.includes(phrase) || !phrase.includes(`{${key}}`)) return []
    const shape = phrase.replace(/[?.]$/, '').replace(/[()+*]/g, '\\$&').replace(`{${key}}`, `(?:พี่|ป้า)?(${NAMES.join('|')})`).replace(/\{\w+\}/g, '.*?')
    const found = new RegExp(shape).exec(line.text)?.[1]
    return found === undefined ? [] : [NAMES.findIndex((name) => name === found)]
  })
}

/** Asking what someone thinks says nothing against them. */
const isMild = (intent: SpeechIntent) => intent.type === 'question' && ['gut', 'friend', 'misquote', 'choose', 'sounding', 'how_saved'].includes(intent.reason.kind)
const isAgainst = ({ intent }: Line, id: PlayerId) => strikes(intent, id) && !isMild(intent)
const takesSides = ({ intent }: Line) => (struckBy(intent).length > 0 && !isMild(intent)) || ['defend', 'accept', 'credit'].includes(intent.type)
/** Whether the last word of `id` on anyone today is against `target`, by name. */
const isAfter = (line: Told, id: PlayerId, target: PlayerId) => {
  const last = by(today(line), id).findLast(takesSides)
  return last !== undefined && isAgainst(last, target) && names(last, target)
}
/** What spells out what there is against someone. */
const REASONS = [say.NOTICED, say.STORY, say.OUSTED, say.TOOK_MINE, say.TOOK_NAME, say.TOOK_MY_NAME, say.PUSHED, say.ACT_EXPOSED, say.STARTED_IT, say.SEER_SAID, say.I_CHECKED, say.SAME_ROLE, say.SLIPS, say.ASK_SHORT, say.RESULT, say.POINT, say.AGAIN_GUT, say.AGAIN_SEER, say.AGAIN_MINE, say.AGREE_GUT, say.STILL_GUT, say.STILL_SEER, say.STILL_MINE, say.NAMED_GUT, say.VOTE_AGAIN_GUT, say.VOTE_SEER, say.VOTE_CHECKED, Object.values(say.ASK_SHORT).flat().map((phrase) => phrase.replace('{T} ', ''))]
const every = (check: (line: Told) => boolean, claim: (line: Told) => void, atLeast: number) => {
  const claims = LINES.filter(check)
  expect(claims.length).toBeGreaterThanOrEqual(atLeast)
  claims.forEach(claim)
}
/** Whether a line speaks for someone, in whatever way. */
const isFor = ({ intent }: Line, id: PlayerId) => speaksFor(intent, id) || ((intent.type === 'accept' || intent.type === 'credit' || (intent.type === 'claim_result' && !intent.isWolf)) && intent.target === id)
const targetOf = ({ intent }: Line) => ('target' in intent ? intent.target : intent.type === 'side' ? intent.against : null)

describe('what a line says about the talk', () => {
  it('votes along only with someone who is after the same person now, and has said why', () => {
    every((line) => uses(line, say.VOTE_ALLY), (line) => {
      for (const ally of namedIn(line, say.VOTE_ALLY, 'ally')) {
        expect(isAfter(line, ally, targetOf(line)!), line.text).toBe(true)
        expect(by(today(line), ally).some((said) => isAgainst(said, targetOf(line)!) && names(said, targetOf(line)!) && uses(said, REASONS)), `${by(today(line), ally).map((said) => said.text).join(' / ')} → ${line.text}`).toBe(true)
      }
    }, 20)
  })

  it('says it is the same as before only if the speaker was heard to name that very person last, and seldom', () => {
    const same = (line: Told) => line.intent.type === 'vote' && /เหมือนเดิม|คำเดิม|ไม่เปลี่ยน|ยังอยู่ที่|ที่ว่าไว้|บอกไว้แล้ว|อย่างที่บอก|ไม่ย้ายไปไหน|คนเดิม|พูดไว้แล้ว/.test(line.text)
    every(same, (line) => expect(isAfter(line, line.context.speaker, targetOf(line)!), line.text).toBe(true), 10)
    expect(LINES.filter(same).length / LINES.filter(({ intent }) => intent.type === 'vote').length).toBeLessThan(0.12)
  })

  it('calls someone right only while their words are still in the air, and not in place of an answer', () => {
    const banks = [say.AGREE, say.AS_THEY_SAID, say.AGREE_BRIEF, say.AGREE_PLUS, say.SIDE_BRIEF.filter((phrase) => phrase.includes('พูดถูก'))]
    every((line) => line.intent.type !== 'vote' && uses(line, banks), (line) => {
      const last = line.before.at(-1)!
      expect(isAgainst(last, line.context.speaker), `${last.text} → ${line.text}`).toBe(false)
      for (const ally of [...namedIn(line, banks, 'ally'), ...namedIn(line, banks, 'w')]) {
        const near = today(line).slice(-3).filter((said) => said.context.speaker === ally)
        expect(near.length, line.text).toBeGreaterThan(0)
        // Either it follows at once, or it says whom it is about.
        expect(last.context.speaker === ally || (names(line, targetOf(line)!) && near.some((said) => names(said, targetOf(line)!))), `${last.text} → ${line.text}`).toBe(true)
      }
    }, 40)
  })

  it('goes back only to what was talked about, not to an introduction', () => {
    every((line) => uses(line, say.BACK), (line) => {
      const about = targetOf(line)
      const earlier = today(line).filter(({ intent }) => intent.type !== 'introduce')
      expect(earlier.some((said) => about === null || said.context.speaker === about || names(said, about) || strikes(said.intent, about) || speaksFor(said.intent, about)), line.text).toBe(true)
    }, 20)
  })

  it('announces another result only after a first one', () => {
    every((line) => uses(line, say.CLAIM_MORE), (line) => expect(by(line.before, line.context.speaker).some(({ intent }) => intent.type === 'claim_result'), line.text).toBe(true), 10)
  })

  it('blames someone for starting it only if they did', () => {
    const first = (line: Told) => uses(line, say.STARTED_IT) && /(เล่นงาน|หาเรื่อง|มาว่า)(ผม|หนู|ฉัน|เรา|พี่|ป้า)ก่อน/.test(line.text)
    every(first, (line) => {
      const { speaker } = line.context
      const quarrel = line.before.find((said) => (said.context.speaker === speaker && isAgainst(said, targetOf(line)!)) || (said.context.speaker === targetOf(line) && isAgainst(said, speaker)))
      expect(quarrel?.context.speaker, line.text).toBe(targetOf(line))
    }, 10)
  })

  it('regrets trusting or doubting someone only after doing so', () => {
    const own = (line: Told) => by(line.before, line.context.speaker)
    for (const line of LINES.filter((told) => told.intent.type === 'mourn' && uses(told, say.MOURN.trusted, say.MOURN.vindicated))) expect(own(line).some(({ intent }) => speaksFor(intent, targetOf(line)!)), line.text).toBe(true)
    every((line) => uses(line, say.ADMIT), (line) => expect(own(line).some((said) => isAgainst(said, targetOf(line)!) && names(said, targetOf(line)!)), line.text).toBe(true), 2)
  })

  it('has nobody deny being a wolf who has called themselves the cub', () => {
    for (const line of LINES) {
      const cub = by(line.before, line.context.speaker).findLast(({ intent }) => claimedIn(intent) !== null)
      if (cub && claimedIn(cub.intent) === 'cub' && line.intent.type === 'deny') expect(line.text).not.toMatch(/(?<!ถ้า)ไม่ใช่(หมาป่า|ผม|หนู|ฉัน|เรา|พี่|ป้า)/)
    }
  })

  it('asks for proof only of someone who has not just said there is none', () => {
    for (const { before, text } of LINES) if (/หลักฐานล่ะ/.test(text)) expect(before.slice(-3).some((said) => /ไม่มีหลักฐาน/.test(said.text)), text).toBe(false)
  })

  it('owns up to it when a vote takes back what the speaker said today', () => {
    const plain = LINES.filter(({ intent, phrases }) => intent.type === 'vote' && intent.from === null && !intent.betrays && !leaves(say.DESPITE).some((phrase) => phrases.includes(phrase)))
    let seen = 0
    for (const line of plain) {
      const target = targetOf(line)!
      const last = by(today(line), line.context.speaker).findLast(takesSides)
      // Preferring one of two is not yet going after the other.
      const other = last === undefined || last.intent.type === 'side' ? undefined : struckBy(last.intent).find((id) => id !== target && !line.context.gone.includes(id))
      const word = by(today(line), line.context.speaker).findLast((said) => isAgainst(said, target) || isFor(said, target))
      // Letting someone go for now is not believing them.
      if (word && uses(word, say.ACCEPT_ANYWAY)) continue
      if (word && isFor(word, target)) expect(uses(line, say.VOTE_BELIEVED), `${word.text} → ${line.text}`).toBe(true)
      // Nor is it a change of mind to vote for someone they were after already.
      else if (word && isAgainst(word, target)) continue
      else if (other !== undefined && ['accuse', 'press', 'claim_result', 'vote'].includes(last!.intent.type) && attackedBy(last!.intent) === other && names(last!, other)) expect(uses(line, say.VOTE_INSTEAD), `${last!.text} → ${line.text}`).toBe(true)
      else continue
      seen++
    }
    expect(seen).toBeGreaterThan(20)
  })

  it('takes back or gives up only what was really said', () => {
    every((line) => uses(line, say.VOTE_INSTEAD, say.ALSO), (line) => {
      for (const other of namedIn(line, [say.VOTE_INSTEAD, say.ALSO], 'other')) expect(isAfter(line, line.context.speaker, other), line.text).toBe(true)
    }, 20)
    every((line) => uses(line, say.TURNED, say.VOTE_BELIEVED), (line) => {
      expect(by(line.before, line.context.speaker).some((said) => said.context.day >= line.context.day - 1 && isFor(said, targetOf(line)!)), line.text).toBe(true)
    }, 10)
  })

  it('goes after someone in spite of an inspection only if there was one, and mentions it once', () => {
    const waved = new Set<string>()
    every((line) => uses(line, say.DESPITE), (line) => {
      const target = targetOf(line)!
      expect(line.before.some(({ intent }) => ((intent.type === 'claim_result' && !intent.isWolf) || intent.type === 'claim_guard') && intent.target === target), line.text).toBe(true)
      const key = [GAMES.findIndex((game) => game.includes(line)), line.context.speaker, target].join()
      expect(waved.has(key), line.text).toBe(false)
      waved.add(key)
    }, 5)
  })

  it('says what happened rather than what the matter was', () => {
    expect(LINES.filter(({ text }) => /เรื่องที่/.test(text)).length / LINES.length).toBeLessThan(1 / 40)
  })

  it('lets a role out as if for the first time only once', () => {
    for (const line of LINES) {
      if (!/บอกก็ได้|ไม่อยากบอกเลย|ไม่ปิดแล้ว|ไม่ปิดก็ได้/.test(line.text)) continue
      const role = claimedIn(line.intent)
      if (role !== null) expect(by(line.before, line.context.speaker).some(({ intent }) => claimedIn(intent) === role), line.text).toBe(false)
    }
  })
})
