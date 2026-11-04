// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTaskIslandVisible } from '../src/client/skeleton/use-task-island-visible.ts'

type IntersectionCallback = (entries: Partial<IntersectionObserverEntry>[]) => void

let callback: IntersectionCallback
let observed: Set<Element>
let disconnected = 0

class FakeIntersectionObserver {
  constructor(cb: IntersectionCallback) {
    callback = cb
  }

  observe(element: Element): void { observed.add(element) }
  unobserve(element: Element): void { observed.delete(element) }
  disconnect(): void { disconnected += 1 }
}

function mountScroller(): HTMLElement {
  document.body.innerHTML = '<div data-conversation-scroll></div>'
  return document.querySelector<HTMLElement>('[data-conversation-scroll]')!
}

function addIsland(parent: HTMLElement): HTMLElement {
  const island = document.createElement('section')
  island.setAttribute('data-task-island', '')
  parent.append(island)
  return island
}

/** Let the MutationObserver deliver and the animation frame that coalesces its sync run. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 40))
  })
}

beforeEach(() => {
  observed = new Set()
  disconnected = 0
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('useTaskIslandVisible', () => {
  it('reports false without a scroll area or without IntersectionObserver', () => {
    document.body.innerHTML = ''
    expect(renderHook(() => useTaskIslandVisible()).result.current).toBe(false)
    mountScroller()
    vi.stubGlobal('IntersectionObserver', undefined)
    expect(renderHook(() => useTaskIslandVisible()).result.current).toBe(false)
  })

  it('follows the island in and out of view', () => {
    const scroller = mountScroller()
    const island = addIsland(scroller)
    const view = renderHook(() => useTaskIslandVisible())
    expect(observed.has(island)).toBe(true)
    expect(view.result.current).toBe(false)
    act(() => { callback([{ target: island, isIntersecting: true }]) })
    expect(view.result.current).toBe(true)
    act(() => { callback([{ target: island, isIntersecting: false }]) })
    expect(view.result.current).toBe(false)
  })

  it('starts watching an island that mounts later and drops one that unmounts', async () => {
    const scroller = mountScroller()
    const view = renderHook(() => useTaskIslandVisible())
    expect(observed.size).toBe(0)
    const island = addIsland(scroller)
    addIsland(scroller).remove()
    await settle()
    expect(observed.has(island)).toBe(true)
    act(() => { callback([{ target: island, isIntersecting: true }]) })
    expect(view.result.current).toBe(true)
    island.remove()
    await settle()
    expect(observed.has(island)).toBe(false)
    expect(view.result.current).toBe(false)
  })

  it('stops observing on unmount', () => {
    const scroller = mountScroller()
    addIsland(scroller)
    const view = renderHook(() => useTaskIslandVisible())
    view.unmount()
    expect(disconnected).toBe(1)
  })
})
