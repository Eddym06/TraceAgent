// @vitest-environment jsdom
/** The link between a chat and its subagents' browsers: the notice in the lead's chat, the open tab in the child's. */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { SubagentBrowserChip, type SubagentBrowserChipProps } from '../src/client/SubagentBrowserChip.tsx'

const kid = (id: string, running = true, parentId = 'lead') => ({ id, origin: 'subagent', parentId, running })

/** Answers per path; a missing one is an unreachable Host. */
let routes: Record<string, unknown>
let requests: string[]

beforeEach(() => {
  vi.useFakeTimers()
  routes = {}
  requests = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url)
    if (!(url in routes)) throw new TypeError('offline')
    return { ok: routes[url] !== null, json: async () => routes[url] }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function mount(sessionId: string, rows: ReturnType<typeof kid>[]) {
  const openChild = vi.fn()
  const openOnce = vi.fn()
  const element = (list: ReturnType<typeof kid>[]) => {
    const state = { byId: Object.fromEntries(list.map(row => [row.id, row])) }
    const useSessions = (select: (value: unknown) => unknown) => select(state)
    const props = { sessionId, useSessions, openChild, openOnce, t: makeTranslate(en) }
    return <SubagentBrowserChip {...props as unknown as SubagentBrowserChipProps} />
  }
  const view = render(element(rows))
  return { ...view, openChild, openOnce, update: (list: ReturnType<typeof kid>[]) => { view.rerender(element(list)) } }
}

const settle = async (ms = 0): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

describe('in the chat that leads subagents', () => {
  it('names a working subagent that browses, enters its chat, and goes when it stops', async () => {
    routes['/_ta/browser/open'] = { sessions: [] }
    const { container, getByRole, openChild, update } = mount('lead', [kid('a'), kid('b'), kid('idle', false), kid('other', true, 'someone')])
    await settle()
    expect(container.innerHTML).toBe('')
    routes['/_ta/browser/open'] = { sessions: ['b', 'idle', 'other', 'lead'] }
    await settle(2_000)
    expect(container.textContent).toBe(en['subagent.browsing.one'])
    fireEvent.click(getByRole('button'))
    expect(openChild).toHaveBeenCalledWith('lead', 'b')
    routes['/_ta/browser/open'] = { sessions: ['a', 'b'] }
    await settle(2_000)
    expect(container.textContent).toBe('2 subagents browsing')
    update([kid('a', false), kid('b', false)])
    expect(container.innerHTML).toBe('')
    const reads = requests.length
    await settle(10_000)
    expect(requests).toHaveLength(reads)
  })

  it('asks nothing without a working subagent, and shows nothing when the Host cannot answer', async () => {
    mount('lead', [kid('a', false)])
    await settle(4_000)
    expect(requests).toEqual([])
    cleanup()
    const { container } = mount('lead', [kid('a')])
    await settle()
    routes['/_ta/browser/open'] = null
    await settle(2_000)
    expect(container.innerHTML).toBe('')
  })

  it('drops an answer that arrives after the chat is left', async () => {
    routes['/_ta/browser/open'] = { sessions: ['a'] }
    const { container, unmount } = mount('lead', [kid('a')])
    unmount()
    await settle()
    expect(container.innerHTML).toBe('')
  })
})

describe('in a subagent\'s own chat', () => {
  const status = '/_ta/browser/s/a/status'

  it.each([[{ open: true }, 1], [{ open: false, ended: true }, 1], [{ open: false }, 0], [null, 0]])('with status %j opens the tab %i times', async (answer, times) => {
    routes[status] = answer
    const { container, openOnce } = mount('a', [kid('a')])
    await settle()
    expect(openOnce).toHaveBeenCalledTimes(times)
    expect(container.innerHTML).toBe('')
  })

  it('does not open a tab in the chat the user moved to', async () => {
    routes[status] = { open: true }
    const { openOnce, unmount } = mount('a', [kid('a')])
    unmount()
    await settle()
    expect(openOnce).not.toHaveBeenCalled()
  })
})
