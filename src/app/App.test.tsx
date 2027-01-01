// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../engine/types.ts'
import { openCase } from './session.ts'
import { curate, type Curated } from '../sim/curate.ts'
import { App } from './App.tsx'
import { doubtsOf } from './doubt.ts'
import { ROLE_LABEL } from './labels.ts'

/** Finding a game takes many tries and always ends at the same one, so each is looked for only once. */
vi.mock('../sim/curate.ts', async (original) => {
  const real = await original<typeof import('../sim/curate.ts')>()
  const known = new Map<string, Curated>()
  const curate: typeof real.curate = (seed, difficulty, maxAttempts = real.MAX_ATTEMPTS) => {
    const key = JSON.stringify([seed, difficulty, maxAttempts])
    const found = known.get(key) ?? real.curate(seed, difficulty, maxAttempts)
    known.set(key, found)
    return found
  }
  return { ...real, curate }
})

/** The simulated page cannot draw. What matters here is which scene is asked for, and when. */
const drawing = vi.hoisted(() => ({ isReady: false, asked: [] as unknown[], played: [] as { scene: unknown; again: boolean; rate: number; onCovered: () => void; onEnd: () => void; onTurn?: (turned: number) => void }[], released: 0 }))
vi.mock('./scenes.js', () => ({
  paint: (scene: unknown, width: number, height: number, onReady?: () => void) => {
    drawing.asked.push(scene)
    if (onReady) setTimeout(onReady, 1)
    return { width, height, isReady: drawing.isReady, play: (_: HTMLElement, how: object) => void drawing.played.push({ scene, ...how } as never), stop: () => {}, release: () => void drawing.released++ }
  },
}))

/** Nor can it be heard. */
const heard = vi.hoisted(() => ({ played: [] as string[], under: [] as (string | null)[], tracks: [] as { scene: object; ended: boolean }[], prepared: [] as unknown[] }))
vi.mock('./sound.ts', async (original) => ({
  ...(await original<typeof import('./sound.ts')>()),
  play: (name: string) => {
    heard.played.push(name)
    return () => {}
  },
  setAmbience: (name: string | null) => void (heard.under.at(-1) !== name && heard.under.push(name)),
  prepare: (...names: unknown[]) => void heard.prepared.push(...names),
  prepareTrack: (track: unknown) => void heard.prepared.push(track),
  playTrack: ({ scene }: { scene: object }) => {
    const track = { scene, ended: false }
    heard.tracks.push(track)
    return () => void (track.ended = true)
  },
}))

const SEED = 'ui-test'
const consoleMethods = ['log', 'info', 'warn', 'error', 'debug'] as const

beforeEach(() => {
  localStorage.clear()
  Object.assign(drawing, { isReady: false, asked: [], played: [], released: 0 })
  Object.assign(heard, { played: [], under: [], tracks: [], prepared: [] })
  vi.useFakeTimers()
  window.scrollTo = vi.fn()
  // jsdom does not implement modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  for (const method of consoleMethods) vi.spyOn(console, method)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Whether the screen has room for something beside the chat. */
const width = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => {}, removeEventListener: () => {} }))

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

function truth() {
  const result = curate(SEED, 'normal')
  if (!result.found) throw new Error('expected a game')
  return result.game
}
async function startGame() {
  render(<App />)
  fireEvent.change(screen.getByLabelText(/รหัสเกม/), { target: { value: SEED } })
  fireEvent.click(screen.getByRole('button', { name: 'เริ่ม' }))
  await pass(60)
}
function watchToEnd(each: () => void = () => {}) {
  for (let next = screen.queryByRole('button', { name: 'ถัดไป' }); next; next = screen.queryByRole('button', { name: 'ถัดไป' })) {
    each()
    fireEvent.click(next)
  }
  each()
}
const nameOf = (id: number) => truth().state.players[id]!.name
const members = () => within(screen.getByRole('list', { name: 'สมาชิก' }))
/** Opens someone from the list of members, does something there and closes it again. */
function withMember(name: string, act: (member: ReturnType<typeof within>) => void) {
  fireEvent.click(members().getByRole('button', { name: new RegExp(`^${name}`) }))
  act(within(screen.getByRole('dialog', { name })))
  fireEvent.click(screen.getByRole('button', { name: 'เสร็จ' }))
}
const roleButton = (member: ReturnType<typeof within>, role: string) => member.getByRole('button', { name: new RegExp(`^${role}`) })
const guess = (name: string, role: string) => withMember(name, (member) => fireEvent.click(roleButton(member, role)))
const writeNote = (name: string, text: string) => withMember(name, (member) => fireEvent.change(member.getByLabelText('จดพิรุธ'), { target: { value: text } }))
/** Names everyone who is no villager. Whoever is left out counts as one. */
const assign = (roles: readonly Role[]) => roles.forEach((role, id) => role !== 'villager' && guess(nameOf(id), ROLE_LABEL[role]))
const submitButton = () => screen.getByRole('button', { name: 'ส่งคำตอบ' })

describe('secrecy', () => {
  it('shows no thought, winner or role in the page or console before the answer', async () => {
    const { thoughts } = truth()
    await startGame()
    watchToEnd(() => {
      const html = document.documentElement.outerHTML
      for (const t of thoughts) expect(html).not.toContain(t.text)
      expect(html).not.toMatch(/ในใจ|บทจริง|ชนะ/)
      expect(document.querySelector('.feed')!.innerHTML).not.toMatch(/wolf|seer|bodyguard|jester|villager/)
    })
    for (const method of consoleMethods) expect(console[method]).not.toHaveBeenCalled()
  })
})

