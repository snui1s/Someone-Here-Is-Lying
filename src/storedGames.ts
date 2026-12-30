import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Difficulty } from './engine/types.ts'
import { playGame, type PlayedGame } from './sim/play.ts'

/* Whole games on disk, for the tests alone: played once for as long as nothing that shapes a game has changed. */

const GAME = resolve(import.meta.dirname, 'sim/play.ts')
const STORE = resolve(import.meta.dirname, '../node_modules/.cache/played-games')
const PART = 25

/** A file and everything it imports from this project, however far down. */
export function sourcesOf(entry: string): readonly string[] {
  const found = new Set([entry])
  // A set hands out what is added to it on the way, so this reaches the whole tree.
  for (const file of found) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) found.add(resolve(dirname(file), path!))
  }
  return [...found].sort()
}
export function fingerprintOf(files: readonly string[]): string {
  const hash = createHash('sha256').update(process.version)
  for (const file of files) hash.update('\0').update(readFileSync(file))
  return hash.digest('hex').slice(0, 16)
}
const fingerprint = () => fingerprintOf(sourcesOf(GAME))
const loaded = fingerprint()

function read(file: string): PlayedGame[] | null {
  if (!existsSync(file)) return null
  return JSON.parse(gunzipSync(readFileSync(file)).toString()) as PlayedGame[]
}
function save(store: string, file: string, packed: Buffer): void {
  // The code changed under a running test: these games belong to neither version.
  if (fingerprint() !== loaded) return
  const folder = dirname(file)
  if (!existsSync(folder)) {
    mkdirSync(folder, { recursive: true })
    for (const old of readdirSync(store)) if (old !== loaded) rmSync(join(store, old), { recursive: true, force: true })
  }
  // Written aside first, so that nobody reads half a file.
  const aside = `${file}.${process.pid}`
  writeFileSync(aside, packed)
  try {
    renameSync(aside, file)
  } catch (error) {
    rmSync(aside, { force: true })
    // Windows refuses while somebody reads the same games, saved by another worker a moment ago.
    if (!existsSync(file)) throw error
  }
}

/** The games `name0`, `name1` and so on, `length` of them from number `from`. */
export function storedGames(name: string, level: Difficulty, length: number, from = 0, store = STORE): PlayedGame[] {
  const first = Math.floor(from / PART)
  const count = Math.ceil((from + length) / PART) - first
  // Workers that need the same games each start somewhere else, so they share the work instead of all playing the same ones.
  const start = (Number(process.env.VITEST_POOL_ID ?? 1) - 1) * 4
  const parts: PlayedGame[][] = []
  for (let i = 0; i < count; i++) {
    const at = (start + i) % count
    const file = join(store, loaded, `${name}-${level}-${first + at}.json.gz`)
    parts[at] = read(file) ?? play(file, at)
  }
  return parts.flat().slice(from - first * PART, from - first * PART + length)

  function play(file: string, at: number): PlayedGame[] {
    const games = Array.from({ length: PART }, (_, i) => playGame(`${name}${(first + at) * PART + i}`, level))
    const text = JSON.stringify(games)
    // The copy is what later runs will get, so this run gets it too.
    const copy = JSON.parse(text) as PlayedGame[]
    if (!isDeepStrictEqual(copy, games)) throw new Error('a game holds something that JSON cannot keep')
    save(store, file, gzipSync(text, { level: 1 }))
    return copy
  }
}
