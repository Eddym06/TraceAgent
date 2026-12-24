import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { runInContext } from 'node:vm'

const { views, FakeContents, FakeView } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  class FakeContents extends EventEmitter {
    readonly scripts = new Map<string, PromiseWithResolvers<unknown>>()
    readonly loadURL = vi.fn(async () => {})
    readonly setWindowOpenHandler = vi.fn()
    readonly focus = vi.fn()
    readonly close = vi.fn()
    isDestroyed() { return false }
    script(name: string) {
      let entry = this.scripts.get(name)
      if (entry === undefined) this.scripts.set(name, entry = Promise.withResolvers<unknown>())
      return entry
    }
    executeJavaScript(code: string) {
      return this.script(/traceagentIntro\.(\w+)/.exec(code)?.[1] ?? 'application').promise
    }
  }
  const views: FakeView[] = []
  class FakeView {
    readonly webContents = new FakeContents()
    readonly setBackgroundColor = vi.fn()
    readonly setBounds = vi.fn()
    constructor() { views.push(this) }
  }
  return { views, FakeContents, FakeView }
})
vi.mock('electron', () => ({ WebContentsView: FakeView }))

const { showIntro } = await import('../src/intro.ts')

function open() {
  const contents = new FakeContents()
  const window = Object.assign(new FakeContents(), {
    webContents: contents,
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    getContentBounds: vi.fn(() => ({ x: 5, y: 6, width: 800, height: 600 })),
  })
  const intro = showIntro(window as unknown as BrowserWindow, 'traceagent-app://shell/intro.html', '#111318')
  const view = views.at(-1)!
  return { intro, view, window, application: contents }
}

beforeEach(() => { views.length = 0; vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('desktop intro overlay', () => {
  it('leaves only after both the intro has played and the application has painted', async () => {
    const { intro, view, window, application } = open()
    expect(window.contentView.addChildView).toHaveBeenCalledWith(view)
    let done = false
    const finished = intro.finish().then(() => { done = true })
    view.webContents.script('painted').resolve(undefined)
    view.webContents.script('played').resolve(undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(view.setBackgroundColor.mock.calls).toEqual([['#111318'], ['#00000000']])
    expect(view.webContents.scripts.has('leave')).toBe(false)
    application.script('application').resolve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(view.webContents.scripts.has('leave')).toBe(true)
    expect(done).toBe(false)
    view.webContents.script('leave').resolve(undefined)
    await finished
    expect(window.contentView.removeChildView).toHaveBeenCalledExactlyOnceWith(view)
    expect(view.webContents.close).toHaveBeenCalledOnce()
    expect(application.focus).toHaveBeenCalledOnce()
  })

  it('never covers the whole window, and follows its size', () => {
    const { intro, view, window } = open()
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 800, height: 599 })
    window.getContentBounds.mockReturnValue({ x: 5, y: 6, width: 1000, height: 700 })
    window.emit('resize')
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 1000, height: 699 })
    intro.dismiss()
    window.emit('resize')
    expect(view.setBounds).toHaveBeenCalledTimes(2)
  })

  it('goes away when its page never answers or fails', async () => {
    const silent = open()
    const finished = silent.intro.finish()
    await vi.advanceTimersByTimeAsync(12_000)
    await finished
    expect(silent.window.contentView.removeChildView).toHaveBeenCalledOnce()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = open()
    broken.view.webContents.script('painted').reject(new Error('intro page failed'))
    broken.application.script('application').resolve(true)
    broken.view.webContents.script('leave').resolve(undefined)
    await broken.intro.finish()
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: 'intro page failed' }))
    expect(broken.window.contentView.removeChildView).toHaveBeenCalledOnce()
  })

  it('stays removed after a dismissal during the launch', async () => {
    const { intro, view, window, application } = open()
    const finished = intro.finish()
    intro.dismiss()
    intro.dismiss()
    for (const name of ['painted', 'played']) view.webContents.script(name).resolve(undefined)
    application.script('application').resolve(true)
    await finished
    expect(window.contentView.removeChildView).toHaveBeenCalledOnce()
    expect(view.webContents.scripts.has('leave')).toBe(false)
    expect(application.focus).not.toHaveBeenCalled()
  })

  it('is removed when its renderer exits', () => {
    const { view, window } = open()
    view.webContents.emit('render-process-gone')
    expect(window.contentView.removeChildView).toHaveBeenCalledOnce()
  })
})

describe('desktop intro page', () => {
  /** Run the page's modules in jsdom with frames driven by the test. */
  function page(matches: (query: string) => boolean) {
    const read = (file: string): string => readFileSync(new URL(`../renderer/${file}`, import.meta.url), 'utf8')
    const dom = new JSDOM(read('intro.html'), { runScripts: 'outside-only', url: 'https://shell.test/intro.html' })
    const frames: ((now: number) => void)[] = []
    Object.assign(dom.window, {
      matchMedia: (query: string) => ({ matches: matches(query) }),
      requestAnimationFrame: (callback: (now: number) => void) => frames.push(callback),
      setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
    })
    const names = /export\s*\{([^}]*)\};?\s*$/u
    const glyph = read('intro-glyph.js')
    const exported = (names.exec(glyph)?.[1] ?? '').split(',').map((entry) => {
      const [local = '', name = local] = entry.trim().split(' as ')
      return `${name}: ${local}`
    })
    const script = `(() => { const intro = (() => { ${glyph.replace('export const glyphMarkup', 'const glyphMarkup').replace(names, '')}; return { glyphMarkup, ${exported.join(',')} } })();
      ${read('intro.js').replace(/import (\{[^}]*\}) from '[^']+'/u, 'const $1 = intro')} })()`
    runInContext(script, dom.getInternalVMContext())
    const step = (now: number): void => { for (const frame of frames.splice(0)) frame(now) }
    const body = dom.window.document.body
    const reveal = (): string | null | undefined => dom.window.document.querySelector('[data-glyph-reveal="body"]')?.getAttribute('stroke-dasharray')
    const intro = (dom.window as unknown as { traceagentIntro: { played: Promise<void>; leave(): Promise<void> } }).traceagentIntro
    return { dom, body, step, reveal, intro }
  }

  it('shows the name only after the glyph has drawn itself completely', async () => {
    const { dom, body, step, reveal, intro } = page(query => query.includes('dark'))
    expect(dom.window.document.documentElement.dataset.tone).toBe('dark')
    expect(reveal()).toMatch(/^0 /u)
    step(1_000)
    step(3_200)
    await vi.advanceTimersByTimeAsync(0)
    expect(body.classList.contains('named')).toBe(false)
    step(3_400)
    await vi.advanceTimersByTimeAsync(0)
    expect(body.classList.contains('named')).toBe(true)
    expect(reveal()).not.toMatch(/^0 /u)
    let played = false
    void intro.played.then(() => { played = true })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(played).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(played).toBe(true)
    void intro.leave()
    expect(body.classList.contains('leaving')).toBe(true)
  })

  it('shows the finished mark and the name at once when motion is reduced', async () => {
    const { dom, body, reveal } = page(query => query.includes('reduce'))
    await vi.advanceTimersByTimeAsync(0)
    expect(dom.window.document.documentElement.dataset.tone).toBe('light')
    expect(body.classList.contains('named')).toBe(true)
    expect(reveal()).not.toMatch(/^0 /u)
  })
})
