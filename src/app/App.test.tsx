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
    localStorage.setItem('watched-game-13', data)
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
  const width = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: () => {}, removeEventListener: () => {} }))
  beforeEach(() => width(false))
  afterEach(() => void vi.unstubAllGlobals())

  it('hold the game while something covers it, and wide ones do not', async () => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ใยความสัมพันธ์' }))
    expect(tab()).toBe('web')
    expect(screen.getByRole('button', { name: 'เล่นต่อ' })).toBeTruthy()
    cleanup()
    localStorage.clear()
    width(true)
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'ใยความสัมพันธ์' }))
    expect(screen.getByRole('button', { name: 'หยุด' })).toBeTruthy()
  })

  it.each(['ถัดไป', 'เล่นต่อ'])('%s goes back to the events so none are missed', async (button) => {
    await startGame()
    fireEvent.click(screen.getByRole('button', { name: 'สมุดจด' }))
    expect(tab()).toBe('notebook')
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(tab()).toBe('feed')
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

  it('looks the same whoever writes', async () => {
    await startGame()
    watchToEnd()
    const shells = chat().map((line) => {
      const copy = line.cloneNode(true) as HTMLElement
      copy.querySelector('h3')?.remove()
      copy.querySelector('.night-note')?.remove()
      copy.querySelector('p')!.innerHTML = ''
      return copy.outerHTML
    })
    expect(new Set(shells).size).toBe(1)
  })
})

describe('the web of ties', () => {
  const web = () => document.querySelector<HTMLElement>('.web')
  const openWeb = () => fireEvent.click(screen.getByRole('button', { name: 'ใยความสัมพันธ์' }))

  it('takes the place of the notebook, and gives it back with the notes in it', async () => {
    await startGame()
    fireEvent.change(screen.getByLabelText('โน้ตเรื่อง มะลิ'), { target: { value: 'แปลก' } })
    openWeb()
    expect(web()).not.toBeNull()
    expect(document.querySelector('.notebook')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'สมุดจด' }))
    expect(web()).toBeNull()
    expect(screen.getByDisplayValue('แปลก')).toBeTruthy()
  })

  it('has a thread for every friendship from the start, and more as people talk', async () => {
    await startGame()
    openWeb()
    expect(document.querySelectorAll('.web-board .thread[data-kind="friend"]')).toHaveLength(3)
    expect(document.querySelectorAll('.web-board .thread[data-kind="doubt"]')).toHaveLength(0)
    watchToEnd()
    expect(document.querySelectorAll('.web-board .thread[data-kind="doubt"]').length).toBeGreaterThan(0)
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

  it('makes way for the notebook when the answer still needs something in it', async () => {
    await startGame()
    openWeb()
    watchToEnd()
    fireEvent.click(submitButton())
    expect(screen.getByRole('alert').textContent).toContain('ยังไม่ได้แปะบท')
  })
})

describe('friends', () => {
  it('are named at the first meeting and on the stats card', async () => {
    const { state } = truth()
    await startGame()
    const [a, b] = state.friends[0]!.map((id) => state.players[id]!.name)
    expect(document.querySelector('.feed')!.textContent).toContain(`${a}กับ${b}`)
    fireEvent.click(screen.getAllByRole('button', { name: `ดูสเตตัสของ ${a}` })[0]!)
    expect(screen.getByRole('dialog').textContent).toContain(`เพื่อนกับ${b}`)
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

  it('puts a declared vote after the message, and the rise in stress after the vote', async () => {
    await startGame()
    watchToEnd()
    const ballots = [...document.querySelectorAll('.feed .ballot')]
    expect(ballots.length).toBeGreaterThan(0)
    for (const ballot of ballots) expect(ballot.previousElementSibling?.tagName).toBe('P')
    const both = ballots.filter((b) => b.parentElement!.querySelector('.rise'))
    expect(both.length).toBeGreaterThan(0)
    for (const ballot of both) expect(ballot.nextElementSibling?.className).toBe('rise')
  })

  it('marks the line where someone breaks down, between the message and the rise', async () => {
    await startGame()
    watchToEnd()
    for (const line of document.querySelectorAll('.feed > .speech[data-snapped]')) {
      expect(line.querySelector('.burst')!.textContent).toBe('สติแตก!')
      expect(line.querySelector('.burst')!.previousElementSibling?.tagName).toBe('P')
    }
    for (const badge of document.querySelectorAll('.burst')) expect(badge.closest('li')!.hasAttribute('data-snapped')).toBe(true)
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

describe('guessing from the roster', () => {
  const pick = (name: string) => screen.getByLabelText<HTMLSelectElement>(`เดาบทของ ${name}`)
  const inNotebook = (name: string) => screen.getByLabelText<HTMLSelectElement>(`บทของ ${name}`)

  it('shares every guess with the notebook, both ways', async () => {
    await startGame()
    fireEvent.change(pick('มะลิ'), { target: { value: 'wolf' } })
    expect(inNotebook('มะลิ').value).toBe('wolf')
    expect(pick('มะลิ').closest('li')!.querySelector('.chip')!.textContent).toBe('หมาป่า')
    fireEvent.change(inNotebook('มะลิ'), { target: { value: '' } })
    expect(pick('มะลิ').value).toBe('')
    expect(pick('มะลิ').closest('li')!.querySelector('.chip')!.textContent).toBe('เดาบท')
  })

  it('counts how many of each role are placed, without the notebook in view', async () => {
    await startGame()
    fireEvent.change(pick('มะลิ'), { target: { value: 'wolf' } })
    const options = [...pick('ภูผา').options].map((o) => o.textContent)
    expect(options).toContain('หมาป่า 1/2')
    expect(options).toContain('ผู้หยั่งรู้ 0/1')
  })

  it('does not stop the game or leave the feed', async () => {
    await startGame()
    fireEvent.change(pick('มะลิ'), { target: { value: 'seer' } })
    const before = document.querySelectorAll('.feed > li').length
    await pass(20_000)
    expect(document.querySelectorAll('.feed > li').length).toBeGreaterThan(before)
    expect(document.querySelector('.watch')!.getAttribute('data-tab')).toBe('feed')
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
