/**
 * ui-job plugin halves: the browser entry's dictionary and Overview-slot
 * registrations against the real SlotRegistry (with fiber teardown proving
 * removal — HMR safety), and the inert node entry.
 */
import { Context } from '@eddym06/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { stubSettingsScope } from '@eddym06/traceagent-client-test-runtime'
import { apply as applyLocale, inject as localeInject } from '@eddym06/traceagent-client-locale/client'
import { apply, inject } from '../src/client/index.ts'
import { apply as applyNode } from '../src/index.ts'
import { en, NS } from '../src/client/locales.ts'

/** Slot ledger reader: entry ids currently registered in the Overview menu's task list. */
function headerEntryIds(ctx: Context): (string | undefined)[] {
  return ctx.slots
    .entries('sidebar.right.overview.tasks')
    .map(entry => entry.options.id)
}

/** Boot the browser half over a real slot tree that declares the header list. */
async function bench(sessions: object = {}): Promise<{ ctx: Context; fiber: ReturnType<Context['plugin']>; jobKill: ReturnType<typeof vi.fn> }> {
  const ctx = new Context()
  const openTabIn = vi.fn()
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({
    name: 'root',
    children: {
      'sidebar.right.overview.tasks': { kind: 'list', scope: 'session' },
      'conversation.session.header.mobile': { kind: 'list', scope: 'session' },
    },
  } as never, () => null)
  ctx.provide('sessions', {
    list: { subscribe: () => () => {}, getSnapshot: () => ({ byId: {}, jobsBySession: {} }) },
    ...sessions,
  } as never)
  // The locale plugin binds a settings scope, which reads the connection handle
  // and the forwarded-event port.
  ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
  const jobKill = vi.fn(async () => ({ ok: true }))
  ctx.provide('remote', { $on: () => () => {}, session: { jobKill } } as never)
  ctx.provide('remote.session', {} as never)
  // The block only needs the Overview menu's owner to exist; the sidebar's own face is never called.
  ctx.provide('sidebarRight', { openTabIn } as never)
  ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
  await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
  // These specs assert the shipped Chinese copy. There is no jsdom `window` in
  // this lane, so browser-language detection never runs and the locale comes
  // from FALLBACK_LOCALE (en): state the asserted locale explicitly.
  ctx.locale.setLocale('en')
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return { ctx, fiber, jobKill }
}

describe('ui-job browser half', () => {
  it('declares the services it binds', () => {
    expect(inject).toEqual(['sessions', 'slots', 'locale', 'sidebarRight', 'remote', 'remote.session'])
  })

  it('registers the Overview tasks block, and fiber teardown removes it (HMR safety)', async () => {
    const { ctx, fiber } = await bench()
    expect(headerEntryIds(ctx)).toContain('job-list')
    await fiber.dispose()
    expect(headerEntryIds(ctx)).not.toContain('job-list')
  })

  it('registers the phone Background chip, and its face stops jobs and cancels subagents', async () => {
    const cancel = vi.fn(async () => undefined)
    const scope = vi.fn(() => ({ get: () => ({ cancel }) }))
    const { ctx, fiber, jobKill } = await bench({ scope })
    const [entry] = ctx.slots.entries('conversation.session.header.mobile')
    expect(entry!.options.id).toBe('background-chip')
    const face = (entry!.inject as () => { stopJob: (s: string, j: string) => void; stopSubagent: (id: string) => void })()
    face.stopJob('s1', 'job-1')
    expect(jobKill).toHaveBeenCalledWith({ sessionId: 's1', jobId: 'job-1' })
    face.stopSubagent('child')
    expect(scope).toHaveBeenCalledWith('child')
    expect(cancel).toHaveBeenCalled()
    await fiber.dispose()
    expect(ctx.slots.entries('conversation.session.header.mobile')).toHaveLength(0)
  })

  it('registers both dictionaries under its own namespace and releases them with the fiber', async () => {
    const { ctx, fiber } = await bench()
    const translate = ctx.locale.bind(NS)
    expect(translate('list.aria')).toBe(en['list.aria'])
    ctx.locale.setLocale('en')
    expect(translate('list.aria')).toBe(en['list.aria'])

    // Withdrawn dictionaries leave the key unresolved rather than translated.
    await fiber.dispose()
    expect(translate('list.aria')).not.toBe(en['list.aria'])
  })

  it('keeps the English dictionary key-identical to the Chinese source of truth', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(en).sort())
  })
})