describe('playback', () => {
  const count = () => document.querySelectorAll('.feed > li').length

  it('advances by itself, stops on pause and steps with next', async () => {
    await startGame()
    expect(count()).toBe(1)
    for (let i = 0; i < 6; i++) await pass(5000)
    const played = count()
    expect(played).toBeGreaterThan(1)
    fireEvent.click(screen.getByRole('button', { name: 'หยุด' }))
    await pass(60_000)
    expect(count()).toBe(played)
    fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    expect(count()).toBe(played + 1)
  })
})

describe('the last step', () => {
  it('does not leave focus on a button that has turned into submit', async () => {
    await startGame()
    watchToEnd(() => screen.queryByRole('button', { name: 'ถัดไป' })?.focus())
    expect(document.activeElement).not.toBe(submitButton())
  })
})

describe('answering', () => {
  it('says which roles are over or short, and never asks for villagers', async () => {
    await startGame()
    watchToEnd()
    guess('มะลิ', 'จอมเวท')
    guess('กวิน', 'จอมเวท')
    guess('พลอย', 'ชาวบ้าน')
    fireEvent.click(submitButton())
    const alert = screen.getByRole('alert').textContent
    expect(alert).toContain('หมาป่า ขาด 2')
    expect(alert).toContain('จอมเวท เกิน 1')
    expect(alert).not.toContain('ชาวบ้าน')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes whoever was not named for a villager, and says so before sending', async () => {
    const { players } = truth().state
    await startGame()
    watchToEnd()
    assign(players.map((p) => p.role))
    fireEvent.click(submitButton())
    const rows = within(screen.getByRole('dialog')).getAllByRole('listitem').map((row) => row.textContent)
    players.forEach(({ name, role }, id) => expect(rows[id]).toContain(`${name} ${ROLE_LABEL[role]}`))
  })

  it('gives points for what was right when not everything was', async () => {
    const roles = truth().state.players.map((p) => p.role)
    const [seer, villager] = [roles.indexOf('seer'), roles.indexOf('villager')]
    await startGame()
    watchToEnd()
    assign(roles.map((role, id) => (id === seer ? 'villager' : id === villager ? 'seer' : role)))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    expect(screen.getByRole('heading', { name: 'เกือบไขคดีได้แล้ว' })).toBeTruthy()
    expect(document.body.textContent).toContain('80 จาก 100 คะแนน')
    expect(document.body.textContent).toContain('หาถูก 4 จาก 5 คนที่ไม่ใช่ชาวบ้าน')
  })

  it('asks for confirmation, then reveals roles, winner, clues and thoughts', async () => {
    const { state, thoughts } = truth()
    await startGame()
    watchToEnd()
    assign(state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    expect(document.body.textContent).not.toContain('บทจริง')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    expect(screen.getByRole('heading', { name: 'ไขคดีสำเร็จ' })).toBeTruthy()
    const page = document.body.textContent
    expect(page).toContain('100 จาก 100 คะแนน')
    expect(page).toContain('เบาะแสสำคัญ')
    for (const t of thoughts) expect(page).toContain(t.text)
  })

  it('keeps notes while the game runs, and shows them in the list of members', async () => {
    await startGame()
    writeNote('มะลิ', 'โหวตแปลก')
    watchToEnd()
    expect(members().getByRole('button', { name: /^มะลิ/ }).textContent).toContain('โน้ต: โหวตแปลก')
  })
})

describe('coming back after a reload', () => {
  const items = () => document.querySelectorAll('.feed > li').length
  const reload = () => {
    cleanup()
    render(<App />)
  }

  it('restores the game, the place in it and the notes, paused', async () => {
    await startGame()
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    guess('มะลิ', 'หมาป่า')
    writeNote('มะลิ', 'โหวตแปลก')
    const before = items()
    reload()
    expect(items()).toBe(before)
    expect(screen.getByText(`รหัส ${SEED}`)).toBeTruthy()
    withMember('มะลิ', (member) => {
      expect(roleButton(member, 'หมาป่า').getAttribute('aria-pressed')).toBe('true')
      expect(member.getByDisplayValue('โหวตแปลก')).toBeTruthy()
    })
    await pass(60_000)
    expect(items()).toBe(before)
  })

  it('stores nothing that gives the answer away', async () => {
    const { thoughts } = truth()
    await startGame()
    watchToEnd()
    const stored = JSON.stringify({ ...localStorage })
    expect(stored).toContain(SEED)
    expect(stored).not.toMatch(/wolf|seer|bodyguard|jester|villager|winner/)
    for (const t of thoughts) expect(stored).not.toContain(t.text)
  })

  it('goes back to the start once the game was left', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'เลิกดู' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'เลิกดู' }))
    reload()
    expect(screen.getByRole('button', { name: 'เริ่ม' })).toBeTruthy()
  })

  it('does not allow a second answer', async () => {
    await startGame()
    watchToEnd()
    assign(truth().state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    reload()
    expect(screen.getByRole('button', { name: 'เริ่ม' })).toBeTruthy()
  })

  it.each(['{', '{}', '{"seed":"x","difficulty":"normal","count":-1,"guesses":[],"texts":[]}'])('ignores damaged data %s', (data) => {
    localStorage.setItem('watched-game-24', data)
    render(<App />)
    expect(screen.getByRole('button', { name: 'เริ่ม' })).toBeTruthy()
  })
})

