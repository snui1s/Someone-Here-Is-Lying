import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { playGame } from './sim/play.ts'
import { fingerprintOf, sourcesOf, storedGames } from './storedGames.ts'
import { LEVELS } from './testing.ts'

let store = ''
beforeEach(() => { store = mkdtempSync(join(tmpdir(), 'games-')) })
afterEach(() => rmSync(store, { recursive: true, force: true }))
const files = () => readdirSync(store, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort()

describe('stored games', () => {
  it.each(LEVELS)('are the very games one would get by playing them on %s', (level) => {
    const fresh = Array.from({ length: 4 }, (_, i) => playGame(`kept${23 + i}`, level))
    // The first time they are played, the second time read.
    expect(storedGames('kept', level, 4, 23, store)).toEqual(fresh)
    expect(files()).toHaveLength(2)
    const written = files().map((f) => statSync(f).mtimeMs)
    expect(storedGames('kept', level, 4, 23, store)).toEqual(fresh)
    expect(files().map((f) => statSync(f).mtimeMs)).toEqual(written)
  })

  it('depend on everything that shapes a game, and on nothing else', () => {
    const sources = sourcesOf(resolve(import.meta.dirname, 'sim/play.ts')).map((f) => relative(import.meta.dirname, f).replaceAll('\\', '/'))
    expect(sources).toEqual(expect.arrayContaining(['sim/play.ts', 'sim/argue.ts', 'brain/decide.ts', 'brain/facts.ts', 'brain/personality.ts', 'engine/game.ts', 'engine/rng.ts', 'speech/renderer.ts', 'speech/phrases.ts', 'speech/particles.ts', 'speech/whispers.ts']))
    expect(sources.filter((f) => f.startsWith('app/') || f.includes('.test.'))).toEqual([])
  })

  it('are played again once any of that changes', () => {
    const [one, two] = ['one.ts', 'two.ts'].map((name) => join(store, name)) as [string, string]
    writeFileSync(one, "import { two } from './two.ts'\n")
    writeFileSync(two, 'export const two = 2\n')
    const before = fingerprintOf(sourcesOf(one))
    expect(fingerprintOf(sourcesOf(one))).toBe(before)
    writeFileSync(two, readFileSync(two, 'utf8').replace('= 2', '= 3'))
    expect(fingerprintOf(sourcesOf(one))).not.toBe(before)
  })
})
