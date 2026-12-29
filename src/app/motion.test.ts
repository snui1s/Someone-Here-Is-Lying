import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/* Movement has to stay smooth on a cheap phone, and easy on those who dislike it. */

const css = readFileSync('src/app/app.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** The rules outside the list of tokens. */
const rules = css.slice(css.indexOf('}', css.indexOf(':root')))
const keyframes = [...css.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^{}]*\})*)/g)].map(([, name, body]) => ({ name: name!, steps: [...body!.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!) }))
const declarations = (property: string) => [...rules.matchAll(new RegExp(`(?<![\\w-])${property}: ([^;}]+)`, 'g'))].map((m) => m[1]!)

describe('movement', () => {
  it('changes only what the browser can draw without laying out or painting again', () => {
    expect(keyframes.length).toBeGreaterThan(5)
    const cheap = ['opacity', 'transform', 'translate', 'scale', 'visibility']
    for (const { name, steps } of keyframes) {
      const changed = steps.flatMap((step) => [...step.matchAll(/([\w-]+):/g)].map((m) => m[1]!))
      expect(changed.filter((property) => !cheap.includes(property)), name).toEqual([])
    }
  })

  it('names what it changes', () => {
    for (const value of declarations('transition')) expect(value).not.toMatch(/\ball\b/)
  })

  it('takes its times and curves from the tokens', () => {
    const moving = [...declarations('transition'), ...declarations('transition-duration'), ...declarations('animation'), ...declarations('animation-delay')]
    expect(moving.length).toBeGreaterThan(20)
    for (const value of moving) {
      expect(value).not.toMatch(/\d(ms|s)\b/)
      expect(value.replace(/var\([^)]*\)/g, ''), value).not.toMatch(/\bease\b|ease-in/)
    }
  })

  it('leaves faster than it arrives', () => {
    const lasts = (token: string) => Number(new RegExp(`--motion-${token}: (\\d+)ms`).exec(css)?.[1])
    expect(lasts('exit')).toBeLessThan(lasts('enter'))
  })

  it('never lets anything grow out of nothing', () => {
    for (const [, size] of css.matchAll(/(?<![\w-])scale: ([\d.]+)/g)) expect(Number(size)).toBeGreaterThanOrEqual(0.97)
  })

  it('answers a pointer only where there is one', () => {
    const gate = css.indexOf('@media (hover: hover)')
    const end = css.indexOf('\n}', gate)
    expect((css.slice(0, gate) + css.slice(end)).includes(':hover')).toBe(false)
  })
})