describe('keyboard focus', () => {
  it('moves to the heading of each new screen', async () => {
    await startGame()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'แก๊งหมู่บ้าน (10)' }))
    watchToEnd()
    assign(truth().state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'ไขคดีสำเร็จ' }))
  })

  it('lands on the closing message when the next button goes away', async () => {
    await startGame()
    watchToEnd(() => screen.queryByRole('button', { name: 'ถัดไป' })?.focus())
    expect(document.activeElement?.textContent).toContain('เกมจบแล้ว')
  })
})

describe('small screens', () => {
  beforeEach(() => width(false))

  it('hold the game while the web covers it, and wide ones do not', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'สายใย' }))
    expect(document.querySelector('.web')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'เล่นต่อ' })).toBeTruthy()
    cleanup()
    localStorage.clear()
    width(true)
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'สายใย' }))
    expect(screen.getByRole('button', { name: 'หยุด' })).toBeTruthy()
    // There is room for both, so the web stays while the game moves on beside it.
    fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    expect(document.querySelector('.web')).not.toBeNull()
  })

  it.each(['ถัดไป', 'เล่นต่อ', 'ย้อนหนึ่งข้อความ'])('%s puts the web away, which would hide it otherwise', async (button) => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'สายใย' }))
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(document.querySelector('.web')).toBeNull()
  })
})

describe('a line that casts doubt', () => {
  it('wears the face of the one doubted, with as many question marks as its level', async () => {
    const { events, players } = truth().state
    const doubts = doubtsOf(events).filter((_, index) => events[index]!.type === 'speech')
    await startGame()
    watchToEnd()
    const lines = [...document.querySelectorAll<HTMLElement>('.feed > .speech')]
    expect(lines).toHaveLength(doubts.length)
    lines.forEach((line, i) => {
      const doubt = doubts[i]!
      const mark = within(line).queryByRole('img', { name: /^สงสัย/ })
      if (doubt === null) return expect(mark).toBeNull()
      const { name } = players[doubt.target]!
      expect(mark!.getAttribute('aria-label')).toBe(`สงสัย${name} ระดับ ${doubt.level} จาก 3`)
      expect(mark!.textContent).toBe('?'.repeat(doubt.level))
      expect(mark!.querySelector('.avatar')!.getAttribute('data-tint')).toBe(String(doubt.target))
      expect(mark!.closest('.bubble')).not.toBeNull()
    })
  })

  it('keeps its mark as it was, whatever people say later', async () => {
    const marks = () => [...document.querySelectorAll('.feed .doubt')].map((mark) => mark.outerHTML)
    const seen: string[][] = []
    await startGame()
    watchToEnd(() => seen.push(marks()))
    const last = seen.at(-1)!
    expect(last.length).toBeGreaterThan(0)
    for (const then of seen) expect(last.slice(0, then.length)).toEqual(then)
  })
})

describe('the wolves’ night chat', () => {
  const chat = () => [...document.querySelectorAll('.feed > .whisper')]

  it('covers every name with a bar of one size, and says so to those who listen', async () => {
    await startGame()
    watchToEnd()
    const { whispers, state } = truth()
    expect(chat()).toHaveLength(whispers.length)
    const bars = [...document.querySelectorAll('.whisper .redacted')]
    expect(bars.length).toBe(whispers.flatMap((w) => w.words.filter((x) => typeof x === 'number')).length)
    for (const bar of bars) {
      expect(bar.textContent).toBe('')
      expect(bar.getAttribute('aria-label')).toBe('ชื่อถูกปิดไว้')
      expect(bar.outerHTML).toBe(bars[0]!.outerHTML)
    }
    for (const line of chat()) for (const { name } of state.players) expect(line.outerHTML).not.toContain(name)
  })

  it('has the screen to itself while it lasts, and joins the rest in the morning', async () => {
    await startGame()
    const watch = () => document.querySelector('.watch')!
    const step = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    while (chat().length === 0) step()
    expect(watch().hasAttribute('data-night')).toBe(true)
    expect(screen.getByRole('heading', { level: 1, name: 'กลุ่มลับ' })).toBeTruthy()
    expect(document.querySelectorAll('.feed > :not(.whisper)')).toHaveLength(0)
    while (watch().hasAttribute('data-night')) step()
    expect(chat().length).toBeGreaterThan(0)
    expect(document.querySelectorAll('.feed > .speech').length).toBeGreaterThan(0)
  })

  it('keeps the day on screen until the sky has covered it', async () => {
    Element.prototype.animate = vi.fn()
    try {
      await startGame()
      const next = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
      while (!document.querySelector('.sky')) next()
      expect(document.querySelector('.sky')!.getAttribute('data-to')).toBe('night')
      expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(false)
      expect(chat()).toHaveLength(0)
      // The simulated page only knows this event by its old name.
      fireEvent(document.querySelector('.halfway')!, new Event('webkitAnimationEnd', { bubbles: true }))
      expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(true)
      expect(chat()).toHaveLength(1)
      // Whoever is in a hurry does not have to wait for it.
      while (document.querySelector('.sky')?.getAttribute('data-to') !== 'day') next()
      expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(true)
      next()
      expect(document.querySelector('.sky')).toBeNull()
      expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(false)
    } finally {
      Reflect.deleteProperty(Element.prototype, 'animate')
    }
  })

  it('looks the same whoever writes', async () => {
    await startGame()
    watchToEnd()
    const shells = chat().map((line) => {
      const copy = line.cloneNode(true) as HTMLElement
      copy.querySelector('h2')?.remove()
      copy.querySelector('.night-note')?.remove()
      copy.querySelector('p')!.innerHTML = ''
      return copy.outerHTML
    })
    // Two of them, told apart by a number and nothing else.
    expect(new Set(shells).size).toBe(2)
    expect(new Set(shells.map((shell) => shell.replace(/data-voice="\d"|หมาป่า \d/g, ''))).size).toBe(1)
  })
})

