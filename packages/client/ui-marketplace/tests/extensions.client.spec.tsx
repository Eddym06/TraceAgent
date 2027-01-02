// @vitest-environment jsdom
import { Context, Service } from '@eddym06/cordis'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useSyncExternalStore, type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExtensionProblemCode, ExtensionView } from '@eddym06/traceagent-api-remotes/client'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { makeTranslate, usePinnedBrowserLanguages } from '@eddym06/traceagent-client-test-runtime'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { SidebarRightTabRegistry } from '@eddym06/traceagent-client-ui-sidebar-right/src/client/tab-registry.ts'
import { Agent3DRow, describeWork, type Agent3DRowProps } from '../src/client/extensions/Agent3DRow.tsx'
import { ExtensionsPanel, type ExtensionsPanelInjected, type ExtensionsPanelProps } from '../src/client/extensions/ExtensionsPanel.tsx'
import { TOOLS_KEY, WORKBENCH_ID, WORKBENCH_KIND } from '../src/client/extensions/register.ts'
import { ExtensionsSource } from '../src/client/extensions/source.ts'
import { Workbench, WorkbenchTitle, type WorkbenchInjected, type WorkbenchProps } from '../src/client/extensions/Workbench.tsx'
import { apply, EXTENSIONS_PANEL, inject } from '../src/client/index.ts'
import { en, es } from '../src/client/locales.ts'

usePinnedBrowserLanguages('en-US')
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const t = makeTranslate(en) as ExtensionsPanelProps['t']
const ADDRESS = 'http://127.0.0.1:8100/'

const extension = (facts: Partial<ExtensionView> = {}): ExtensionView => ({
  id: 'agent3d', installed: false, version: '', running: false, enabled: false, toolCount: 0, address: '', project: '',
  installer: { state: 'ready', version: '1.4.0', bytes: 281_400_000 }, activity: null, problem: null, ...facts,
})
const installed = { installed: true, version: '1.4.0', enabled: true }
const running = { running: true, address: ADDRESS, project: 'Gearbox', toolCount: 55 }
const wait = async (ms = 0): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
const button = (name: string): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name })
const press = async (name: string): Promise<void> => { fireEvent.click(button(name)); await wait() }

/** A Host with one extension whose state the test sets. */
function host(facts: Partial<ExtensionView> = {}) {
  const state = { view: extension(facts) }
  const list = vi.fn(() => Promise.resolve([state.view]))
  const source = new ExtensionsSource(list)
  const useExtensions: ExtensionsPanelProps['useExtensions'] = ((select: (snapshot: ReturnType<typeof source.getSnapshot>) => unknown) =>
    select(useSyncExternalStore(source.subscribe, source.getSnapshot))) as never
  const answer = (next: Partial<ExtensionView>) => vi.fn(() => source.run(() => {
    state.view = { ...state.view, ...next }
    return Promise.resolve(state.view)
  }))
  return { state, list, source, useExtensions, answer }
}

