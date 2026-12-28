/**
 * The plugin's registrations, and their removal when the plugin goes.
 *
 * The tab registry is real; the slot, locale, sidebar, and theme faces are recorders, because what matters is
 * what was handed to them: one body seat and one title seat under the type's id, one keyed row per
 * `browser_*` wire name, and an opener that acts once per session.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { ComponentType } from 'react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { Context } from '@eddym06/cordis'
import { SidebarRightTabRegistry } from '@eddym06/traceagent-client-ui-sidebar-right/src/client/tab-registry.ts'
import { BROWSER_ID, BROWSER_KIND } from '../src/client/definition.tsx'
import { apply, inject } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'
import { BrowserTitle } from '../src/client/BrowserTitle.tsx'
import { BROWSER_TOOLS } from '../src/client/BrowserRow.tsx'
import type { SubagentBrowserChipInjected } from '../src/client/SubagentBrowserChip.tsx'
import { en, es } from '../src/client/locales.ts'

interface Recorded {
  name: string
  key: string
  locale: string
  component: unknown
}

// Each plugin listens for clicks on the document, so one left running would answer for the next test.
const booted: { dispose(): Promise<unknown> }[] = []

async function boot(scheme: 'dark' | 'light' = 'dark') {
  const ctx = new Context()
  const tabs = new SidebarRightTabRegistry(ctx)
  const registered: Recorded[] = []
  const slots = {
    inject: vi.fn((_name: string, register: () => Iterable<() => void> | (() => void)) => {
      const result = register()
      if (typeof result === 'function') return result
      const disposers = [...result]
      return () => { for (const dispose of disposers) dispose() }
    }),
    register: vi.fn((options: Omit<Recorded, 'component'>, component: unknown) => {
      const entry: Recorded = { ...options, component }
      registered.push(entry)
      return () => { registered.splice(registered.indexOf(entry), 1) }
    }),
  }
  const dictionaries = new Map<string, unknown>()
  const locale = {
    bind: vi.fn(() => (key: string) => key),
    register: vi.fn((ns: string, dicts: unknown, extra?: unknown) => {
      if (extra === undefined) dictionaries.set(ns, dicts) // the 3-arg form is a single extra language
      return () => { dictionaries.delete(ns) }
    }),
  }
  const openTab = vi.fn()
  const theme = { current: scheme, getTheme: () => ({ active: { colorScheme: theme.current } }) }
  ctx.provide('sidebarRightTabs', tabs as never)
  const openTabIn = vi.fn()
  ctx.provide('sidebarRight', { openTab, openTabIn } as never)
  const sessions = {
    refreshSubagents: vi.fn(async () => {}),
    openSubagent: vi.fn(),
    list: { getSnapshot: () => ({ subagentsByParent: { lead: { entries: [{ kind: 'child', id: 'kid', mode: 'continuable' }, { kind: 'diagnostic', id: 'broken' }] } } }) },
  }
  ctx.provide('sessions', sessions as never)
  ctx.provide('slots', slots as never)
  ctx.provide('locale', locale as never)
  ctx.provide('theme', theme as never)
  // The stored choice behind the Settings toggle: a snapshot the test moves by hand.
  const stored = { value: undefined as { persistentProfile?: boolean } | undefined }
  const listeners = new Set<() => void>()
  const writes: [string, unknown][] = []
  ctx.provide('settingsScope', {
    bind: () => ({
      getSnapshot: () => ({ status: 'ready', value: stored.value }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      set: async (field: string, value: unknown) => {
        writes.push([field, value])
        stored.value = { persistentProfile: value as boolean }
        for (const listener of listeners) listener()
      },
    }),
  } as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  booted.push(fiber)
  return { ctx, sessions, tabs, registered, dictionaries, fiber, openTab, openTabIn, theme, stored, writes, listeners }
}

afterEach(async () => {
  cleanup()
  for (const fiber of booted.splice(0)) await fiber.dispose()
})

describe('ui-sidebar-browser apply', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('registers the type, its dictionaries, and the body and title seats under the type\'s id', async () => {
    const { tabs, registered, dictionaries } = await boot()
    const definition = tabs.get(BROWSER_KIND)
    expect(definition?.id).toBe(BROWSER_ID)
    expect(definition?.priority).toBe('builtin')
    expect(definition?.title('sidebar://browser')).toBe('type.label')
    expect(definition?.guide?.map(entry => [entry.order, entry.title(), entry.description?.()]))
      .toEqual([[20, 'guide.title', 'guide.description']])
    expect(dictionaries.get('sidebarBrowser')).toEqual({ en, es })
    const seats = registered.filter(entry => entry.name !== 'tool.call.toolview'
      && entry.name !== 'settings.general.item' && entry.name !== 'conversation.session.header.actions' && entry.name !== 'sidebar.right.overview.more')
    expect(seats.map(entry => [entry.name, entry.key, entry.locale, entry.component === BrowserTitle])).toEqual([
      ['sidebar.right.pane.tab', BROWSER_ID, 'sidebarBrowser', false],
      ['sidebar.right.pane.tab.title', BROWSER_ID, undefined, true],
    ])
  })

  it('leaves the Overview menu to the Context row: it registers no Overview row of its own', async () => {
    const { registered } = await boot()
    expect(registered.filter(entry => entry.name === 'sidebar.right.overview.more')).toEqual([])
  })

  it('registers one keyed tool row for every browser_* tool', async () => {
    const { registered } = await boot()
    const rows = registered.filter(entry => entry.name === 'tool.call.toolview')
    expect(rows.map(entry => entry.key)).toEqual([...BROWSER_TOOLS])
    expect(new Set(rows.map(entry => entry.component)).size).toBe(1)
  })

  it('takes every registration back when the plugin is disposed', async () => {
    const { tabs, registered, dictionaries, fiber } = await boot()
    await fiber.dispose()
    expect(tabs.get(BROWSER_KIND)).toBeUndefined()
    expect(registered).toEqual([])
    expect(dictionaries.size).toBe(0)
  })

  it('starts the registered body in the resolved scheme and follows theme/change', async () => {
    const { ctx, registered, theme } = await boot('light')
    const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
    if (body === undefined) throw new Error('the Browser tab registers no body')
    const Body = body.component as ComponentType<Record<string, unknown>>
    const { container } = render(<Body sessionId="s-1" t={makeTranslate(en)} />)
    const frame = container.querySelector('iframe') as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe('/_ta/browser/s/s-1/viewer?theme=light')
    const post = vi.fn()
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage: post } })
    theme.current = 'dark'
    act(() => { ctx.emit('theme/change', {} as never) })
    expect(post).toHaveBeenLastCalledWith({ type: 'ta-theme', theme: 'dark' }, window.location.origin)
  })

  it('opens the Browser tab once per session when a live browser_* row mounts', async () => {
    const { registered, openTab } = await boot()
    const row = registered.find(entry => entry.name === 'tool.call.toolview')
    if (row === undefined) throw new Error('the Browser tool row registers no view')
    const Row = row.component as ComponentType<Record<string, unknown>>
    const live = (sessionId: string) => ({ toolName: 'browser_observe', block: { argsRaw: '{}' }, sessionId, t: makeTranslate(en) })
    render(<Row {...live('s-1')} />)
    render(<Row {...live('s-1')} />)
    render(<Row {...live('s-2')} />)
    expect(openTab.mock.calls).toEqual([[BROWSER_KIND], [BROWSER_KIND]])
  })

  it('enters a subagent\'s chat by its catalog address, and only one the catalog can open', async () => {
    const { registered, sessions, openTab } = await boot()
    const chip = registered.find(entry => entry.name === 'conversation.session.header.actions') as unknown as { inject: () => SubagentBrowserChipInjected }
    const { openChild, openOnce } = chip.inject()
    for (const child of ['broken', 'gone', 'kid']) openChild('lead' as never, child as never)
    openChild('stranger' as never, 'kid' as never)
    await vi.waitFor(() => { expect(sessions.openSubagent).toHaveBeenCalled() })
    expect(sessions.refreshSubagents).toHaveBeenCalledTimes(4)
    expect(sessions.openSubagent.mock.calls).toEqual([[{ parentSessionId: 'lead', childSessionId: 'kid', mode: 'continuable' }]])
    openOnce('kid')
    openOnce('kid')
    expect(openTab.mock.calls).toEqual([[BROWSER_KIND]])
  })

  it('sends a link clicked in the chat to the agent browser, until the plugin is disposed', async () => {
    const { registered, openTab, fiber } = await boot()
    const Body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')?.component as ComponentType<Record<string, unknown>>
    const { container } = render(<Body sessionId="s-1" t={makeTranslate(en)} />)
    const frame = container.querySelector('iframe') as HTMLIFrameElement
    const post = vi.fn()
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage: post } })
    act(() => { frame.dispatchEvent(new Event('load')) })

    const turn = document.createElement('div')
    turn.setAttribute('data-chat-turn', '1')
    turn.innerHTML = '<a id="out" href="https://example.com/page">page</a><a id="self" href="/here">here</a>'
    document.body.append(turn)
    const click = (id: string): MouseEvent => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
      act(() => { (turn.querySelector('#' + id) as HTMLElement).dispatchEvent(event) })
      return event
    }

    expect(click('out').defaultPrevented).toBe(true)
    expect(openTab).toHaveBeenCalledWith(BROWSER_KIND)
    expect(post).toHaveBeenLastCalledWith({ type: 'ta-open', url: 'https://example.com/page' }, window.location.origin)
    // A link into this app keeps its own behaviour.
    expect(click('self').defaultPrevented).toBe(false)

    await fiber.dispose()
    openTab.mockClear()
    expect(click('out').defaultPrevented).toBe(false)
    expect(openTab).not.toHaveBeenCalled()
    turn.remove()
  })

  it('offers the persistent-profile choice in General Settings and stores what the user picks', async () => {
    const { registered, stored, writes, listeners } = await boot()
    const entry = registered.find(item => item.name === 'settings.general.item') as unknown as
      { component: ComponentType<Record<string, unknown>>; inject: () => Record<string, unknown> }
    const { getByRole } = render(<entry.component {...entry.inject()} t={makeTranslate(en)} />)
    const toggle = getByRole('switch', { name: en['settings.profile.title'] })
    // Until the Host answers there is nothing to flip.
    expect((toggle as HTMLButtonElement).disabled).toBe(true)
    act(() => { stored.value = { persistentProfile: false }; for (const notify of listeners) notify() })
    const ready = getByRole('switch', { name: en['settings.profile.title'] })
    expect(ready.getAttribute('aria-checked')).toBe('false')
    act(() => { (ready as HTMLButtonElement).click() })
    expect(writes).toEqual([['persistentProfile', true]])
  })

  it('says which browser the agent drives, or that none has started', async () => {
    const { registered } = await boot()
    const entry = registered.find(item => item.name === 'settings.general.item' && (item as { id?: string }).id === 'browser-engine')
    const Row = entry?.component as ComponentType<Record<string, unknown>>
    const answer = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok, json: async () => body }))

    answer({ via: 'msedge', version: '154.0.1' })
    const running = render(<Row t={makeTranslate(en)} />)
    expect(await running.findByText('Running on Microsoft Edge 154.0.1.')).toBeTruthy()
    cleanup()

    answer(null)
    const idle = render(<Row t={makeTranslate(en)} />)
    expect(await idle.findByText(en['settings.engine.idle'])).toBeTruthy()
    cleanup()

    answer(null, false)
    const broken = render(<Row t={makeTranslate(en)} />)
    expect(await broken.findByText(en['settings.engine.unreadable'])).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('opens the tab from a row button and on a visited address, every time', async () => {
    const { registered, openTab } = await boot()
    const Row = registered.find(entry => entry.name === 'tool.call.toolview')?.component as ComponentType<Record<string, unknown>>
    const block = { kind: 'result', call: { argsRaw: '{"url":"https://example.com/a"}' }, isError: false, content: [] }
    const { getByRole } = render(<Row toolName="browser_navigate" block={block} sessionId="s-9" t={makeTranslate(en)} />)
    act(() => { getByRole('button', { name: en['row.open'] }).click() })
    act(() => { getByRole('button', { name: en['row.open'] }).click() })
    act(() => { getByRole('button', { name: 'https://example.com/a' }).click() })
    expect(openTab.mock.calls).toEqual([[BROWSER_KIND], [BROWSER_KIND], [BROWSER_KIND]])
  })
})