describe('scenes', () => {
  const scene = () => document.querySelector('.scene')
  const step = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
  /** Moves on one message at a time, and gives the drawing time to load. */
  const until = async (done: () => boolean) => {
    while (!done()) {
      step()
      await pass(0)
    }
  }
  beforeEach(() => {
    Element.prototype.animate = vi.fn()
    drawing.isReady = true
  })
  afterEach(() => void Reflect.deleteProperty(Element.prototype, 'animate'))

  it('play when somebody was voted out and when a night is over, but not before the first night', async () => {
    await startGame()
    await until(() => document.querySelector('.sky') !== null)
    expect(drawing.played).toHaveLength(0)
    await until(() => scene() !== null)
    expect(drawing.played[0]!.scene).toHaveProperty('kind', 'night')
    // The night stays until the scene has covered it.
    expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(true)
    act(() => drawing.played[0]!.onCovered())
    expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(false)
    expect(scene()).not.toBeNull()
    act(() => drawing.played[0]!.onEnd())
    expect(scene()).toBeNull()
    expect(drawing.released).toBeGreaterThan(0)
  })

  it('end at a tap or at the button, without losing a message', async () => {
    await startGame()
    for (const skip of [() => fireEvent.click(scene()!), step]) {
      await until(() => scene() !== null)
      const isNight = document.querySelector('.watch')!.hasAttribute('data-night')
      const before = drawing.played.length
      skip()
      expect(scene()).toBeNull()
      expect(document.querySelector('.watch')!.hasAttribute('data-night')).toBe(!isNight)
      expect(drawing.played).toHaveLength(before)
    }
  })

  it('wait for themselves while the game runs, and then the chat goes on', async () => {
    await startGame()
    await until(() => scene() !== null)
    const lines = () => document.querySelectorAll('.feed > li').length
    act(() => drawing.played[0]!.onCovered())
    const there = lines()
    await pass(60_000)
    expect(lines()).toBe(there)
    act(() => drawing.played[0]!.onEnd())
    await pass(20_000)
    expect(lines()).toBeGreaterThan(there)
  })

  it('are shorter the second time, and take half as long when the game is fast', async () => {
    await startGame()
    fireEvent.click(screen.getByLabelText('เร็ว'))
    const nights = () => drawing.played.filter(({ scene }) => (scene as { kind: string }).kind === 'night')
    await until(() => nights().length === 2)
    expect(nights()[0]).toMatchObject({ again: false, rate: 2 })
    expect(nights()[1]!.again).toBe(true)
    expect(nights()[1]!.rate).toBeGreaterThan(2)
  })

  it('leave it to the plain sky when the drawing is not ready', async () => {
    drawing.isReady = false
    await startGame()
    await until(() => document.querySelector('.sky')?.getAttribute('data-to') === 'day')
    expect(drawing.played).toHaveLength(0)
  })

  describe('at the end', () => {
    const kinds = () => drawing.asked.map((scene) => (scene as { kind: string }).kind)
    /** Plays the whole game, and stops as the last scene begins. */
    const toTheEnd = async () => {
      await startGame()
      await until(() => drawing.played.some(({ scene }) => (scene as { kind: string }).kind === 'end'))
    }
    const answer = async () => {
      assign(truth().state.players.map((p) => p.role))
      fireEvent.click(submitButton())
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
      await pass(5)
    }

    it('nobody is asked for an answer before the scene is over', async () => {
      await toTheEnd()
      expect(screen.queryByRole('button', { name: 'ส่งคำตอบ' })).toBeNull()
      expect(document.querySelector('.feed')!.textContent).not.toContain('เกมจบแล้ว')
      step()
      expect(scene()).toBeNull()
      expect(submitButton()).toBeTruthy()
      expect(document.querySelector('.feed')!.textContent).toContain('เกมจบแล้ว')
    })

    it('the roles reach a drawing only with the answer', async () => {
      await toTheEnd()
      step()
      expect(JSON.stringify(drawing.asked)).not.toMatch(/wolf|cub|seer|bodyguard|jester|villager/)
      await answer()
      expect(kinds().at(-1)).toBe('truth')
    })

    it('the score goes up with every shadow that turns, and the page below has it all already', async () => {
      await toTheEnd()
      step()
      await answer()
      expect(screen.getByRole('heading', { level: 1, name: 'ไขคดีสำเร็จ' })).toBeTruthy()
      const score = () => Number(document.querySelector('.truth-score')!.textContent)
      const { onTurn, onEnd } = drawing.played.at(-1)!
      expect(score()).toBe(0)
      const scores = truth().state.players.map((_, i) => {
        act(() => onTurn!(i + 1))
        return score()
      })
      expect(scores).toEqual(scores.toSorted((a, b) => a - b))
      expect(scores[4]).toBe(0)
      expect(scores.at(-1)).toBe(100)
      act(() => onEnd())
      expect(document.querySelector('.truth')).toBeNull()
    })

    it.each([['a tap', () => fireEvent.click(document.querySelector('.truth')!)], ['any key', () => fireEvent.keyDown(document.body, { key: 'Tab' })]])('%s goes past the shadows', async (_, skip) => {
      await toTheEnd()
      step()
      await answer()
      expect(document.querySelector('.truth')).not.toBeNull()
      skip()
      expect(document.querySelector('.truth')).toBeNull()
    })
  })

  it('are not even loaded for those who dislike movement', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener: () => {}, removeEventListener: () => {} }))
    await startGame()
    watchToEnd()
    await pass(0)
    expect(drawing.asked).toHaveLength(0)
    expect(document.querySelector('.sky, .scene')).toBeNull()
  })
})

