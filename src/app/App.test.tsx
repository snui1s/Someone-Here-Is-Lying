// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../engine/types.ts'
import { curate } from '../sim/curate.ts'
import { App } from './App.tsx'

const SEED = 'ui-test'
const consoleMethods = ['log', 'info', 'warn', 'error', 'debug'] as const

beforeEach(() => {
  localStorage.clear()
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
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

function truth() {
  const result = curate(SEED, 'normal')
  if (!result.found) throw new Error('expected a game')
  return result.game
}
async function startGame() {
  render(<App />)
  fireEvent.change(screen.getByLabelText(/รหัสเกม/), { target: { value: SEED } })
  fireEvent.click(screen.getByRole('button', { name: 'เริ่มดูเกม' }))
  await pass(60)
}
function watchToEnd(each: () => void = () => {}) {
  for (let next = screen.queryByRole('button', { name: 'ถัดไป' }); next; next = screen.queryByRole('button', { name: 'ถัดไป' })) {
    each()
    fireEvent.click(next)
  }
  each()
}
const assign = (roles: readonly Role[]) =>
  truth().state.players.forEach(({ id, name }) =>
    fireEvent.change(screen.getByLabelText(`บทของ ${name}`), { target: { value: roles[id] } }),
  )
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
  it('says how many players still have no role', async () => {
    await startGame()
    watchToEnd()
    fireEvent.click(submitButton())
    expect(screen.getByRole('alert').textContent).toBe('ยังไม่ได้แปะบทอีก 10 คน')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says which roles are over or short once everyone has one', async () => {
    await startGame()
    watchToEnd()
    assign(truth().state.players.map((): Role => 'villager'))
    fireEvent.click(submitButton())
    const alert = screen.getByRole('alert').textContent
    expect(alert).toContain('หมาป่า ขาด 2')
    expect(alert).toContain('ชาวบ้าน เกิน 5')
    expect(screen.queryByRole('dialog')).toBeNull()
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
    expect(page).toContain('ถูก 10 จาก 10')
    expect(page).toContain('เบาะแสสำคัญ')
    for (const t of thoughts) expect(page).toContain(t.text)
  })

  it('keeps notes while the game runs', async () => {
    await startGame()
    fireEvent.change(screen.getByLabelText('โน้ตเรื่อง มะลิ'), { target: { value: 'โหวตแปลก' } })
    watchToEnd()
    expect(screen.getByDisplayValue('โหวตแปลก')).toBeTruthy()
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
    fireEvent.change(screen.getByLabelText('บทของ มะลิ'), { target: { value: 'wolf' } })
    fireEvent.change(screen.getByLabelText('โน้ตเรื่อง มะลิ'), { target: { value: 'โหวตแปลก' } })
    const before = items()
    reload()
    expect(items()).toBe(before)
    expect(screen.getByText(`รหัส ${SEED}`)).toBeTruthy()
    expect(screen.getByLabelText<HTMLSelectElement>('บทของ มะลิ').value).toBe('wolf')
    expect(screen.getByDisplayValue('โหวตแปลก')).toBeTruthy()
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
    expect(screen.getByRole('button', { name: 'เริ่มดูเกม' })).toBeTruthy()
  })

  it('does not allow a second answer', async () => {
    await startGame()
    watchToEnd()
    assign(truth().state.players.map((p) => p.role))
    fireEvent.click(submitButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ส่งคำตอบ' }))
    reload()
    expect(screen.getByRole('button', { name: 'เริ่มดูเกม' })).toBeTruthy()
  })

  it.each(['{', '{}', '{"seed":"x","difficulty":"normal","count":-1,"guesses":[],"texts":[]}'])('ignores damaged data %s', (data) => {
    localStorage.setItem('watched-game-6', data)
    render(<App />)
    expect(screen.getByRole('button', { name: 'เริ่มดูเกม' })).toBeTruthy()
  })
})

describe('keyboard focus', () => {
  it('moves to the heading of each new screen', async () => {
    await startGame()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'ใครคือหมาป่า' }))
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
  const tab = () => document.querySelector('.watch')!.getAttribute('data-tab')

  it.each(['ถัดไป', 'เล่นต่อ'])('%s goes back to the events so none are missed', async (button) => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'สมุดจด' }))
    expect(tab()).toBe('notebook')
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(tab()).toBe('feed')
  })
})

describe('reading back', () => {
  it('counts events that arrive meanwhile and offers a way down', async () => {
    await startGame()
    const box = screen.getByRole('region', { name: 'เหตุการณ์ในเกม' })
    Object.defineProperties(box, { scrollHeight: { value: 2000 }, clientHeight: { value: 400 } })
    box.scrollTop = 100
    fireEvent.scroll(box)
    expect(screen.queryByRole('button', { name: /เหตุการณ์ใหม่/ })).toBeNull()
    await pass(10_000)
    expect(box.scrollTop).toBe(100)
    fireEvent.click(screen.getByRole('button', { name: /เหตุการณ์ใหม่/ }))
    expect(box.scrollTop).toBe(2000)
    expect(screen.queryByRole('button', { name: /เหตุการณ์ใหม่/ })).toBeNull()
  })
})

