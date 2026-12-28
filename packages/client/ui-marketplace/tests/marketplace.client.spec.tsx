// @vitest-environment jsdom
import { Context, Service } from '@eddym06/cordis'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServerRow } from '@eddym06/traceagent-api-remotes/client'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { usePinnedBrowserLanguages } from '@eddym06/traceagent-client-test-runtime'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { resolveSlotLabel } from '@eddym06/traceagent-client-ui-slots'
import { CATEGORIES, CONNECTORS, type Connector } from '../src/client/catalog.ts'
import { accessOf, complete, connectInput, matches, missingLauncher, stateOf } from '../src/client/connect.ts'
import { ExtensionsPanel, type ExtensionsPanelProps } from '../src/client/ExtensionsPanel.tsx'
import { apply, EXTENSIONS_PANEL, inject, NS, PLUGINS_PANEL } from '../src/client/index.ts'
import { en, es } from '../src/client/locales.ts'
import { LOGOS } from '../src/client/logos.ts'
import { PluginsPanel, type PluginsPanelInjected, type PluginsPanelProps } from '../src/client/PluginsPanel.tsx'
import { apply as hostApply } from '../src/index.ts'

usePinnedBrowserLanguages('en-US')
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

const connector = (id: string): Connector => {
  const found = CONNECTORS.find(entry => entry.id === id)
  if (found === undefined) throw new Error(`no connector ${id}`)
  return found
}
const row = (serverName: string, fields: Partial<McpServerRow> = {}): McpServerRow => ({
  id: `mcp-${serverName}`, serverName, transport: 'stdio', command: 'npx', args: [], url: '', envKeys: [], secretNames: [],
  description: '', problem: '', toolCount: 0, toolTokens: 0, ...fields,
})
const t = ((key: keyof typeof en, params: Record<string, unknown> = {}) =>
  en[key].replaceAll(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))) as PluginsPanelProps['t']

describe('catalog', () => {
  it('has unique server names that the MCP client accepts, https addresses, and copy in both languages', () => {
    const ids = CONNECTORS.map(entry => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of CONNECTORS as readonly Connector[]) {
      expect(entry.id).toMatch(/^[a-z0-9-]{1,32}$/)
      expect(CATEGORIES).toContain(entry.category)
      for (const url of [entry.site, entry.keyPage, entry.launch.kind === 'program' ? undefined : entry.launch.url]) {
        if (url !== undefined) expect(new URL(url).protocol).toBe('https:')
      }
      for (const dictionary of [en, es] as Record<string, string>[]) {
        expect(dictionary[`about.${entry.id}`]).toBeTruthy()
        expect(dictionary[`ask.${entry.id}`]).toBeTruthy()
      }
    }
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort())
    for (const id of Object.keys(LOGOS)) expect(ids).toContain(id)
  })

  it('gives every header reference a field', () => {
    for (const entry of CONNECTORS as readonly Connector[]) {
      if (entry.launch.kind !== 'remote') continue
      const keys = [...JSON.stringify(entry.launch.headers ?? {}).matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1])
      expect((entry.fields ?? []).map(field => field.key)).toEqual(keys)
    }
  })
})