describe('the curse', () => {
  it('grows with everybody who leaves, goes back with the game, and is lifted only by finding everyone', async () => {
    const step = () => Number(document.querySelector('.watch')!.getAttribute('data-curse') ?? 0)
    const gone = () => document.querySelectorAll('.members .avatar[data-out]').length
    const next = () => screen.queryByRole('button', { name: 'ถัดไป' })
    await startGame()
    expect(step()).toBe(0)
    for (let button = next(); button; button = next()) {
      fireEvent.click(button)
      expect(step()).toBe(Math.min(gone(), 6))
    }
    expect(step()).toBeGreaterThan(2)
    assign(truth().state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    expect(document.querySelector('.reveal')!.hasAttribute('data-curse')).toBe(false)
  })

  it('stays on a case that was not solved', async () => {
    await startGame()
    watchToEnd()
    const roles = truth().state.players.map((p) => p.role)
    const [a, b] = [roles.indexOf('wolf'), roles.indexOf('villager')]
    assign(roles.with(a, 'villager').with(b, 'wolf'))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    expect(document.querySelector('.reveal')!.getAttribute('data-curse')).toBe('6')
  })
})

describe('sound', () => {
  const step = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))

  it('follows what comes up in the chat, once each, and says nothing on the way back', async () => {
    await startGame()
    const { state } = truth()
    step()
    expect(heard.played).toEqual(['message'])
    fireEvent.click(screen.getByRole('button', { name: 'ย้อนหนึ่งข้อความ' }))
    expect(heard.played).toEqual(['message'])
    watchToEnd()
    const count = (name: string) => heard.played.filter((one) => one === name).length
    const speeches = state.events.filter((e) => e.type === 'speech' && e.intent.type !== 'vote')
    const votes = state.events.filter((e) => e.type === 'speech' && e.intent.type === 'vote')
    const left = state.events.filter((e) => (e.type === 'dawn' && e.died !== null) || (e.type === 'vote' && e.eliminated !== null) || e.type === 'drag')
    expect(count('vote')).toBe(votes.length)
    expect(count('gone')).toBe(left.length)
    expect(count('message')).toBeGreaterThanOrEqual(speeches.length)
    expect(count('doubt')).toBeGreaterThan(0)
  })

  it('has the village by day, owls by night, a fire while people vote, and quiet at the end', async () => {
    await startGame()
    watchToEnd()
    expect(heard.under.slice(0, 4)).toEqual(['day', 'night', 'day', 'voting'])
    expect(heard.under.at(-1)).toBeNull()
  })

  it('leaves a scene to its own sound, and ends that with the scene', async () => {
    Element.prototype.animate = vi.fn()
    drawing.isReady = true
    try {
      await startGame()
      while (!document.querySelector('.scene')) {
        step()
        await pass(0)
      }
      expect(heard.under.at(-1)).toBeNull()
      expect(heard.tracks.at(-1)).toEqual({ scene: drawing.played[0]!.scene, ended: false })
      // Making the next one lets go of this one, so that has to wait until this one is on.
      const lastMade = () => (heard.prepared.findLast((one) => typeof one === 'object' && one !== null && 'scene' in one) as { scene: object }).scene
      expect(lastMade()).toEqual(drawing.played[0]!.scene)
      const before = heard.played.length
      act(() => drawing.played[0]!.onCovered())
      expect(heard.played).toHaveLength(before)
      step()
      expect(heard.tracks.at(-1)!.ended).toBe(true)
      expect(heard.under.at(-1)).toBe('day')
    } finally {
      Reflect.deleteProperty(Element.prototype, 'animate')
    }
  })

  it('never gives a role away before the answer', async () => {
    await startGame()
    watchToEnd()
    expect(JSON.stringify([heard.played, heard.tracks])).not.toMatch(/wolf|cub|seer|bodyguard|jester|villager/)
    // Which roles there are is told from the start. Who has them is not.
    for (const { name } of truth().state.players) expect(JSON.stringify(heard.prepared)).not.toContain(name)
  })

  it('can be turned off, and stays off', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ปิดเสียง' }))
    expect(localStorage.getItem('sound')).toBe('off')
    fireEvent.click(screen.getByRole('button', { name: 'เปิดเสียง' }))
    expect(localStorage.getItem('sound')).toBe('on')
  })
})

