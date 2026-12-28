import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { JSDOM } from 'jsdom'

const { views, FakeContents } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  class FakeContents extends EventEmitter {
    url = ''
    title = 'Session — TraceAgent'
    readonly scripts: string[] = []
    answer: (code: string) => unknown = () => true
    readonly loadURL = vi.fn(async (url: string) => { this.url = url })
    readonly focus = vi.fn()
    readonly close = vi.fn()
    readonly isDevToolsOpened = vi.fn(() => false)
    readonly isCurrentlyAudible = vi.fn(() => false)
    readonly capturePage = vi.fn(async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('picture') }))
    getURL() { return this.url }
    getTitle() { return this.title }
    isDestroyed() { return false }
    async executeJavaScript(code: string) { this.scripts.push(code); return this.answer(code) }
  }
  const views: { webContents: InstanceType<typeof FakeContents> }[] = []
  return { views, FakeContents }
})
vi.mock('electron', () => ({
  WebContentsView: class {
    readonly webContents = new FakeContents()
    readonly setBackgroundColor = vi.fn()
    readonly setBounds = vi.fn()
    constructor() { views.push(this) }
  },
}))

const { PAGE_MAY_REST, REST_AFTER, restWhileMinimized } = await import('../src/page-rest.ts')
const RESTING = 'traceagent-app://shell/resting.html'
const PAGE = 'traceagent-app://app/index.html#/s/one'

function open() {
  const contents = new FakeContents()
  contents.url = PAGE
  let minimized = false
  const window = Object.assign(new FakeContents(), {
    webContents: contents,
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    isMinimized: () => minimized,
    isFocused: () => true,
    setTitle: vi.fn(),
  })
  const shell = {
    ready: vi.fn(() => true),
    working: vi.fn(async () => false),
    navigate: vi.fn(async (url: string) => { contents.url = url }),
  }
  const rest = restWhileMinimized(window as unknown as BrowserWindow, { restingUrl: RESTING, ...shell })
  return {
    contents, window, shell, rest,
    minimize: () => { minimized = true; window.emit('minimize') },
    restore: () => { minimized = false; window.emit('restore') },
  }
}

