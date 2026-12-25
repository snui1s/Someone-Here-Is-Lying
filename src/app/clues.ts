import { claimedIn, mismatches, posedAfterBacking, readFacts } from '../brain/facts.ts'
import { isWolf } from '../engine/game.ts'
import type { PlayerId, PublicGame, Role } from '../engine/types.ts'

export interface Clue {
  readonly player: PlayerId
  readonly role: Role
  readonly text: string
  /** Positions in the public event log that show it. Empty when it is found by elimination. */
  readonly events: readonly number[]
}

const CLUES_PER_PLAYER = 3

/**
 * Picks out public moments that gave each special role away. The truth decides only which
 * moments are worth showing. Every sentence states something the viewer could have checked.
 */
export function findClues(game: PublicGame, roles: readonly Role[]): Clue[] {
  const facts = readFacts(game)
  const name = (id: PlayerId) => game.players[id]!.name
  const speeches = game.events.flatMap((e, index) => (e.type === 'speech' ? [{ ...e, index }] : []))
  const deaths = game.events.flatMap((e, index) => (e.type === 'dawn' ? [{ ...e, index }] : []))
  const voteIndex = (day: number) => game.events.findIndex((e) => e.type === 'vote' && e.day === day)
  const votes = game.events.flatMap((e, index) => (e.type === 'vote' ? [{ ...e, index }] : []))
  const drags = game.events.flatMap((e, index) => (e.type === 'drag' ? [{ ...e, index }] : []))
  const pack = roles.flatMap((role, id) => (isWolf(role) ? [id] : []))

  const about = (player: PlayerId): Omit<Clue, 'player' | 'role'>[] => {
    const found: Omit<Clue, 'player' | 'role'>[] = []
    const add = (text: string, ...events: number[]) => found.push({ text, events })
    const own = speeches.filter((s) => s.speaker === player)
    const role = roles[player]!

    const out = votes.find((v) => v.eliminated === player)
    const drag = drags.find((d) => d.by === player)
    if (drag) add(`โดนโหวตออกแล้วลาก ${name(drag.victim)} ตายไปด้วย มีแค่ลูกหมาป่าที่ทำได้`, drag.index)
    else if (out?.wolf) add(`โดนโหวตออกวันที่ ${out.day} แล้วประกาศว่าเป็นหมาป่า`, out.index)
    if (role === 'jester' && out && out.index === game.events.length - 2) {
      add(`เกมจบทันทีที่ ${name(player)} โดนโหวตออก ทั้งที่ไม่ใช่หมาป่า คนนี้จึงเป็นตัวตลก`, out.index)
    }
    const wolvesLeft = pack.filter((id) => facts.alive.includes(id)).length
    if (isWolf(role) && facts.alive.includes(player) && wolvesLeft * 2 >= facts.alive.length) {
      add(`เกมจบตอนเหลือ ${facts.alive.map(name).join(', ')} แปลว่าหมาป่าที่เหลืออยู่ในกลุ่มนี้`, game.events.length - 2)
    }

    const claims = own.flatMap((s) => (s.intent.type === 'claim_result' ? [{ ...s.intent, index: s.index, day: s.day }] : []))
    const lie = claims.find((c) => c.isWolf && facts.notWolf.has(c.target))
    if (lie) add(`อ้างผลตรวจว่า ${name(lie.target)} เป็นหมาป่า แต่ ${name(lie.target)} ไม่ใช่ คำอ้างนี้จึงเป็นเท็จ`, lie.index)

    if (role === 'seer') {
      if (claims.length > 0) {
        const killed = deaths.find((d) => d.died === player && d.day > claims[0]!.day)
        add(`อ้างผลตรวจ ${claims.length} ครั้ง และไม่มีข้อไหนขัดกับเหตุการณ์ในเกม`, ...claims.map((c) => c.index))
        // Only the night right after speaking up is one on which the bodyguard was sure to be there, where there is one.
        const waited = game.mode !== 'easy' && killed?.day === claims[0]!.day + 2 && deaths.find((d) => d.day === killed.day - 1 && d.died !== null)
        if (killed && waited) add(`เปิดตัวแล้วรอดคืนที่ ${waited.day} ที่คนอื่นตาย แต่โดนฆ่าคืนที่ ${killed.day} เหมือนหมาป่ารอให้บอดี้การ์ดกันซ้ำไม่ได้`, waited.index, killed.index)
        else if (killed) add(`เปิดตัวแล้วโดนฆ่าในคืนที่ ${killed.day} เหมือนหมาป่ากลัวคนนี้`, killed.index)
      }
      for (const wolf of pack) {
        const chased = own.filter((s) => s.intent.type === 'accuse' && s.intent.target === wolf)
        if (chased.length > 0) add(`กล่าวหา ${name(wolf)} ${chased.length} ครั้ง`, ...chased.map((s) => s.index))
      }
      const shielded = own.find((s) => s.intent.type === 'defend' && s.intent.reason.kind === 'gut')
      if (shielded?.intent.type === 'defend') {
        add(`ออกตัวปกป้อง ${name(shielded.intent.target)} โดยไม่บอกเหตุผล เหมือนรู้อะไรมา`, shielded.index)
      }
    }

    const backed = posedAfterBacking(speeches, player)
    if (backed !== null && role !== 'seer') add(`อ้างเป็นผู้หยั่งรู้ ทั้งที่ก่อนหน้านั้นเคยเชื่อ ${name(backed)} ที่อ้างบทเดียวกัน`, claims[0]!.index)

    if (isWolf(role)) {
      const threat = own.find((s) => s.intent.type === 'threaten')
      if (threat?.intent.type === 'threaten') add(`ขู่ว่าเป็นลูกหมาป่าและจะลาก ${name(threat.intent.target)} ไปด้วย`, threat.index)
      const favours = own.flatMap(({ intent, day, index }) =>
        intent.type === 'defend' ? [{ friend: intent.target, day, index }] : intent.type === 'side' ? [{ friend: intent.with, day, index }] : [],
      )
      const loyal = favours.find((f) => pack.includes(f.friend))
      if (loyal) add(`วันที่ ${loyal.day} พูดช่วย ${name(loyal.friend)} ซึ่งเป็นหมาป่าด้วยกัน`, loyal.index)
    }

    const stood = facts.held.get(player)
    const rivals = stood?.role === 'bodyguard' ? [...facts.held].flatMap(([id, h]) => (id !== player && h.role === 'bodyguard' ? [id] : [])) : []
    if (rivals.length > 0) {
      const claimed = own.find((s) => claimedIn(s.intent) === 'bodyguard')!
      add(`อ้างเป็นบอดี้การ์ดชนกับ ${rivals.map(name).join(', ')} ซึ่งเป็นจริงได้ไม่เกิน 1 คน`, claimed.index)
    }

    if (isWolf(role) || role === 'jester') {
      const posing = own.find((s) => s.intent.type === 'claim_role' && s.intent.role === 'jester')
      if (posing && isWolf(role)) add('อ้างว่าเป็นตัวตลกตอนโดนรุม ซึ่งช่วยให้คนไม่กล้าโหวต', posing.index)
      const rival = claims.length > 0 ? speeches.find((s) => s.speaker !== player && s.intent.type === 'claim_result') : undefined
      if (rival && !lie) add(`อ้างเป็นผู้หยั่งรู้ชนกับ ${name(rival.speaker)} ซึ่งเป็นจริงได้ไม่เกิน 1 คน`, claims[0]!.index, rival.index)
    }

    if (isWolf(role)) {
      const accuser = speeches.find((s) => s.speaker !== player && s.intent.type === 'claim_result' && s.intent.isWolf && s.intent.target === player)
      if (accuser) add(`${name(accuser.speaker)} อ้างผลตรวจว่าคนนี้เป็นหมาป่า`, accuser.index)
      const silenced = deaths.find((d) => speeches.some((s) => s.day === d.day - 1 && s.speaker === d.died && s.intent.type === 'accuse' && s.intent.target === player))
      if (silenced) add(`${name(silenced.died!)} กล่าวหาคนนี้ แล้วโดนฆ่าคืนถัดมา`, silenced.index)
      for (const vote of facts.votes) {
        if (vote.voter === player && facts.notWolf.has(vote.target)) {
          add(`วันที่ ${vote.day} โหวต ${name(vote.target)} ซึ่งไม่ใช่หมาป่า`, voteIndex(vote.day))
          break
        }
      }
      const moved = own.find((s) => s.intent.type === 'vote' && s.intent.from !== null && facts.notWolf.has(s.intent.target))
      if (moved?.intent.type === 'vote') add(`วันที่ ${moved.day} ย้ายโหวตไปลง ${name(moved.intent.target)} ซึ่งไม่ใช่หมาป่า`, moved.index)
    }

    if (role === 'bodyguard') {
      const claim = own.find((s) => s.intent.type === 'claim_guard' || (s.intent.type === 'claim_role' && s.intent.role === 'bodyguard'))
      const hint = own.find((s) => s.intent.type === 'defend' && s.intent.reason.kind === 'no_death')
      const quiet = deaths.find((d) => d.died === null)
      if (hint?.intent.type === 'defend') add(`หลุดปากโยงคืนที่ไม่มีคนตายเข้ากับ ${name(hint.intent.target)} ซึ่งคนอื่นไม่น่ารู้`, hint.index)
      if (claim) add('เปิดตัวว่าเป็นบอดี้การ์ด และไม่มีเหตุการณ์ไหนหักล้าง', claim.index)
      if (quiet && !hint && !claim) add(`คืนที่ ${quiet.day} ไม่มีคนตาย บอดี้การ์ดจึงต้องยังรอดอยู่คืนนั้น ซึ่งตัดคนที่ออกไปก่อนหน้าได้`, quiet.index)
    }

    if (role === 'jester' || isWolf(role)) {
      const slip = own.find((s) => s.intent.type === 'deny' && s.intent.slip)
      if (slip) add(`วันที่ ${slip.day} โดนจี้แล้วหลุดปาก พูดเหมือนมีอะไรปิดอยู่`, slip.index)
    }
    if (role === 'jester') {
      const nervous = own.filter((s) => s.intent.type === 'deny' && s.intent.accuser === null)
      if (nervous.length > 0) add('ร้อนตัวแก้ตัวก่อน ทั้งที่ยังไม่มีใครว่า', ...nervous.map((s) => s.index))
      const baseless = own.filter((s) => s.intent.type === 'accuse' && s.intent.reason.kind === 'gut' && s.day > 1)
      if (baseless.length > 0) add('กล่าวหาคนอื่นลอยๆ แม้มีเหตุการณ์ให้อ้างแล้ว', ...baseless.map((s) => s.index))
    }
    if (role === 'jester' || isWolf(role)) {
      const [slip] = mismatches(facts, player)
      if (slip) add(`วันที่ ${slip.day} กล่าวหา ${name(slip.said)} แต่ไปโหวต ${name(slip.voted)}`, voteIndex(slip.day))
    }
    return found
  }

  return roles.flatMap((role, player): Clue[] => {
    if (role === 'villager') return []
    const found = about(player).slice(0, CLUES_PER_PLAYER)
    if (found.length === 0) {
      return [{ player, role, text: 'ไม่มีเบาะแสตรงๆ ต้องวางบทอื่นให้ลงตัวก่อน แล้วตัดตัวเลือกจนเหลือคนนี้', events: [] }]
    }
    return found.map((clue) => ({ ...clue, player, role }))
  })
}