describe('last words', () => {
  const words = () => [...document.querySelectorAll('.feed .last-words')]
  const step = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
  const last = () => document.querySelector('.feed > li:last-child')!

  it('stand beside whoever left, with a bar where the killer was named', async () => {
    const { lastWords, state } = truth()
    await startGame()
    expect(words()).toHaveLength(0)
    watchToEnd()
    expect(words()).toHaveLength(lastWords.length)
    words().forEach((line, i) => {
      const { words: parts, speaker, event } = lastWords[i]!
      expect(line.querySelector('p')!.textContent).toBe(parts.join(''))
      expect(line.querySelectorAll('.redacted')).toHaveLength(parts.filter((part) => part === null).length)
      expect(line.closest('.fallen')!.querySelector('strong')!.textContent).toBe(state.players[speaker]!.name)
      // The table hears those who are voted out. The dead of the night speak to the audience alone.
      expect(line.textContent!.includes('มีแค่คุณที่ได้ยิน')).toBe(state.events[event]!.type === 'dawn')
    })
  })

  it('hold the game long enough to be read', async () => {
    await startGame()
    while (!last().querySelector('.last-words')) step()
    const moment = last()
    // The stepping left the game running, so this is the wait after the moment itself.
    await pass(1900)
    expect(last()).toBe(moment)
    await pass(10_000)
    expect(last()).not.toBe(moment)
  })

  it('are in the reveal too, with no bar left', async () => {
    const { lastWords } = truth()
    await startGame()
    watchToEnd()
    assign(truth().state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    const told = [...document.querySelectorAll('.timeline .last-words')]
    expect(told).toHaveLength(lastWords.length)
    told.forEach((line, i) => {
      for (const part of lastWords[i]!.words) if (part !== null) expect(line.textContent).toContain(part.trim())
    })
    expect(document.querySelector('.redacted')).toBeNull()
  })
})

describe('where the game is', () => {
  const top = () => document.querySelector('.room')!.textContent

  it('is left to the chat: the top has only the group, how many are left and the code', async () => {
    const { state } = truth()
    await startGame()
    const seen = new Set<string | null>([top()])
    watchToEnd(() => seen.add(top()))
    const left = state.players.filter((p) => p.alive).length
    expect(top()).toBe(`แก๊งหมู่บ้าน (${left}) รหัส ${SEED}`)
    expect(seen).toContain(`แก๊งหมู่บ้าน (10) รหัส ${SEED}`)
    expect(seen).toContain(`กลุ่มลับ รหัส ${SEED}`)
    for (const text of seen) expect(text).toMatch(new RegExp(`^(แก๊งหมู่บ้าน \\(\\d+\\)|กลุ่มลับ) รหัส ${SEED}$`))
  })
})

describe('the start page', () => {
  it('introduces everyone who will play at the chosen level', () => {
    render(<App />)
    const cast = () => within(screen.getByRole('list', { name: 'ตัวละคร' })).getAllByRole('listitem').map((li) => li.textContent)
    expect(cast()).toEqual(truth().state.players.map((p) => p.name))
    fireEvent.click(screen.getByRole('radio', { name: /ง่าย/ }))
    expect(cast()).toHaveLength(8)
  })
})

describe('what each role can do', () => {
  beforeEach(() => width(true))
  const button = () => screen.getByRole('button', { name: 'พลังของแต่ละบท' })

  it('opens from the top like the web, and is no longer on the page of a member', async () => {
    await startGame()
    expect(button().closest('.watch-head')).not.toBeNull()
    expect(screen.queryByText(/ตรวจคืนละ 1 คน/)).toBeNull()
    withMember('มะลิ', (member) => expect(member.queryByText(/ตรวจคืนละ 1 คน/)).toBeNull())
    fireEvent.click(button())
    expect(screen.getByText(/ตรวจคืนละ 1 คน/)).toBeTruthy()
    expect(button().getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button())
    expect(screen.queryByText(/ตรวจคืนละ 1 คน/)).toBeNull()
  })

  it('takes the place of the web, and gives it back', async () => {
    await startGame()
    const web = screen.getByRole('button', { name: 'สายใย' })
    fireEvent.click(web)
    fireEvent.click(button())
    expect(document.querySelector('.web')).toBeNull()
    expect(web.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(web)
    expect(document.querySelector('.web')).not.toBeNull()
    expect(button().getAttribute('aria-pressed')).toBe('false')
  })

  it('closes with Escape and keeps the focus where it was', async () => {
    await startGame()
    button().focus()
    fireEvent.click(button())
    fireEvent.keyDown(button(), { key: 'Escape' })
    expect(screen.queryByText(/ตรวจคืนละ 1 คน/)).toBeNull()
    expect(document.activeElement).toBe(button())
  })

  it('covers the chat on a small screen, so the game waits', async () => {
    width(false)
    await startGame()
    fireEvent.click(button())
    fireEvent.click(screen.getByRole('button', { name: 'เล่นต่อ' }))
    expect(screen.queryByText(/ตรวจคืนละ 1 คน/)).toBeNull()
  })
})

describe('the web of ties', () => {
  // Beside the chat, where it stays open while the game moves on.
  beforeEach(() => width(true))

  const web = () => document.querySelector<HTMLElement>('.web')
  const button = () => screen.getByRole('button', { name: 'สายใย' })
  const openWeb = () => fireEvent.click(button())

  it('opens from a button at the top and closes from it again, with the notes left as they were', async () => {
    await startGame()
    writeNote('มะลิ', 'แปลก')
    expect(button().closest('.watch-head')).not.toBeNull()
    expect(web()).toBeNull()
    expect(button().getAttribute('aria-pressed')).toBe('false')
    openWeb()
    expect(web()).not.toBeNull()
    expect(button().getAttribute('aria-pressed')).toBe('true')
    openWeb()
    expect(web()).toBeNull()
    withMember('มะลิ', (member) => expect(member.getByDisplayValue('แปลก')).toBeTruthy())
  })

  it('also closes with Escape, and hands the focus back', async () => {
    await startGame()
    openWeb()
    fireEvent.keyDown(within(web()!).getAllByRole('button')[0]!, { key: 'Escape' })
    expect(web()).toBeNull()
    expect(document.activeElement).toBe(button())
  })

  it('has a thread for every friendship from the start, and more as people talk', async () => {
    await startGame()
    openWeb()
    expect(document.querySelectorAll('.web-board .thread[data-kind="friend"]')).toHaveLength(3)
    expect(document.querySelectorAll('.web-board .thread[data-kind="doubt"]')).toHaveLength(0)
    watchToEnd()
    expect(document.querySelectorAll('.web-board .thread[data-kind="doubt"]').length).toBeGreaterThan(0)
    // Every line on the board stands for a tie. Nothing is there for show.
    for (const line of document.querySelectorAll('.web-board > svg > :not(defs)')) expect(line.classList.contains('thread')).toBe(true)
  })

  it('narrows to one player when picked, spells their ties out, and lets go again', async () => {
    await startGame()
    for (let i = 0; i < 60; i++) fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    openWeb()
    const { state } = truth()
    const [pair] = state.friends
    const [name, friend] = pair!.map((id) => state.players[id]!.name)
    const node = within(web()!).getByRole('button', { name: `ดูเส้นของ ${name}` })
    fireEvent.click(node)
    expect(node.getAttribute('aria-pressed')).toBe('true')
    const summary = document.querySelector('.web-detail')!.textContent!
    expect(summary).toContain(name)
    expect(summary).toContain(`เพื่อนกับ${friend}`)
    for (const thread of document.querySelectorAll('.web-board .thread')) expect([thread.getAttribute('data-from'), thread.getAttribute('data-to')]).toContain(String(pair![0]))
    fireEvent.click(node)
    expect(node.getAttribute('aria-pressed')).toBe('false')
  })
})

describe('friends', () => {
  it('are named on their own page, not at the start of the chat', async () => {
    const { state } = truth()
    await startGame()
    const [a, b] = state.friends[0]!.map((id) => state.players[id]!.name)
    expect(document.querySelector('.feed')!.textContent).toBe('สร้างกลุ่มแล้ว')
    withMember(a!, (member) => expect(member.getByText(`เพื่อนกับ${b}`)).toBeTruthy())
  })
})

describe('reading back', () => {
  it('counts events that arrive meanwhile and offers a way down', async () => {
    await startGame()
    const box = screen.getByRole('region', { name: 'แชท' })
    Object.defineProperties(box, { scrollHeight: { value: 2000 }, clientHeight: { value: 400 } })
    box.scrollTop = 100
    fireEvent.scroll(box)
    expect(screen.queryByRole('button', { name: /ข้อความใหม่/ })).toBeNull()
    await pass(10_000)
    expect(box.scrollTop).toBe(100)
    fireEvent.click(screen.getByRole('button', { name: /ข้อความใหม่/ }))
    expect(box.scrollTop).toBe(2000)
    expect(screen.queryByRole('button', { name: /ข้อความใหม่/ })).toBeNull()
  })
})

describe('a member’s own page', () => {
  const face = () => document.querySelector<HTMLElement>('.feed .face')!
  const count = () => document.querySelectorAll('.feed > li').length

  it('opens from the list or from a face in the chat, with the game held until it is closed', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    const speaker = nameOf(truth().lines[0]!.speaker)
    for (const opener of [face(), members().getByRole('button', { name: new RegExp(`^${speaker}`) })]) {
      fireEvent.click(opener)
      const page = screen.getByRole('dialog', { name: speaker })
      expect(page.textContent).toMatch(/ความเครียด \d+% นิ่ง/)
      expect([...page.querySelectorAll('.traits dt')].map((t) => t.textContent)).toEqual(['กล้า', 'ระแวง', 'ช่างพูด', 'เจ้าเล่ห์', 'ฉลาด'])
      const before = count()
      await pass(60_000)
      expect(count()).toBe(before)
      fireEvent.click(screen.getByRole('button', { name: 'เสร็จ' }))
      expect(screen.queryByRole('dialog')).toBeNull()
    }
    const before = count()
    await pass(20_000)
    expect(count()).toBeGreaterThan(before)
  })

  it('has every word and vote of theirs so far, and nobody else’s', async () => {
    await startGame()
    for (let i = 0; i < 45; i++) fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    const shownBy = (name: string) => [...document.querySelectorAll('.feed > .speech')].filter((li) => li.querySelector('.by b')!.textContent === name)
    for (const { name } of truth().state.players) {
      const spoken = shownBy(name).map((li) => li.querySelector('.bubble > p')!.textContent)
      withMember(name, (member) => {
        const record = [...member.getByRole('list', { name: /คำพูดและโหวต/ }).querySelectorAll('button > p')].map((p) => p.textContent)
        expect(record).toEqual(spoken)
      })
    }
  })

  it('leads back to where a line was said, and holds the game there', async () => {
    await startGame()
    for (let i = 0; i < 45; i++) fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    const speaker = nameOf(truth().lines[2]!.speaker)
    fireEvent.click(members().getByRole('button', { name: new RegExp(`^${speaker}`) }))
    const { text } = truth().lines[2]!
    fireEvent.click(screen.getByRole('button', { name: `ไปที่ข้อความ: ${text}` }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('.feed [data-found] .bubble > p')!.textContent).toBe(text)
    expect(document.activeElement).toBe(document.querySelector('.feed [data-found]'))
    const before = count()
    await pass(60_000)
    expect(count()).toBe(before)
  })

  it('closes on a click beside it, but not on one inside', async () => {
    await startGame()
    fireEvent.click(members().getByRole('button', { name: /^มะลิ/ }))
    fireEvent.click(screen.getByText('จดพิรุธ'))
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.click(screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes one guess, counts how many of each role are placed, and lets go of it again', async () => {
    await startGame()
    guess('มะลิ', 'หมาป่า')
    const mark = () => members().getByRole('button', { name: /^มะลิ/ }).querySelector('.guess')?.textContent
    expect(mark()).toBe('หมาป่า')
    withMember('แบงค์', (member) => {
      expect(roleButton(member, 'หมาป่า').textContent).toBe('หมาป่า 1/2')
      expect(roleButton(member, 'จอมเวท').textContent).toBe('จอมเวท 0/1')
    })
    guess('มะลิ', 'จอมเวท')
    expect(mark()).toBe('จอมเวท')
    guess('มะลิ', 'จอมเวท')
    expect(mark()).toBeUndefined()
  })

})

describe('the list of members', () => {
  it('shows how stressed everyone is as the game goes on, until they leave', async () => {
    const game = openCase(SEED, 'normal')
    if (!game.found) throw new Error('expected a game')
    const { stress, feed } = game.session
    await startGame()
    const moods = new Set<string | null>()
    for (let count = 1; count < feed.length; count++) {
      const dots = [...document.querySelectorAll('.members li')].map((row) => row.querySelector('.stress-dot'))
      dots.forEach((dot, id) => {
        if (dot === null) return expect(document.querySelectorAll('.members li')[id]!.querySelector('[data-out]')).not.toBeNull()
        expect(dot.getAttribute('aria-label')).toContain(`ความเครียด ${stress[count - 1]![id]}% `)
        moods.add(dot.getAttribute('data-mood'))
      })
      fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    }
    expect(moods.size).toBeGreaterThan(1)
  })

  it('shows who is speaking, and leaves what they say to the chat', async () => {
    const { lines } = truth()
    await startGame()
    for (const { speaker } of lines.slice(0, 5)) {
      fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
      const [row, ...others] = document.querySelectorAll('.members [data-speaking]')
      expect(others).toHaveLength(0)
      expect(row!.querySelector('b')!.textContent).toBe(nameOf(speaker))
      expect(document.querySelector('.members small')).toBeNull()
    }
  })
})

describe('what stands beside a name in the chat', () => {
  it('is a declared vote, a breakdown and a sharp rise in stress, each only when it happened', async () => {
    await startGame()
    watchToEnd()
    const lines = [...document.querySelectorAll('.feed > .speech')]
    const text = (line: Element, mark: string) => line.querySelector(`.by > ${mark}`)?.textContent
    for (const line of lines) {
      expect(text(line, '.ballot') !== undefined).toBe(line.hasAttribute('data-vote'))
      expect(text(line, '.burst')).toBe(line.hasAttribute('data-snapped') ? 'สติแตก!' : undefined)
      expect(text(line, '.rise') ?? 'เครียดขึ้น 10').toMatch(/^เครียดขึ้น [1-9]\d+$/)
    }
    const rises = lines.filter((line) => text(line, '.rise'))
    expect(rises.length).toBeGreaterThan(0)
    expect(rises.length).toBeLessThan(lines.length)
    expect(lines.some((line) => text(line, '.ballot'))).toBe(true)
  })
})

describe('an open vote', () => {
  it('is counted as people declare, and closed by the result', async () => {
    await startGame()
    const step = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    const counted = () => [...document.querySelectorAll('.pin strong')].reduce((sum, n) => sum + Number(n.textContent), 0)
    while (counted() === 0) step()
    expect(counted()).toBe(1)
    step()
    expect(counted()).toBe(2)
    while (!document.querySelector('.result')) step()
    expect(document.querySelector('.pin')).toBeNull()
  })
})

describe('stepping back', () => {
  it('takes the last message away and holds the game', async () => {
    await startGame()
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    const count = () => document.querySelectorAll('.feed > li').length
    expect(count()).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: 'ย้อนหนึ่งข้อความ' }))
    await pass(60_000)
    expect(count()).toBe(4)
    for (let i = 0; i < 9; i++) fireEvent.click(screen.getByRole('button', { name: 'ย้อนหนึ่งข้อความ' }))
    expect(count()).toBe(1)
  })
})

