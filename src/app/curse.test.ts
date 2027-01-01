import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { curseOf, WHOLE_CURSE } from './curse.ts'

const css = readFileSync('src/app/app.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokensIn = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map(([, name, value]) => [name!, value!]))
const blocks = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) => head!.includes(selector)).map(([, , body]) => body!)
const base = tokensIn(css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {'))))
/** Every colour as it is at one step: the clean ones, then what the curse has made of them. */
const at = (step: number) => Object.assign({}, base, ...blocks(`[data-curse='${step}']`).map(tokensIn)) as Record<string, string>
const inBubble = tokensIn(css.slice(css.indexOf('& .bubble {'), css.indexOf('}', css.indexOf('& .bubble {'))))

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}

describe('the curse on the chat', () => {
  it('takes one step for everybody who is gone, and there is a last one', () => {
    expect([0, 1, 5, 6, 9].map(curseOf)).toEqual([undefined, 1, 5, WHOLE_CURSE, WHOLE_CURSE])
    for (let step = 1; step <= WHOLE_CURSE; step++) expect(blocks(`.watch[data-curse='${step}']`).some((block) => block.includes('--wall:')), String(step)).toBe(true)
  })

  it.each([0, 1, 2, 3, 4, 5, 6])('leaves everything easy to read at step %i', (step) => {
    const c = at(step)
    const isDark = step > 2
    const bubble = { ground: c.slip ?? c.card!, ink: isDark ? inBubble.ink! : c.ink!, soft: isDark ? inBubble['ink-soft']! : c['ink-soft']!, name: c.name ?? c.blue!, quote: c.quote ?? c.wall! }
    const pairs: Record<string, readonly [string, string]> = {
      'words in a message': [bubble.ink, bubble.ground], 'a name in a message': [bubble.name, bubble.ground], 'a quote': [bubble.soft, bubble.quote], 'a vote': [bubble.ink, c.sun!],
      'a name on the wall': [c['ink-soft']!, c.wall!], 'stress on the wall': [c.red!, c.wall!], 'a notice': [c.ink!, c.notice!],
      'words in the panels': [c.ink!, c.card!], 'notes in the panels': [c['ink-soft']!, c.card!], 'the header': [c['on-blue']!, c.blue!], 'the main button': [c['on-blue']!, c.act!],
      'the wolves’ chat': [c['night-ink']!, c['night-high']!], 'a name in the wolves’ chat': [c['night-soft']!, c.night!],
    }
    for (const [what, [ink, ground]] of Object.entries(pairs)) expect(contrast(ink, ground), `${what}: ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5)
  })

  it('shows and hides the wall together with the messages on it when a panel opens', () => {
    const rules = css.match(/\.watch\[data-panel\][^{}]*\.wall[^{}]*\{/g)!
    expect(rules).toHaveLength(2)
    for (const rule of rules) expect(rule).toContain('.backdrop')
  })
})
