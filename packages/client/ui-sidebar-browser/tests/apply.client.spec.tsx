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
import { en, es } from '../src/client/locales.ts'

interface Recorded {
  name: string
  key: string
  locale: string
  component: unknown
}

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
    register: vi.fn((ns: string, dicts: unknown) => {
      dictionaries.set(ns, dicts)
      return () => { dictionaries.delete(ns) }
    }),
  }
  const openTab = vi.fn()
  const theme = { current: scheme, getTheme: () => ({ active: { colorScheme: theme.current } }) }
  ctx.provide('sidebarRightTabs', tabs as never)
  const openTabIn = vi.fn()
  ctx.provide('sidebarRight', { openTab, openTabIn } as never)
  ctx.provide('slots', slots as never)
  ctx.provide('locale', locale as never)
  ctx.provide('theme', theme as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return { ctx, tabs, registered, dictionaries, fiber, openTab, openTabIn, theme }
}

afterEach(cleanup)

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
    const seats = registered.filter(entry => entry.name !== 'tool.call.toolview' && entry.name !== 'sidebar.right.overview.more')
    expect(seats.map(entry => [entry.name, entry.key, entry.locale, entry.component === BrowserTitle])).toEqual([
      ['sidebar.right.pane.tab', BROWSER_ID, 'sidebarBrowser', false],
      ['sidebar.right.pane.tab.title', BROWSER_ID, undefined, true],
    ])
  })

  it('puts the Browser row below MCP & Skills in the Overview menu and opens the tab for its session', async () => {
    const { registered, openTabIn } = await boot()
    const row = registered.find(entry => entry.name === 'sidebar.right.overview.more') as (Recorded & { id: string; inject: unknown }) | undefined
    if (row === undefined) throw new Error('the Browser row is not registered')
    expect(row.id).toBe('browser')
    ;(row.inject as () => { open: (sessionId: string) => void })().open('s-1')
    expect(openTabIn).toHaveBeenCalledWith('s-1', BROWSER_KIND)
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
})