beforeEach(() => { views.length = 0; vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('page of a minimized window', () => {
  it('is replaced by its picture after the delay and returns under that picture', async () => {
    const { contents, window, shell, rest, minimize, restore } = open()
    minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER - 1)
    expect(shell.navigate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(contents.url).toBe(RESTING)
    expect(rest.picture?.toString()).toBe('picture')

    const order: string[] = []
    window.contentView.addChildView.mockImplementation(() => { order.push('cover') })
    shell.navigate.mockImplementation(async (url) => { order.push(url); contents.url = url })
    window.contentView.removeChildView.mockImplementation(() => { order.push('uncover') })
    restore()
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['cover', PAGE, 'uncover'])
    expect(views[0]!.webContents.scripts).toEqual(['window.traceagentResting.painted', 'window.traceagentResting.leave()'])
    expect(views[0]!.webContents.close).toHaveBeenCalledOnce()
    expect(rest.picture).toBeUndefined()
    expect(contents.focus).toHaveBeenCalledOnce()
  })

  it('keeps the window title until the application is back', async () => {
    const { window, minimize, restore } = open()
    const update = (): boolean => {
      const event = { preventDefault: vi.fn() }
      window.emit('page-title-updated', event)
      return event.preventDefault.mock.calls.length > 0
    }
    expect(update()).toBe(false)
    minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER)
    expect(update()).toBe(true)
    restore()
    await vi.advanceTimersByTimeAsync(0)
    expect(window.setTitle).toHaveBeenLastCalledWith('Session — TraceAgent')
    expect(update()).toBe(false)
  })

  it('stays loaded when the window returns before the delay', async () => {
    const { shell, minimize, restore } = open()
    minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER / 2)
    restore()
    await vi.advanceTimersByTimeAsync(REST_AFTER * 2)
    expect(shell.navigate).not.toHaveBeenCalled()
  })

  it.each(['shell', 'agent', 'page', 'devtools', 'sound'])('waits while the %s needs it, then rests', async (reason) => {
    const { contents, shell, minimize } = open()
    if (reason === 'shell') shell.ready.mockReturnValue(false)
    if (reason === 'agent') shell.working.mockResolvedValue(true)
    if (reason === 'page') contents.answer = () => false
    if (reason === 'devtools') contents.isDevToolsOpened.mockReturnValue(true)
    if (reason === 'sound') contents.isCurrentlyAudible.mockReturnValue(true)
    minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER * 2)
    expect(shell.navigate).not.toHaveBeenCalled()
    shell.ready.mockReturnValue(true)
    shell.working.mockResolvedValue(false)
    contents.answer = () => true
    contents.isDevToolsOpened.mockReturnValue(false)
    contents.isCurrentlyAudible.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(REST_AFTER)
    expect(contents.url).toBe(RESTING)
  })

  it('returns behind the minimized window when an Agent starts working', async () => {
    const { contents, shell, minimize } = open()
    minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER)
    shell.working.mockResolvedValue(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(contents.url).toBe(PAGE)
    expect(views).toHaveLength(0)
  })

  it('returns when the window is restored while the resting page loads', async () => {
    const { contents, shell, minimize, restore } = open()
    const loaded = Promise.withResolvers<undefined>()
    shell.navigate.mockImplementationOnce(async (url) => { await loaded.promise; contents.url = url })
    minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER)
    restore()
    loaded.resolve(undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(contents.url).toBe(PAGE)
  })

  it('leaves a startup error in place and uncovers an application that never settles', async () => {
    const failed = open()
    failed.minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER)
    failed.contents.url = 'traceagent-app://shell/startup.html'
    failed.restore()
    await vi.advanceTimersByTimeAsync(0)
    expect(failed.contents.url).toBe('traceagent-app://shell/startup.html')
    expect(failed.window.setTitle).toHaveBeenCalledOnce()

    const slow = open()
    slow.minimize()
    await vi.advanceTimersByTimeAsync(REST_AFTER)
    slow.contents.answer = () => new Promise(() => {})
    slow.restore()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(slow.window.contentView.removeChildView).toHaveBeenCalledOnce()
  })
})

describe('PAGE_MAY_REST', () => {
  const PAGE_HTML = `<div data-rightbar-collapsed><div id="root"><div data-conversation-scroll></div>
    <div data-composer-card><div data-composer-input></div></div></div></div>`
  function mayRest(change: (document: Document) => void = () => {}): unknown {
    const { window } = new JSDOM(PAGE_HTML, { runScripts: 'outside-only' })
    window.Element.prototype.checkVisibility = () => true
    change(window.document)
    return window.eval(PAGE_MAY_REST)
  }

  it('allows an idle page and refuses every state a reload would lose', () => {
    expect(mayRest()).toBe(true)
    expect(mayRest((d) => { d.querySelector('[data-composer-input]')!.textContent = 'draft' })).toBe(false)
    expect(mayRest((d) => { d.querySelector('[data-composer-card]')!.setAttribute('data-composer-attachments', '') })).toBe(false)
    expect(mayRest((d) => { d.querySelector('[data-composer-input]')!.remove() })).toBe(false)
    expect(mayRest((d) => { d.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>') })).toBe(false)
    expect(mayRest((d) => { d.documentElement.setAttribute('data-ta-working', '') })).toBe(false)
    expect(mayRest((d) => { d.querySelector('[data-rightbar-collapsed]')!.setAttribute('data-sidebar-changed', '') })).toBe(false)
    expect(mayRest((d) => { d.querySelector('[data-rightbar-collapsed]')!.removeAttribute('data-rightbar-collapsed') })).toBe(false)
    expect(mayRest((d) => {
      Object.defineProperty(d.querySelector('[data-conversation-scroll]')!, 'scrollHeight', { value: 900 })
    })).toBe(false)
  })
})
