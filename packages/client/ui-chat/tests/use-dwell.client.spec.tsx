// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { liveHoldMs, useDwell, useLiveDwell, type LivePair } from '../src/client/chat/use-dwell.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const mount = (initial: string, active = true) =>
  renderHook(({ value, on }) => useDwell(value, 800, on), { initialProps: { value: initial, on: active } })
const wait = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms) }) }

describe('useDwell', () => {
  it('holds a value for the minimum time before the next one replaces it', () => {
    const view = mount('a')
    wait(300)
    view.rerender({ value: 'b', on: true })
    expect(view.result.current).toBe('a')
    wait(499)
    expect(view.result.current).toBe('a')
    wait(1)
    expect(view.result.current).toBe('b')
  })

  it('switches at once when the current value has already been shown long enough', () => {
    const view = mount('a')
    wait(1000)
    view.rerender({ value: 'b', on: true })
    wait(0)
    expect(view.result.current).toBe('b')
  })

  it('shows quick changes one after another, each for the minimum time', () => {
    const view = mount('a')
    view.rerender({ value: 'b', on: true })
    view.rerender({ value: 'c', on: true })
    wait(800)
    expect(view.result.current).toBe('b')
    wait(799)
    expect(view.result.current).toBe('b')
    wait(1)
    expect(view.result.current).toBe('c')
  })

  it('drops the oldest waiting values so the display never lags far behind', () => {
    const view = mount('a')
    for (const value of ['b', 'c', 'd', 'e', 'f']) view.rerender({ value, on: true })
    const seen: string[] = []
    for (let step = 0; step < 6; step += 1) {
      wait(800)
      if (seen.at(-1) !== view.result.current) seen.push(view.result.current)
    }
    expect(seen).toEqual(['d', 'e', 'f'])
  })

  it('ignores a repeat of the value already waiting or shown', () => {
    const view = mount('a')
    view.rerender({ value: 'a', on: true })
    wait(1000)
    expect(view.result.current).toBe('a')
  })

  it('shows the latest value at once while inactive and drops what was waiting', () => {
    const view = mount('a')
    view.rerender({ value: 'b', on: true })
    view.rerender({ value: 'c', on: false })
    expect(view.result.current).toBe('c')
    wait(2000)
    view.rerender({ value: 'c', on: true })
    expect(view.result.current).toBe('c')
  })

  it('stops its timer when unmounted', () => {
    const view = mount('a')
    view.rerender({ value: 'b', on: true })
    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('liveHoldMs', () => {
  it('keeps thinking and generic work short, a terminal command at one second, and every other action at two', () => {
    expect(liveHoldMs({ label: '', kind: 'reasoning' })).toBe(800)
    expect(liveHoldMs({ label: '', kind: 'tool' })).toBe(800)
    expect(liveHoldMs({ label: '', kind: 'other' })).toBe(800)
    expect(liveHoldMs({ label: '', kind: 'command' })).toBe(1000)
    expect(liveHoldMs({ label: '', kind: 'test' })).toBe(1000)
    for (const kind of ['read', 'search', 'web', 'browser', 'edit', 'create', 'subagent', 'memory', 'plan'] as const) {
      expect(liveHoldMs({ label: '', kind })).toBe(2000)
    }
  })
})

describe('useLiveDwell', () => {
  const pair = (kind: LivePair['kind'], label: string = kind): LivePair => ({ kind, label })
  const mountLive = (initial: LivePair) =>
    renderHook(({ value }) => useLiveDwell(value, true), { initialProps: { value: initial } })

  it('keeps a quick action on screen for two seconds even when the tools run ahead', () => {
    const view = mountLive(pair('read'))
    view.rerender({ value: pair('edit') })
    wait(1999)
    expect(view.result.current.kind).toBe('read')
    wait(1)
    expect(view.result.current.kind).toBe('edit')
  })

  it('moves on from a terminal command after one second', () => {
    const view = mountLive(pair('command'))
    view.rerender({ value: pair('read') })
    wait(1000)
    expect(view.result.current.kind).toBe('read')
  })

  it('treats a repeated action as one step and shows the next action after the hold', () => {
    const view = mountLive(pair('read', 'a'))
    view.rerender({ value: pair('read', 'b') })
    view.rerender({ value: pair('read', 'c') })
    view.rerender({ value: pair('edit') })
    wait(2000)
    expect(view.result.current.kind).toBe('edit')
  })

  it('lets repeats extend a step but never past five seconds while another action waits', () => {
    const view = mountLive(pair('read', 'a'))
    for (let step = 1; step <= 3; step += 1) {
      wait(1500)
      view.rerender({ value: pair('read', `r${String(step)}`) })
    }
    view.rerender({ value: pair('edit') })
    wait(499)
    expect(view.result.current.kind).toBe('read')
    wait(1)
    expect(view.result.current.kind).toBe('edit')
  })

  it('keeps repeating the same action until a new one appears', () => {
    const view = mountLive(pair('read', 'a'))
    wait(8000)
    view.rerender({ value: pair('read', 'b') })
    wait(8000)
    expect(view.result.current.kind).toBe('read')
    expect(view.result.current.label).toBe('b')
  })
})