describe('role powers', () => {
  it('can be looked up while watching, with the game held', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ดูพลังของแต่ละบท' }))
    expect(screen.getByRole('dialog').textContent).toContain('ตรวจคืนละ 1 คน')
    const before = document.querySelectorAll('.feed > li').length
    await pass(60_000)
    expect(document.querySelectorAll('.feed > li').length).toBe(before)
  })
})

describe('player stats', () => {
  const roster = () => within(screen.getByRole('list', { name: 'สถานะผู้เล่น' }))

  const card = () => screen.queryByRole('dialog')
  const areas = () => [roster(), within(document.querySelector<HTMLElement>('.feed')!), within(document.querySelector<HTMLElement>('.notebook')!)]
  const face = (area: ReturnType<typeof roster>, index = 0) => area.getAllByRole('button', { name: /^ดูสเตตัสของ/ })[index]!
  const nameOn = (button: HTMLElement) => button.getAttribute('aria-label')!.replace('ดูสเตตัสของ ', '')

  it('open beside the picture from the roster, a message or the notebook, without stopping the game', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    for (const area of areas()) {
      const button = face(area)
      fireEvent.click(button)
      expect(card()!.getAttribute('aria-label')).toBe(nameOn(button))
      expect(card()!.tagName).not.toBe('DIALOG')
      expect(within(card()!).getAllByRole('meter').map((m) => m.getAttribute('aria-label'))).toEqual(['ความเครียด', 'ความกล้า', 'ความระแวง', 'ความช่างพูด', 'ความเจ้าเล่ห์'])
      const before = document.querySelectorAll('.feed > li').length
      await pass(20_000)
      expect(document.querySelectorAll('.feed > li').length).toBeGreaterThan(before)
      expect(card()).not.toBeNull()
      fireEvent.pointerDown(document.querySelector('.feed-pane')!)
      expect(card()).toBeNull()
    }
  })

  it('switch between players, and close on a second click or Escape', async () => {
    await startGame()
    const [first, second] = [face(roster()), face(roster(), 1)]
    fireEvent.click(first)
    fireEvent.pointerDown(second)
    fireEvent.click(second)
    expect(card()!.getAttribute('aria-label')).toBe(nameOn(second))
    fireEvent.click(second)
    expect(card()).toBeNull()
    fireEvent.click(first)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(card()).toBeNull()
  })

  it('show on hover and go away after the mouse leaves, unless clicked', async () => {
    await startGame()
    const button = face(roster())
    fireEvent.pointerEnter(button, { pointerType: 'mouse' })
    await pass(400)
    expect(card()).not.toBeNull()
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
    fireEvent.pointerEnter(card()!, { pointerType: 'mouse' })
    await pass(1000)
    expect(card()).not.toBeNull()
    fireEvent.pointerLeave(card()!, { pointerType: 'mouse' })
    await pass(1000)
    expect(card()).toBeNull()
    fireEvent.pointerEnter(button, { pointerType: 'mouse' })
    await pass(400)
    fireEvent.click(button)
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
    await pass(1000)
    expect(card()).not.toBeNull()
  })

  it('writes the rise in stress after a line, only when there is one', async () => {
    await startGame()
    watchToEnd()
    const lines = [...document.querySelectorAll('.feed > .speech')]
    const marks = lines.flatMap((l) => l.querySelector('.rise')?.textContent ?? [])
    expect(marks.length).toBeGreaterThan(0)
    expect(marks.length).toBeLessThan(lines.length)
    for (const mark of marks) expect(mark).toMatch(/^\+[1-9]\d* ความเครียด$/)
  })
})

describe('folding the notebook', () => {
  const watch = () => document.querySelector('.watch')!

  it('hides it, brings it back and keeps the notes', async () => {
    await startGame()
    fireEvent.change(screen.getByLabelText('โน้ตเรื่อง มะลิ'), { target: { value: 'แปลก' } })
    const toggle = screen.getByRole('button', { name: 'ซ่อนสมุดจด' })
    expect(toggle.textContent).toBe('')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(watch().getAttribute('data-notebook')).toBe('folded')
    fireEvent.click(screen.getByRole('button', { name: 'เปิดสมุดจด' }))
    expect(watch().getAttribute('data-notebook')).toBe('open')
    expect(screen.getByDisplayValue('แปลก')).toBeTruthy()
  })

  it('opens by itself when the answer still needs something in it', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ซ่อนสมุดจด' }))
    watchToEnd()
    fireEvent.click(submitButton())
    expect(watch().getAttribute('data-notebook')).toBe('open')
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
    vi.unstubAllGlobals()
  })

  it('says so when the browser refuses', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    await finish()
    expect(screen.getByRole('status').textContent).toContain('คัดลอกไม่ได้')
    vi.unstubAllGlobals()
  })
})