describe('connection rules', () => {
  it('tells what each kind asks for and where it stands', () => {
    expect(['context7', 'notion', 'github', 'postgres'].map(id => accessOf(connector(id)))).toEqual(['none', 'account', 'key', 'data'])
    expect(stateOf(undefined)).toBe('available')
    expect(stateOf(row('x'))).toBe('connecting')
    expect(stateOf(row('x', { problem: 'no' }))).toBe('failed')
    expect(stateOf(row('x', { toolCount: 1, problem: 'old' }))).toBe('connected')
  })

  it('names the missing program only when it is known to be missing', () => {
    const none = { npx: false, uvx: false }
    expect(missingLauncher(connector('notion'), none)).toBe('npx')
    expect(missingLauncher(connector('postgres'), none)).toBe('uvx')
    expect(missingLauncher(connector('github'), none)).toBeUndefined()
    expect(missingLauncher(connector('notion'), undefined)).toBeUndefined()
    expect(missingLauncher(connector('notion'), { npx: true, uvx: false })).toBeUndefined()
  })

  it('builds each kind of request and keeps private values out of the settings', () => {
    const copy = { description: 'D', label: (field: { key: string }) => `L ${field.key}` }
    expect(connectInput(connector('notion'), {}, copy)).toEqual({
      serverName: 'notion', description: 'D', secrets: [], transport: 'stdio', command: 'npx',
      args: ['-y', 'mcp-remote', 'https://mcp.notion.com/mcp'], signIn: true,
    })
    expect(connectInput(connector('github'), { TOKEN: ' abc ' }, copy)).toMatchObject({
      transport: 'streamable-http', headers: { Authorization: 'Bearer {{TOKEN}}' }, secrets: [{ key: 'TOKEN', label: 'L TOKEN', value: 'abc' }],
    })
    expect(connectInput(connector('redis'), { REDIS_HOST: 'h', REDIS_PORT: '1' }, copy)).toMatchObject({
      command: 'uvx', env: { REDIS_HOST: 'h', REDIS_PORT: '1' }, secrets: [],
    })
    expect(connectInput(connector('redis'), { REDIS_PWD: 'p' }, copy)).toMatchObject({ env: { REDIS_PWD: '{{REDIS_PWD}}' } })
  })

  it('requires the fields that are not optional', () => {
    const fields = connector('redis').fields ?? []
    expect(complete(fields, { REDIS_HOST: 'h' })).toBe(false)
    expect(complete(fields, { REDIS_HOST: 'h', REDIS_PORT: '1' })).toBe(true)
  })

  it('matches every word without case or accents', () => {
    expect(matches('PAGINAS notion', ['Notion', 'Edita tus páginas'])).toBe(true)
    expect(matches('paginas jira', ['Notion', 'Edita tus páginas'])).toBe(false)
    expect(matches('', ['x'])).toBe(true)
  })
})

