// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useNearScrollport } from '../src/client/chat/near-scrollport.ts'

type Callback = (records: Array<{ target: Element; isIntersecting: boolean }>) => void

/** Records every IntersectionObserver the hook builds, so a test can fire entries by hand. */
class FakeObserver {
  static made: FakeObserver[] = []
  readonly observed = new Set<Element>()
  constructor(readonly callback: Callback, readonly options: { root: Element; rootMargin: string }) {
    FakeObserver.made.push(this)
  }

  observe(target: Element): void { this.observed.add(target) }
  unobserve(target: Element): void { this.observed.delete(target) }
  fire(target: Element, isIntersecting: boolean): void {
    act(() => { this.callback([{ target, isIntersecting }]) })
  }
}

function seat(root: Element | null): HTMLElement {
  const row = document.createElement('div')
  if (root === null) document.body.append(row)
  else root.append(row)
  return row
}

function scrollport(): HTMLElement {
  const host = document.createElement('div')
  host.setAttribute('data-conversation-scroll', '')
  document.body.append(host)
  return host
}

beforeEach(() => {
  FakeObserver.made = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('useNearScrollport', () => {
  it('reports near at once without IntersectionObserver', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('IntersectionObserver', undefined)
    const ref = { current: seat(scrollport()) }
    const { result } = renderHook(() => useNearScrollport(ref, true))
    expect(result.current).toBe(true)
  })

  it('stays far until the row nears the scrollport, then stays near', () => {
    const host = scrollport()
    const ref = { current: seat(host) }
    const { result } = renderHook(() => useNearScrollport(ref, true))
    expect(result.current).toBe(false)
    const [observer] = FakeObserver.made
    expect(observer?.options).toEqual({ root: host, rootMargin: '100% 0px' })
    observer?.fire(ref.current, false)
    expect(result.current).toBe(false)
    observer?.fire(ref.current, true)
    expect(result.current).toBe(true)
    expect(observer?.observed.size).toBe(0)
  })

  it('shares one observer between rows of the same scrollport', () => {
    const host = scrollport()
    const first = { current: seat(host) }
    const second = { current: seat(host) }
    const a = renderHook(() => useNearScrollport(first, true))
    const b = renderHook(() => useNearScrollport(second, true))
    expect(FakeObserver.made).toHaveLength(1)
    FakeObserver.made[0]?.fire(second.current, true)
    expect(a.result.current).toBe(false)
    expect(b.result.current).toBe(true)
  })

  it('stops watching when the row unmounts', () => {
    const ref = { current: seat(scrollport()) }
    const view = renderHook(() => useNearScrollport(ref, true))
    view.unmount()
    expect(FakeObserver.made[0]?.observed.size).toBe(0)
  })

  it('reports near when the row sits outside any conversation scrollport', () => {
    const ref = { current: seat(null) }
    const { result } = renderHook(() => useNearScrollport(ref, true))
    expect(result.current).toBe(true)
    expect(FakeObserver.made).toHaveLength(0)
  })

  it('watches nothing while disabled or before the row exists', () => {
    const off = renderHook(() => useNearScrollport({ current: seat(scrollport()) }, false))
    const empty = renderHook(() => useNearScrollport({ current: null }, true))
    expect(off.result.current).toBe(false)
    expect(empty.result.current).toBe(false)
    expect(FakeObserver.made).toHaveLength(0)
  })
})
