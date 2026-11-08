// @vitest-environment jsdom
/** Backdrop drift: sampled motion, gated by visibility and reduced motion. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { BackdropDrift, easeInOut } from '../src/client/BackdropDrift.tsx'

interface MediaQuery {
  matches: boolean
  addEventListener: (type: string, listener: () => void) => void
  removeEventListener: (type: string, listener: () => void) => void
  set: (next: boolean) => void
  listeners: Set<() => void>
}

const resizes: Array<() => void> = []
const size = { width: 1440, height: 900 }
let hidden = false

function mediaQuery(reduced: boolean): MediaQuery {
  const listeners = new Set<() => void>()
  const query: MediaQuery = {
    matches: reduced,
    addEventListener: (_type, listener) => { listeners.add(listener) },
    removeEventListener: (_type, listener) => { listeners.delete(listener) },
    set: (next) => {
      query.matches = next
      for (const listener of listeners) listener()
    },
    listeners,
  }
  return query
}

/** Mounts the layer with a controlled size, motion query and document visibility. */
function mount(reduced = false): { layer: HTMLElement; motion: MediaQuery; unmount: () => void } {
  const motion = mediaQuery(reduced)
  vi.stubGlobal('matchMedia', () => motion)
  const { container, unmount } = render(<BackdropDrift />)
  return { layer: container.firstElementChild as HTMLElement, motion, unmount }
}

/** Parses the translate values the driver wrote, in CSS pixels. */
function shift(layer: HTMLElement): { x: number; y: number } {
  const match = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0\)/.exec(layer.style.transform)
  expect(match).not.toBeNull()
  return { x: Number(match?.[1]), y: Number(match?.[2]) }
}

beforeEach(() => {
  vi.useFakeTimers()
  resizes.length = 0
  hidden = false
  size.width = 1440
  size.height = 900
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => size.width,
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => size.height,
  })
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) {
      resizes.push(callback)
    }

    observe(): void {}

    unobserve(): void {}

    disconnect(): void {}
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 })
})

describe('easeInOut', () => {
  it('pins both ends and stays monotonic', () => {
    expect(easeInOut(0)).toBe(0)
    expect(easeInOut(1)).toBe(1)
    let previous = 0
    for (let step = 1; step <= 20; step += 1) {
      const eased = easeInOut(step / 20)
      expect(eased).toBeGreaterThanOrEqual(previous)
      previous = eased
    }
  })

  it('slows down at both ends of the sweep', () => {
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 5)
    expect(easeInOut(0.25)).toBeLessThan(0.25)
    expect(easeInOut(0.75)).toBeGreaterThan(0.75)
  })
})

describe('BackdropDrift', () => {
  it('starts at the near end of the sweep, snapped to whole device pixels', () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 })
    const { layer } = mount()
    expect(layer.style.transform).toBe('translate3d(-21.5px, -9px, 0)')
    expect(layer.style.willChange).toBe('transform')
  })

  it('advances on its own timer instead of once per refresh', () => {
    const { layer } = mount()
    expect(shift(layer).x).toBe(-22)
    act(() => { vi.advanceTimersByTime(8_000) })
    const after = shift(layer)
    expect(after.x).toBeGreaterThan(-22)
    expect(after.y).toBeGreaterThan(-9)
  })

  it('falls back to a device ratio of one when the window reports none', () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 0 })
    const { layer } = mount()
    expect(layer.style.transform).toBe('translate3d(-22px, -9px, 0)')
  })

  it('travels back once the sweep passes the far end', () => {
    const { layer } = mount()
    act(() => { vi.advanceTimersByTime(60_000) })
    const { x, y } = shift(layer)
    expect(x).toBeGreaterThan(0)
    expect(y).toBeGreaterThan(0)
  })

  it('holds still while the document is hidden and resumes when it is visible', () => {
    hidden = true
    const { layer } = mount()
    expect(layer.style.transform).toBe('')
    expect(layer.style.willChange).toBe('')

    hidden = false
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(layer.style.transform).toBe('translate3d(-22px, -9px, 0)')
    expect(layer.style.willChange).toBe('transform')

    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    act(() => { vi.advanceTimersByTime(8_000) })
    expect(shift(layer).x).toBeGreaterThan(-22)
  })

  it('holds still under reduced motion and resumes when the preference lifts', () => {
    const { layer, motion } = mount(true)
    expect(layer.style.transform).toBe('')

    act(() => { motion.set(false) })
    expect(layer.style.transform).toBe('translate3d(-22px, -9px, 0)')

    act(() => { motion.set(true) })
    expect(layer.style.willChange).toBe('')
    act(() => { vi.advanceTimersByTime(8_000) })
    expect(shift(layer).x).toBe(-22)
  })

  it('re-reads its size after a resize', () => {
    const { layer } = mount()
    size.width = 2000
    size.height = 1000
    const [resize] = resizes
    act(() => { resize?.() })
    act(() => { vi.advanceTimersByTime(48_000) })
    expect(shift(layer).x).toBeCloseTo(30, 0)
    expect(shift(layer).y).toBeCloseTo(10, 0)
  })

  it('stays static where the environment has no media queries', () => {
    vi.stubGlobal('matchMedia', undefined)
    const { container } = render(<BackdropDrift />)
    const layer = container.firstElementChild as HTMLElement
    act(() => { vi.advanceTimersByTime(8_000) })
    expect(layer.style.transform).toBe('')
  })

  it('stops the timer and drops its listeners when unmounted', () => {
    const { layer, motion, unmount } = mount()
    const before = layer.style.transform
    unmount()
    expect(layer.style.willChange).toBe('')
    expect(motion.listeners.size).toBe(0)
    act(() => { vi.advanceTimersByTime(8_000) })
    expect(layer.style.transform).toBe(before)
  })
})