describe('PluginsPanel', () => {
  async function page(rows: McpServerRow[] = [], overrides: Partial<PluginsPanelInjected> = {}) {
    const state = { rows }
    const face = {
      list: vi.fn(() => Promise.resolve({ path: 'p', rows: state.rows })),
      launchers: vi.fn(() => Promise.resolve({ npx: true, uvx: false })),
      add: vi.fn<PluginsPanelInjected['add']>(() => Promise.resolve({ ok: true })),
      remove: vi.fn<PluginsPanelInjected['remove']>(() => Promise.resolve({ ok: true })),
      manage: vi.fn(),
      ...overrides,
    }
    const view = render(<PluginsPanel {...face as unknown as PluginsPanelProps} t={t} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const settle = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(4000) }) }
    const ids = (group: string): (string | null)[] =>
      [...view.container.querySelectorAll(`[data-group="${group}"] [data-connector]`)].map(card => card.getAttribute('data-connector'))
    const open = (id: string): HTMLElement => {
      fireEvent.click(view.container.querySelector(`[data-connector="${id}"]`)!)
      return screen.getByRole('dialog')
    }
    return { state, face, view, settle, ids, open }
  }

  it('shows every connector by category and filters by text and category', async () => {
    const { view, ids } = await page()
    expect(view.container.querySelectorAll('[data-connector]')).toHaveLength(CONNECTORS.length)
    fireEvent.click(screen.getByRole('button', { name: 'Databases' }))
    expect(view.container.querySelectorAll('[data-group]')).toHaveLength(1)
    expect(ids('data')).toContain('postgres')
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'invoices' } })
    expect(ids('business')).toEqual(['paypal'])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } })
    expect(screen.getByText('No plugin matches “zzz”.')).toBeTruthy()
  })

  it('puts connected ones first, with servers added by hand, which open the settings', async () => {
    const { ids, face, view } = await page([row('notion', { toolCount: 3 }), row('mine'), row('other', { description: 'Mine too', problem: 'x' })])
    expect(ids('yours')).toEqual(['notion', 'mine', 'other'])
    expect(ids('work')).not.toContain('notion')
    expect([...view.container.querySelectorAll('[data-group="yours"] [data-connector]')].map(card => card.getAttribute('data-state')))
      .toEqual(['connected', 'connecting', 'failed'])
    fireEvent.click(view.container.querySelector('[data-connector="mine"]')!)
    fireEvent.click(screen.getByRole('button', { name: 'Add your own' }))
    expect(face.manage).toHaveBeenCalledTimes(2)
  })

  it('connects with a key, follows the state, and disconnects on the second press', async () => {
    const { state, face, open, settle } = await page()
    const island = within(open('github'))
    const connect = island.getByRole<HTMLButtonElement>('button', { name: 'Connect' })
    expect(connect.disabled).toBe(true)
    expect(island.getByText('Give the token access only to the repositories you want to use.')).toBeTruthy()
    fireEvent.change(island.getByLabelText('Access token'), { target: { value: 'secret' } })
    state.rows = [row('github')]
    await act(async () => { fireEvent.click(connect); await vi.advanceTimersByTimeAsync(0) })
    expect(face.add).toHaveBeenCalledWith(expect.objectContaining({
      description: 'GitHub: Works with your repositories, issues, and pull requests.',
      secrets: [{ key: 'TOKEN', label: 'GitHub · Access token', value: 'secret' }],
    }))
    expect(island.getByRole('status').textContent).toContain('Starting.')
    state.rows = [row('github', { problem: 'HTTP 401' })]
    await settle()
    expect(island.getByRole('alert').textContent).toContain('It could not connect: HTTP 401')
    state.rows = [row('github', { toolCount: 7 })]
    await settle()
    expect(island.getByRole('status').textContent).toContain('Ready: 7 tools.')
    fireEvent.click(island.getByRole('button', { name: 'Disconnect' }))
    expect(face.remove).not.toHaveBeenCalled()
    state.rows = []
    await act(async () => { fireEvent.click(island.getByRole('button', { name: 'Yes, disconnect' })); await vi.advanceTimersByTimeAsync(0) })
    expect(face.remove).toHaveBeenCalledWith('mcp-github')
    expect(island.getByLabelText<HTMLInputElement>('Access token').value).toBe('')
    fireEvent.click(island.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('explains the sign-in while it waits for it', async () => {
    const { open } = await page([row('notion')])
    expect(within(open('notion')).getByRole('status').textContent).toContain('Finish signing in')
  })

  it('lists the steps of a sign-in, marks optional fields, and shows that it is working', async () => {
    const { open } = await page([], { add: () => new Promise(() => {}) })
    const signIn = within(open('notion'))
    expect(signIn.getByText('The page of Notion opens in your browser. Sign in and accept.')).toBeTruthy()
    expect(signIn.getByText('What the agent asks it is sent to mcp.notion.com.')).toBeTruthy()
    fireEvent.click(signIn.getByRole('button', { name: 'Connect' }))
    expect(signIn.getByRole<HTMLButtonElement>('button', { name: 'Connecting…' }).disabled).toBe(true)
    cleanup()
    const redis = await page()
    expect(within(redis.open('redis')).getByLabelText('Password · optional')).toBeTruthy()
  })

  it('says which program is missing and does not connect without it', async () => {
    const { open } = await page()
    const island = within(open('wikipedia'))
    expect(island.getByRole('alert').textContent).toContain('needs uv')
    expect(island.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled).toBe(true)
  })

  it.each([
    [() => Promise.resolve({ ok: false, error: 'name taken' }), 'name taken'],
    [() => Promise.resolve({ ok: false }), 'It was not changed: '],
    [() => Promise.reject(new Error('offline')), 'offline'],
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a rejected Remote may carry any value.
    [() => Promise.reject('gone'), 'gone'],
  ])('shows why a request was refused', async (add, reason) => {
    const { open } = await page([], { add })
    const island = within(open('context7'))
    await act(async () => { fireEvent.click(island.getByRole('button', { name: 'Connect' })); await vi.advanceTimersByTimeAsync(0) })
    expect(island.getByRole('alert').textContent).toContain(reason)
  })

  it('says when the servers cannot be read and recovers', async () => {
    const list = vi.fn<PluginsPanelInjected['list']>(() => Promise.reject(new Error('offline')))
    await page([], { list, launchers: () => Promise.reject(new Error('offline')) })
    expect(screen.getByRole('alert').textContent).toContain('could not be read')
    list.mockResolvedValue({ path: 'p', rows: [] })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); await vi.advanceTimersByTimeAsync(0) })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('browser plugin', () => {
  it('registers both pages with their rows and passes calls to the Remote', async () => {
    expect(hostApply).not.toThrow()
    const ctx = new Context()
    await ctx.plugin(SlotRegistry).await()
    const locale = new LocaleRuntime(ctx)
    ctx.provide('locale', locale)
    new (class extends Service { constructor(owner: Context) { super(owner, 'remote') } })(ctx)
    const ok = { ok: true, value: { ok: true } }
    const remote = {
      listServers: vi.fn().mockResolvedValue(ok), checkLaunchers: vi.fn().mockResolvedValue(ok),
      addServer: vi.fn().mockResolvedValue(ok), removeServer: vi.fn().mockResolvedValue({ ok: false, error: { message: 'offline' } }),
    }
    ctx.provide('remote.mcpManager', remote)
    const open = vi.fn()
    ctx.provide('settingsNavigation', { open })
    const slots = ctx.get('slots') as SlotRegistry
    slots.register({
      name: 'root', children: { 'main': { kind: 'keyed', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' } },
    } as never, () => null)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const rows = slots.entriesOfSlot('sidebar.panellist')
    expect(rows.map(({ options }) => [options.id, resolveSlotLabel(options.label)])).toEqual([[PLUGINS_PANEL, 'Plugins'], [EXTENSIONS_PANEL, 'Extensions']])
    for (const { component } of rows) {
      const Icon = component as (props: { size: number }) => ReactElement
      expect(render(<Icon size={18} />).container.querySelector('svg')?.getAttribute('width')).toBe('18')
    }
    const pages = slots.entriesOfSlot('main')
    expect(pages.map(({ options }) => (options as { key?: string }).key)).toEqual([PLUGINS_PANEL, EXTENSIONS_PANEL])
    const face = ((pages[0] as unknown as { inject: unknown }).inject as () => PluginsPanelInjected)()
    await face.list()
    await face.launchers()
    await face.add({ serverName: 'x', transport: 'stdio' })
    expect(remote.addServer).toHaveBeenCalledWith({ serverName: 'x', transport: 'stdio' })
    await expect(face.remove('mcp-x')).rejects.toThrow('offline')
    face.manage()
    expect(open).toHaveBeenCalledWith('plugins', 'mcp')
    expect(locale.bind(NS)('extensions')).toBe('Extensions')
    await fiber.dispose()
    expect(slots.entriesOfSlot('sidebar.panellist')).toHaveLength(0)
    expect(slots.entriesOfSlot('main')).toHaveLength(0)
    await ctx.fiber.dispose()
  })

  it('leaves the Extensions page empty', () => {
    render(<ExtensionsPanel {...{} as ExtensionsPanelProps} t={t} />)
    expect(screen.getByRole('heading', { name: 'Extensions' })).toBeTruthy()
    expect(screen.getByText('Nothing here yet')).toBeTruthy()
  })
})