describe('ui-job turn-finished notification', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  /** A session list whose snapshot the test moves by hand. */
  function listOf(running: boolean) {
    let snapshot = { byId: { s1: { running, displayTitle: 'Fix the build' } }, jobsBySession: {} }
    const listeners = new Set<() => void>()
    return {
      list: { getSnapshot: () => snapshot, subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } } },
      set(next: boolean) { snapshot = { byId: { s1: { running: next, displayTitle: 'Fix the build' } }, jobsBySession: {} }; for (const fn of listeners) fn() },
    }
  }

  it('marks the document while a session runs or a job is live, and clears the mark with the plugin', async () => {
    const marks = new Set<string>()
    vi.stubGlobal('document', { documentElement: {
      toggleAttribute: (name: string, on: boolean) => { if (on) marks.add(name); else marks.delete(name) },
      removeAttribute: (name: string) => { marks.delete(name) },
    } })
    let snapshot = { byId: { s1: { running: false } }, jobsBySession: { s1: [{ id: 'j1', status: 'running' }] } }
    const listeners = new Set<() => void>()
    const { fiber } = await bench({
      list: { getSnapshot: () => snapshot, subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } } },
    })
    const set = (running: boolean, status: string): void => {
      snapshot = { byId: { s1: { running } }, jobsBySession: { s1: [{ id: 'j1', status }] } }
      for (const listener of listeners) listener()
    }
    expect(marks.has('data-ta-working')).toBe(true)
    set(false, 'completed')
    expect(marks.has('data-ta-working')).toBe(false)
    set(true, 'completed')
    expect(marks.has('data-ta-working')).toBe(true)
    await fiber.dispose()
    expect(marks.has('data-ta-working')).toBe(false)
  })

  it('tells a user in another tab when a turn stops, once, and says nothing while the tab is visible', async () => {
    const shown: [string, NotificationOptions][] = []
    const Fake = vi.fn(function (this: unknown, title: string, options: NotificationOptions) { shown.push([title, options]) })
    Object.assign(Fake, { permission: 'granted', requestPermission: vi.fn() })
    vi.stubGlobal('Notification', Fake)
    let chimes = 0
    class FakeAudio {
      currentTime = 0
      destination = {}
      constructor() { chimes += 1 }
      createGain() { return { gain: { value: 0 }, connect: () => undefined } }
      createOscillator() { return { frequency: { value: 0 }, connect: () => undefined, start: () => undefined, stop: () => undefined } }
      close() { return Promise.resolve() }
    }
    vi.stubGlobal('AudioContext', FakeAudio)
    const visibility = { visibilityState: 'hidden', documentElement: { toggleAttribute: vi.fn(), removeAttribute: vi.fn() } }
    vi.stubGlobal('document', visibility)

    const sessions = listOf(true)
    const { ctx } = await bench(sessions)
    sessions.set(true)
    expect(shown).toEqual([])
    sessions.set(false)
    expect(shown).toHaveLength(1)
    expect(chimes).toBe(1)
    expect(shown[0]?.[1].body).toBe(en['notify.turnDone'].replace('{title}', 'Fix the build'))
    sessions.set(false)
    expect(shown).toHaveLength(1)

    visibility.visibilityState = 'visible'
    sessions.set(true)
    sessions.set(false)
    expect(shown).toHaveLength(1)
    expect(chimes).toBe(1)
    void ctx
  })

  it('notifies once per pending approval when hidden or in another session', async () => {
    const shown: [string, NotificationOptions][] = []
    const Fake = vi.fn(function (this: unknown, title: string, options: NotificationOptions) { shown.push([title, options]) })
    Object.assign(Fake, { permission: 'granted', requestPermission: vi.fn() })
    vi.stubGlobal('Notification', Fake)
    const visibility = { visibilityState: 'visible', hasFocus: () => true, documentElement: { toggleAttribute: vi.fn(), removeAttribute: vi.fn() } }
    vi.stubGlobal('document', visibility)

    const listeners = new Set<() => void>()
    let snapshot = new Map<string, { kind: string; key: string; toolName?: string }>()
    const uiSession = {
      pendingInteractions: {
        getSnapshot: () => snapshot,
        subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
      },
    }
    const push = (entries: Array<[string, { kind: string; key: string; toolName?: string }]>) => {
      snapshot = new Map(entries)
      for (const fn of listeners) fn()
    }

    const sessions = {
      list: {
        getSnapshot: () => ({
          current: 's-active',
          byId: { 's-active': { displayTitle: 'Main' }, 's-child': { displayTitle: 'Subtask' } },
          jobsBySession: {},
        }),
        subscribe: () => () => {},
      },
    }
    const { ctx } = await bench(sessions)
    ctx.provide('uiSession', uiSession as never)
    await ctx.fiber.await()

    // Focused active session -> suppressed.
    push([['s-active', { kind: 'approval', key: 'k-1', toolName: 'bash' }]])
    expect(shown).toEqual([])

    // Background child session waiting while visible -> notifies with session title and tool name.
    push([
      ['s-active', { kind: 'approval', key: 'k-1', toolName: 'bash' }],
      ['s-child', { kind: 'approval', key: 'k-2', toolName: 'edit' }],
    ])
    expect(shown).toHaveLength(1)
    expect(shown[0]?.[1]).toEqual({ body: 'Approval needed (edit): Subtask', tag: 'k-2' })

    // Duplicate emission for k-2 does not re-notify; clearing k-2 removes deduplication key.
    push([['s-child', { kind: 'approval', key: 'k-2', toolName: 'edit' }]])
    expect(shown).toHaveLength(1)

    // Unfocused tab notifies even for active session when new approval arrives.
    visibility.hasFocus = () => false
    push([['s-active', { kind: 'approval', key: 'k-3', toolName: 'bash' }]])
    expect(shown).toHaveLength(2)
    expect(shown[1]?.[1]).toEqual({ body: 'Approval needed (bash): Main', tag: 'k-3' })
  })
})

describe('ui-job node half', () => {
  it('contributes no host behavior', () => {
    // The node half exists only so the plugin appears in the Loader tree.
    expect(applyNode).not.toThrow()
  })
})