describe('the dots before a message', () => {
  const dots = () => document.querySelector('.typing')
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))

  it('show only while the game runs and someone is about to speak', async () => {
    await startGame()
    // The meeting comes first, then people introduce themselves.
    expect(dots()).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'หยุด' }))
    expect(dots()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'เล่นต่อ' }))
    expect(dots()).not.toBeNull()
    while (!document.querySelector('.whisper')) next()
    // At night it is a wolf without a name, and nobody types while the sun comes up.
    for (; document.querySelector('.watch')!.hasAttribute('data-night'); next()) if (dots()) expect(dots()!.textContent).toMatch(/^หมาป่า [12]กำลังพิมพ์$/)
  })

  it('are left out at high speed, and never read aloud', async () => {
    await startGame()
    next()
    expect(dots()!.getAttribute('aria-hidden')).toBe('true')
    expect(dots()!.textContent).toBe(`${nameOf(truth().lines[1]!.speaker)}กำลังพิมพ์`)
    fireEvent.click(screen.getByRole('radio', { name: 'เร็ว' }))
    expect(dots()).toBeNull()
  })
})

describe('sharing', () => {
  const finish = async () => {
    await startGame()
    watchToEnd()
    assign(truth().state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    fireEvent.click(screen.getByRole('button', { name: 'คัดลอกรหัส' }))
    await pass(0)
  }

  it('copies the code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await finish()
    expect(writeText).toHaveBeenCalledWith(SEED)
    expect(screen.getByRole('status').textContent).toContain('คัดลอกแล้ว')
  })

  it('says so when the browser refuses', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    await finish()
    expect(screen.getByRole('status').textContent).toContain('คัดลอกไม่ได้')
  })
})