describe('ExtensionsSource', () => {
  it('asks while something follows it, more often during an action, and stops with the last one', async () => {
    const { state, list, source } = host()
    await wait(10_000)
    expect(list).not.toHaveBeenCalled()
    const first = source.subscribe(() => {})
    const second = source.subscribe(() => {})
    await wait()
    expect(list).toHaveBeenCalledTimes(1)
    state.view = extension({ activity: { phase: 'downloading', percent: 3 } })
    await wait(4000)
    expect(source.getSnapshot().agent3d?.activity?.percent).toBe(3)
    await wait(1400)
    expect(list).toHaveBeenCalledTimes(4)
    first()
    second()
    await wait(10_000)
    expect(list).toHaveBeenCalledTimes(4)
  })

  it('does not ask again when the last follower left during a question', async () => {
    const { list, source } = host()
    source.subscribe(() => {})()
    await wait(10_000)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('keeps the answer of an action over an older answer', async () => {
    const question = Promise.withResolvers<ExtensionView[]>()
    const source = new ExtensionsSource(() => question.promise)
    source.subscribe(() => {})
    await source.run(() => Promise.resolve(extension({ activity: { phase: 'opening', percent: 0 } })))
    question.resolve([extension()])
    await wait()
    expect(source.getSnapshot().agent3d?.activity?.phase).toBe('opening')
  })
})

describe('ExtensionsPanel', () => {
  async function page(facts: Partial<ExtensionView> = {}, overrides: Partial<ExtensionsPanelInjected> = {}) {
    const computer = host(facts)
    const actions = {
      install: computer.answer({ activity: { phase: 'downloading', percent: 0 } }),
      open: computer.answer({ activity: { phase: 'opening', percent: 0 } }),
      uninstall: computer.answer({ activity: { phase: 'uninstalling', percent: 0 } }),
      disconnect: computer.answer({ enabled: false }),
      cancel: computer.answer({ activity: null, problem: { code: 'cancelled', detail: '' } }),
      showWorkbench: vi.fn(),
      ...overrides,
    }
    render(<ExtensionsPanel {...actions as unknown as ExtensionsPanelProps} useExtensions={computer.useExtensions} t={t} />)
    await wait()
    const become = async (next: Partial<ExtensionView>): Promise<void> => {
      computer.state.view = { ...computer.state.view, ...next }
      await wait(4000)
    }
    return { ...computer, ...actions, become }
  }
  const names = (): (string | null)[] => screen.getAllByRole('button').map(item => item.textContent)

  it('shows Agent3D with its picture, a request to try, and Install', async () => {
    await page()
    expect(screen.getByRole('heading', { name: 'Extensions' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Not installed')
    expect(screen.getByText(en['ext.ask'])).toBeTruthy()
    expect(screen.getByRole('img', { name: en['ext.picture'] }).getAttribute('src')).toMatch(/^data:image\/webp;base64,/)
    expect(names()).toEqual(['Install', 'More information'])
  })

  it('offers nothing to press before the first answer, and says when there is none', async () => {
    const question = Promise.withResolvers<ExtensionView[]>()
    const source = new ExtensionsSource(() => question.promise)
    const useExtensions = ((select: (snapshot: ReturnType<typeof source.getSnapshot>) => unknown) =>
      select(useSyncExternalStore(source.subscribe, source.getSnapshot))) as unknown as ExtensionsPanelProps['useExtensions']
    render(<ExtensionsPanel {...{} as ExtensionsPanelProps} useExtensions={useExtensions} t={t} />)
    await wait()
    expect(button('Install').disabled).toBe(true)
    expect(screen.queryByRole('status')).toBeNull()
    question.reject(new Error('offline'))
    await wait()
    expect(screen.getByRole('alert').textContent).toBe(en['ext.loadFailed'])
  })

  it('follows an installation to the end, and then offers Open and Uninstall', async () => {
    const { install, become } = await page()
    await press('Install')
    expect(install).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('Downloading 0%')
    expect(button('Install').disabled).toBe(true)
    await become({ activity: { phase: 'downloading', percent: 42 } })
    expect(screen.getByRole('status').textContent).toBe('Downloading 42%')
    for (const [phase, text] of [['verifying', 'Checking the download'], ['installing', 'Installing']] as const) {
      await become({ activity: { phase, percent: 0 } })
      expect(screen.getByRole('status').textContent).toBe(text)
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    }
    await become({ activity: null, ...installed })
    expect(screen.getByRole('status').textContent).toBe('Installed')
    expect(names()).toEqual(['Open', 'More information', 'Uninstall'])
  })

  it('cancels a download and says that nothing was installed', async () => {
    const { cancel } = await page({ activity: { phase: 'downloading', percent: 8 } })
    await press('Cancel')
    expect(cancel).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert').textContent).toBe(en['ext.problem.cancelled'])
    expect(button('Install').disabled).toBe(false)
  })

  it.each(['unpublished', 'unsupported'] as const)('explains in place of Install that it is %s', async (state) => {
    const installer = { state, version: '', bytes: 0 }
    const { become } = await page({ installer })
    expect(button('Install').disabled).toBe(true)
    expect(screen.getByText(en[`ext.${state}`])).toBeTruthy()
    await become({ problem: { code: state, detail: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
    await become({ problem: { code: 'missing', detail: '' } })
    expect(screen.getByRole('alert').textContent).toBe(en['ext.problem.missing'])
    await become({ problem: null, ...running })
    expect(screen.queryByText(en[`ext.${state}`])).toBeNull()
    expect(button('Open').disabled).toBe(false)
  })

  it('opens the program and shows its workbench once it is ready', async () => {
    const { open, become, showWorkbench } = await page(installed)
    await press('Open')
    expect(open).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('Opening')
    await become({ running: true })
    expect(showWorkbench).not.toHaveBeenCalled()
    await become({ activity: null, ...running })
    expect(showWorkbench).toHaveBeenCalledOnce()
    await become({ project: 'Another' })
    expect(showWorkbench).toHaveBeenCalledOnce()
  })

  it('stays on the page with the reason when the program does not open', async () => {
    const { become, showWorkbench } = await page(installed)
    await press('Open')
    await become({ activity: null, problem: { code: 'start', detail: 'blocked' } })
    expect(showWorkbench).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe(`${en['ext.problem.start']}blocked`)
  })

  it('uninstalls on the second press, after saying that the projects stay', async () => {
    const { uninstall, become } = await page(installed)
    await press('Uninstall')
    expect(uninstall).not.toHaveBeenCalled()
    expect(screen.getByText(en['ext.keeps'])).toBeTruthy()
    await press('Yes, uninstall')
    expect(uninstall).toHaveBeenCalledOnce()
    expect(screen.queryByText(en['ext.keeps'])).toBeNull()
    expect(button('Uninstall').disabled).toBe(true)
    await become({ activity: null, installed: false, enabled: false })
    expect(names()).toEqual(['Install', 'More information'])
  })

  it('warns in place of uninstalling over unsaved changes', async () => {
    await page({ ...installed, problem: { code: 'unsaved', detail: '' } })
    expect(screen.getByRole('alert').textContent).toBe(en['ext.problem.unsaved'])
  })

  it('opens and disconnects a copy that it did not install', async () => {
    const { disconnect } = await page({ ...running, enabled: true })
    expect(screen.getByRole('status').textContent).toBe('Open')
    expect(names()).toEqual(['Open', 'More information', 'Disconnect'])
    await press('Disconnect')
    expect(disconnect).toHaveBeenCalledOnce()
    expect(names()).toEqual(['Open', 'More information'])
  })

  it.each([
    [new Error('offline'), 'offline'],
    ['gone', 'gone'],
  ])('shows why the Host refused a press', async (reason, text) => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a rejected Remote may carry any value.
    const { showWorkbench } = await page(installed, { open: () => Promise.reject(reason) })
    await press('Open')
    expect(screen.getByRole('alert').textContent).toBe(text)
    expect(showWorkbench).not.toHaveBeenCalled()
  })

  it('tells what it does, what installing it means, and where the work goes', async () => {
    await page({ ...installed })
    await press('More information')
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('Version 1.4.0')).toBeTruthy()
    expect(dialog.getByText('Downloads version 1.4.0: 282 MB.')).toBeTruthy()
    expect(dialog.getByText(en['ext.privacy.model'])).toBeTruthy()
    expect(dialog.getByRole('link').getAttribute('href')).toBe('https://github.com/Eddym06/Agent3D')
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves the size out of the dialog when nothing is published', async () => {
    await page({ installer: { state: 'unpublished', version: '', bytes: 0 } })
    await press('More information')
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Downloads version|Version /)
  })

  it('has a sentence for every problem and every step in both languages', () => {
    const codes: Record<ExtensionProblemCode, true> = {
      unsupported: true, unpublished: true, lookup: true, download: true, checksum: true, installer: true, missing: true,
      port: true, start: true, unsaved: true, uninstall: true, cancelled: true,
    }
    for (const dictionary of [en, es] as Record<string, string>[]) {
      for (const code of Object.keys(codes)) expect(dictionary[`ext.problem.${code}`]).toBeTruthy()
    }
  })
})

describe('Workbench', () => {
  async function tab(facts: Partial<ExtensionView> = {}, overrides: Partial<WorkbenchInjected> = {}) {
    const computer = host(facts)
    const actions = { local: true, open: computer.answer({ activity: { phase: 'opening', percent: 0 } }), showExtensions: vi.fn(), enlarge: vi.fn(), ...overrides }
    const view = render(<Workbench {...actions as unknown as WorkbenchProps} useExtensions={computer.useExtensions} t={t} />)
    const before = view.container.textContent
    await wait()
    return { ...computer, ...actions, view, before }
  }

  it('shows the program\'s own screen with the name of the project, and opens it in a window', async () => {
    const { view, enlarge, before } = await tab({ ...installed, ...running })
    expect(before).toBe('')
    const frame = screen.getByTitle<HTMLIFrameElement>(en['ext.frame'])
    expect(frame.getAttribute('src')).toBe(ADDRESS)
    expect(frame.getAttribute('sandbox')).not.toContain('allow-top-navigation')
    expect(view.container.textContent).toContain('Agent3DGearbox')
    await press('Open in a window')
    expect(enlarge).toHaveBeenCalledWith(ADDRESS)
  })

  it('opens the closed program from the tab', async () => {
    const { open } = await tab(installed)
    expect(screen.getByRole('status').textContent).toBe('Agent3D is closed.')
    await press('Open')
    expect(open).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('Opening')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it.each([
    [new Error('offline'), 'offline'],
    ['gone', 'gone'],
  ])('shows why the Host refused to open it', async (reason, text) => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a rejected Remote may carry any value.
    await tab({ ...installed, problem: { code: 'start', detail: '' } }, { open: () => Promise.reject(reason) })
    expect(screen.getByRole('status').textContent).toBe(en['ext.problem.start'])
    await press('Open')
    expect(screen.getByRole('alert').textContent).toBe(text)
  })

  it('leads to the Extensions page when it is not installed', async () => {
    const { showExtensions } = await tab()
    expect(screen.getByRole('status').textContent).toBe('Agent3D is not installed.')
    await press('Go to Extensions')
    expect(showExtensions).toHaveBeenCalledOnce()
  })

  it('does not show an address of another computer', async () => {
    await tab({ ...installed, ...running }, { local: false })
    expect(screen.queryByTitle(en['ext.frame'])).toBeNull()
    expect(screen.getByRole('status').textContent).toBe(en['ext.remote'])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('titles the tab with the mark and the name', () => {
    const { container } = render(<WorkbenchTitle {...{ useTabInfo: () => ({ tab: { title: 'Agent3D' } }) } as unknown as Parameters<typeof WorkbenchTitle>[0]} />)
    expect(container.textContent).toBe('Agent3D')
    expect(container.querySelector('svg')).not.toBeNull()
  })
})

describe('Agent3DRow', () => {
  const image = (id: string) => ({ type: 'image', attachment: { attachmentId: id } })
  const settled = (facts: object = {}) => ({ kind: 'tool-result', content: [], isError: false, ...facts })
  async function row(block: object, overrides: Partial<Agent3DRowProps> = {}) {
    const props = {
      toolName: 'mcp__agent3d__steps', block, sessionId: 's1', inspect: vi.fn(), openOnce: vi.fn(), open: vi.fn(),
      loadImage: vi.fn((ref: { attachmentId: string }) => Promise.resolve(`blob:${ref.attachmentId}`)), ...overrides,
    }
    const view = render(<Agent3DRow {...props as unknown as Agent3DRowProps} t={t} />)
    await wait()
    return { ...props, view, state: view.container.querySelector('[data-state]')?.getAttribute('data-state') }
  }

  it.each([
    ['agent_look', 'ext.does.look'], ['fea_solve', 'ext.does.verify'], ['parts_check_collisions', 'ext.does.verify'],
    ['print_prepare', 'ext.does.manufacture'], ['shape_export', 'ext.does.manufacture'], ['firmware', 'ext.does.electronics'],
    ['steps', 'ext.does.assemble'], ['parts_place', 'ext.does.assemble'], ['shape_edit', 'ext.does.shape'], ['parts_edit', 'ext.does.shape'],
    ['versions', 'ext.does.project'], ['something__new', 'ext.does.project'],
  ])('says in plain words what %s does', (tool, key) => {
    expect(describeWork(`mcp__agent3d__${tool}`)).toBe(key)
  })

  it('shows the workbench when a call starts, and again when the user asks', async () => {
    const { openOnce, open, inspect, view, state } = await row({ name: 'x', argsRaw: '{}' })
    expect(state).toBe('running')
    expect(view.container.textContent).toContain('Agent3DAssembles the parts')
    expect(openOnce).toHaveBeenCalledWith('s1')
    await press('See in 3D')
    expect(open).toHaveBeenCalledOnce()
    await press('Details')
    expect(inspect).toHaveBeenCalledOnce()
  })

  it.each([
    ['ok', {}], ['error', { isError: true }], ['stopped', { isError: true, error: { code: 'interrupted' } }],
  ])('leaves the workbench alone for a call that ended as %s', async (expected, facts) => {
    const { openOnce, state } = await row(settled(facts), { inspect: undefined })
    expect(state).toBe(expected)
    expect(openOnce).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
  })

  it('shows the pictures that the call returned', async () => {
    const { view } = await row(settled({ content: [{ type: 'text', text: '{}' }, image('a'), image('b')] }))
    expect(view.getAllByAltText(en['ext.pictureOfCall']).map(item => item.getAttribute('src'))).toEqual(['blob:a', 'blob:b'])
  })

  it('goes without a picture that cannot be read, or that arrives after the row left', async () => {
    const block = settled({ content: [image('a')] })
    const { view } = await row(block, { loadImage: () => Promise.reject(new Error('gone')) })
    expect(view.container.querySelector('img')).toBeNull()
    const late = Promise.withResolvers<string>()
    const other = await row(block, { loadImage: () => late.promise })
    other.view.unmount()
    late.resolve('blob:a')
    await wait()
    expect(document.querySelector('img')).toBeNull()
  })
})

describe('registration', () => {
  async function boot(current: string | undefined = 's1') {
    const ctx = new Context()
    await ctx.plugin(SlotRegistry).await()
    ctx.provide('locale', new LocaleRuntime(ctx))
    new (class extends Service { constructor(owner: Context) { super(owner, 'remote') } })(ctx)
    const answer = vi.fn(() => Promise.resolve({ ok: true, value: extension(installed) }))
    const remote = {
      listExtensions: vi.fn(() => Promise.resolve({ ok: true, value: [extension()] })),
      installExtension: answer, openExtension: answer, uninstallExtension: answer, disconnectExtension: answer, cancelExtension: answer,
    }
    ctx.provide('remote.mcpManager', {})
    ctx.provide('remote.extensionManager', remote)
    ctx.provide('settingsNavigation', {} as never)
    const selectPanel = vi.fn()
    const startSession = vi.fn()
    const openTab = vi.fn()
    ctx.provide('layout', { selectPanel } as never)
    ctx.provide('sessions', { list: { getSnapshot: () => ({ current }) } } as never)
    ctx.provide('uiWorkspace', { startSession } as never)
    const tabs = new SidebarRightTabRegistry(ctx)
    ctx.provide('sidebarRightTabs', tabs as never)
    ctx.provide('sidebarRight', { openTab } as never)
    const slots = ctx.get('slots') as SlotRegistry
    const seats = ['main', 'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title', 'tool.call.toolview']
    slots.register({
      name: 'root', children: { 'sidebar.panellist': { kind: 'list', scope: 'root' }, ...Object.fromEntries(seats.map(name => [name, { kind: 'keyed', scope: 'root' }])) },
    } as never, () => null)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const entry = (name: string, key: string) =>
      slots.entriesOfSlot(name as never).find(({ options }) => (options as { key?: string }).key === key) as unknown as
        { component: ComponentType<never>; inject: () => unknown } | undefined
    return { ctx, fiber, remote, answer, tabs, selectPanel, startSession, openTab, entry, slots }
  }

  it('fills the page, the tab, its title, and the rows of every tool, and takes them back', async () => {
    const { ctx, fiber, entry, tabs } = await boot()
    expect(entry('main', EXTENSIONS_PANEL)?.component).toBe(ExtensionsPanel)
    expect(entry('sidebar.right.pane.tab', WORKBENCH_ID)?.component).toBe(Workbench)
    expect(entry('sidebar.right.pane.tab.title', WORKBENCH_ID)?.component).toBe(WorkbenchTitle)
    expect(entry('tool.call.toolview', TOOLS_KEY)?.component).toBe(Agent3DRow)
    const type = tabs.get(WORKBENCH_KIND)
    expect(type?.title('')).toBe('Agent3D')
    expect(type?.guide?.map(item => [item.title(), item.description?.()])).toEqual([['Agent3D', en['ext.guide']]])
    await fiber.dispose()
    expect(entry('tool.call.toolview', TOOLS_KEY)).toBeUndefined()
    expect(tabs.get(WORKBENCH_KIND)).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('passes each press to the Host, with the words of its questions in the language of the page', async () => {
    const { ctx, entry, answer, remote } = await boot()
    const page = entry('main', EXTENSIONS_PANEL)?.inject() as ExtensionsPanelInjected
    for (const action of [page.install, page.open, page.uninstall, page.disconnect, page.cancel]) await action()
    const connect = { id: 'agent3d', copy: { header: 'Agent3D', allow: 'Allow', refuse: 'Do not allow' } }
    expect(answer.mock.calls).toEqual([[connect], [connect], [{ id: 'agent3d' }], [{ id: 'agent3d' }], [{ id: 'agent3d' }]])
    expect(page.hooks.extensions.getSnapshot()).toMatchObject({ agent3d: { installed: true } })
    page.hooks.extensions.subscribe(() => {})()
    expect(remote.listExtensions).toHaveBeenCalledOnce()
    answer.mockResolvedValueOnce({ ok: false, error: { message: 'offline' } } as never)
    await expect(page.open()).rejects.toThrow('offline')
    await ctx.fiber.dispose()
  })

  it('shows the workbench as soon as the conversation is on screen', async () => {
    const { ctx, entry, selectPanel, startSession, openTab } = await boot()
    const page = entry('main', EXTENSIONS_PANEL)?.inject() as ExtensionsPanelInjected
    openTab.mockImplementationOnce(() => { throw new Error('no seat') }).mockImplementationOnce(() => { throw new Error('no seat') })
    page.showWorkbench()
    expect(selectPanel).toHaveBeenCalledWith(null)
    expect(startSession).not.toHaveBeenCalled()
    await wait(5000)
    expect(openTab.mock.calls).toEqual([[WORKBENCH_KIND], [WORKBENCH_KIND], [WORKBENCH_KIND]])
    await ctx.fiber.dispose()
  })

  it('starts a session when there is none, and gives up when no conversation appears', async () => {
    const { ctx, entry, startSession, openTab } = await boot('')
    vi.spyOn(ctx.sessions.list, 'getSnapshot').mockReturnValue({} as never)
    const page = entry('main', EXTENSIONS_PANEL)?.inject() as ExtensionsPanelInjected
    openTab.mockImplementation(() => { throw new Error('no seat') })
    page.showWorkbench()
    expect(startSession).toHaveBeenCalledOnce()
    await wait(60_000)
    expect(openTab).toHaveBeenCalledTimes(101)
    await ctx.fiber.dispose()
  })

  it('opens the tab once for each session that works with it, and always when asked', async () => {
    const { ctx, entry, openTab, selectPanel } = await boot()
    const row = entry('tool.call.toolview', TOOLS_KEY)?.inject() as Pick<Agent3DRowProps, 'open' | 'openOnce'>
    row.openOnce('s1')
    row.openOnce('s1')
    row.openOnce('s2')
    expect(openTab).toHaveBeenCalledTimes(2)
    row.open()
    expect(openTab).toHaveBeenCalledTimes(3)
    const tab = entry('sidebar.right.pane.tab', WORKBENCH_ID)?.inject() as WorkbenchInjected
    expect(tab.local).toBe(true)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    tab.enlarge(ADDRESS)
    expect(open).toHaveBeenCalledWith(ADDRESS, '_blank', 'noopener')
    tab.showExtensions()
    expect(selectPanel).toHaveBeenCalledWith(EXTENSIONS_PANEL)
    await ctx.fiber.dispose()
  })
})
