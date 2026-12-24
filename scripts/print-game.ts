// Developer tool: prints a whole game, secrets included.
// node scripts/print-game.ts [seed] [easy|normal|hard] [--thoughts] [--curated]
// --curated searches from the seed for a game that passes, exactly as the web page will.
import type { Difficulty } from '../src/engine/types.ts'
import { publicGame } from '../src/engine/game.ts'
import { curate } from '../src/sim/curate.ts'
import { playGame } from '../src/sim/play.ts'
import { openingsOf, rank, solve } from '../src/solver/solver.ts'

const args = process.argv.slice(2)
const showThoughts = args.includes('--thoughts')
const [seed = 'demo', level = 'normal'] = args.filter((a) => !a.startsWith('--'))
if (!['easy', 'normal', 'hard'].includes(level)) throw new Error(`unknown difficulty ${level}`)

const curated = args.includes('--curated') ? curate(seed, level as Difficulty) : null
if (curated && !curated.found) throw new Error(`no passing game in ${curated.attempts} attempts, try another seed`)
const { state, lines, thoughts, whispers, lastWords } = curated?.found ? curated.game : playGame(seed, level as Difficulty)
const name = (id: number) => state.players[id]!.name
const said = thoughts.filter((t) => t.kind === 'speech' || t.kind === 'vote')
const ROUND = { intro: 'แนะนำตัว', chat: 'คุยก่อนคืนแรก', 1: 'รอบ 1', 2: 'รอบ 2', clash: 'เถียงกัน', ballot: 'ประกาศโหวต', rebuttal: 'เถียงก่อนนับคะแนน', recount: 'ย้ายโหวต' }

console.log(`seed=${seed} ระดับ=${level}`)
console.log(`เพื่อนกัน: ${state.friends.map((pair) => pair.map(name).join('-')).join(' ')}`)
let lineIndex = 0
let heading = ''
const farewell = (index: number) => {
  const last = lastWords.find((l) => l.event === index)
  if (last) console.log(`  [คำพูดสุดท้าย] ${name(last.speaker)}: ${last.words.map((word) => word ?? '███').join('')}`)
}
for (const [index, event] of state.events.entries()) {
  if (event.type === 'dawn') {
    console.log(`\n-- คืนที่ ${event.day} --`)
    for (const w of whispers) if (w.day === event.day) console.log(`  [แชทลับ] ${showThoughts ? `${name(w.by)}: ` : ''}${w.words.map((x) => (typeof x !== 'number' ? x : showThoughts ? name(x) : '███')).join('')}`)
    if (showThoughts) for (const t of thoughts) {
      if (t.day === event.day && (t.kind === 'kill' || t.kind === 'guard' || t.kind === 'inspect')) {
        console.log(`  [คืน] ${name(t.player)} ${t.kind} → ${name(t.target!)} (${t.text})`)
      }
    }
    console.log(`\n=== เช้าวันที่ ${event.day}: ${event.died === null ? 'ไม่มีใครตาย' : `${name(event.died)} ตาย`} ===`)
    farewell(index)
  }
  if (event.type === 'speech') {
    const thought = said[lineIndex]!
    const line = lines[lineIndex++]!
    if (heading !== `${line.day}:${line.round}`) {
      heading = `${line.day}:${line.round}`
      console.log(`-- ${ROUND[line.round]} --`)
    }
    console.log(`  ${name(line.speaker)}: ${line.text}`)
    if (showThoughts) console.log(`      (ในใจ: ${thought.text})`)
  }
  if (event.type === 'vote') {
    console.log('-- ผลโหวต --')
    for (const v of event.votes) {
      console.log(`  ${name(v.voter)} → ${name(v.target)}`)
    }
    console.log(event.eliminated === null ? '  เสมอ ไม่มีใครออก' : `  ${name(event.eliminated)} ถูกโหวตออก ${event.wolf ? 'เป็นหมาป่า' : 'ไม่ใช่หมาป่า'}`)
    farewell(index)
  }
  if (event.type === 'drag') {
    console.log(`  ${name(event.by)} เป็นลูกหมาป่า ลาก ${name(event.victim)} ตายไปด้วย`)
    farewell(index)
    const t = thoughts.find((x) => x.kind === 'drag' && x.day === event.day)
    if (showThoughts && t) console.log(`      (ในใจ: ${t.text})`)
  }
  if (event.type === 'gameOver') console.log('\nเกมจบแล้ว')
}

console.log('\n----- เฉลย -----')
console.log(`ฝ่ายชนะ: ${{ wolf: 'หมาป่า', village: 'หมู่บ้าน', jester: 'ตัวตลก' }[state.winner!]}`)
for (const p of state.players) console.log(`  ${p.name}: ${p.role}`)

const game = publicGame(state)
const { gap } = solve(game)
console.log(`\nsolver: เหลือหมาป่าที่เป็นไปได้ ${openingsOf(game).length} แบบ ห่างอันดับ 2 = ${gap.toFixed(2)}`)
for (const [i, { roles, score }] of rank(game, 3).entries()) {
  const right = roles.every((role, id) => role === state.players[id]!.role)
  const special = roles.flatMap((role, id) => (role === 'villager' ? [] : [`${role}=${name(id)}`]))
  console.log(`  ${i + 1}. ${score.toFixed(2)} ${special.join(' ')}${right ? '  (ตรงกับความจริง)' : ''}`)
}
