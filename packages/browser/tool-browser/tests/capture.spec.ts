/** Still captures: what one visit does to the browser, with a scripted Chromium and with the real one. */

import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'playwright-core'
import { capturePage, compareCaptures } from '../src/capture.ts'
import type { CaptureRequest } from '../src/capture.ts'
import { BrowserManager } from '../src/session.ts'

const DESKTOP = { width: 800, height: 600, mobile: false }
const PHONE = { width: 390, height: 844, mobile: true }

function request(url: string, overrides: Partial<CaptureRequest> = {}): CaptureRequest {
  const { signal } = new AbortController()
  return { url, screen: DESKTOP, maxHeight: 5_000, maxImageBytes: 1_000_000, timeoutMs: 20_000, signal, ...overrides }
}

interface Script {
  readonly height?: number
  readonly png?: number
  readonly status?: number
  readonly goto?: () => Promise<unknown>
  readonly quiet?: boolean
  readonly answer?: unknown
}

/** A Chromium whose page answers as written, with a record of what it was asked. */
function scripted(script: Script = {}) {
  const listeners = new Map<string, (value: unknown) => void>()
  const shots: { type: string; clip: { height: number } }[] = []
  let handle: (route: unknown) => Promise<void> = () => Promise.resolve()
  const page = {
    on: (event: string, listener: (value: unknown) => void) => { listeners.set(event, listener) },
    goto: script.goto ?? (() => Promise.resolve(script.status === undefined ? null : { status: () => script.status })),
    waitForLoadState: () => script.quiet === false ? Promise.reject(new Error('still polling')) : Promise.resolve(),
    evaluate: () => Promise.resolve(script.answer ?? { height: script.height ?? 900, text: 'x'.repeat(700) }),
    screenshot: (options: { type: string; clip: { height: number } }) => {
      shots.push(options)
      return Promise.resolve(Buffer.alloc(options.type === 'png' ? script.png ?? 10 : 5))
    },
    title: () => Promise.resolve('Shop'),
    url: () => 'http://localhost:1/home',
  }
  const context = {
    route: (_pattern: string, handler: typeof handle) => { handle = handler; return Promise.resolve() },
    newPage: () => Promise.resolve(page),
    close: vi.fn(() => Promise.resolve()),
  }
  const newContext = vi.fn(() => Promise.resolve(context))
  return { browser: { newContext } as unknown as Browser, newContext, context, shots, listeners, route: (route: unknown) => handle(route) }
}

describe('capturePage', () => {
  it('takes the whole page in a clean context and reports what identifies it', async () => {
    const chromium = scripted({ status: 200 })
    const work = capturePage(chromium.browser, {}, request('http://localhost:1/'))
    await vi.waitFor(() => { expect(chromium.listeners.has('console')).toBe(true) })
    for (let index = 0; index < 12; index += 1) chromium.listeners.get('pageerror')?.(new Error(`broken ${String(index)}`))
    chromium.listeners.get('console')?.({ type: () => 'log', text: () => 'fine' })
    chromium.listeners.get('console')?.({ type: () => 'error', text: () => 'one too many' })
    const capture = await work
    expect(capture).toMatchObject({ mediaType: 'image/png', width: 800, height: 900, title: 'Shop', status: 200, url: 'http://localhost:1/home' })
    expect(capture.text).toHaveLength(600)
    expect(capture.errors).toEqual(Array.from({ length: 10 }, (_, index) => `broken ${String(index)}`))
    expect(chromium.newContext).toHaveBeenCalledWith(expect.objectContaining({ isMobile: false, deviceScaleFactor: 1, reducedMotion: 'reduce' }))
    expect(chromium.context.close).toHaveBeenCalledTimes(1)
  })

  it('is a touch phone when asked, never shorter than the screen and never taller than the limit', async () => {
    const short = scripted({ height: 100, quiet: false })
    const capture = await capturePage(short.browser, {}, request('http://localhost:1/', { screen: PHONE }))
    expect(capture.height).toBe(844)
    expect(capture).not.toHaveProperty('status')
    expect(short.newContext).toHaveBeenCalledWith(expect.objectContaining({ isMobile: true, hasTouch: true, deviceScaleFactor: 2 }))
    const long = scripted({ height: 90_000 })
    expect((await capturePage(long.browser, {}, request('http://localhost:1/'))).height).toBe(5_000)
  })

  it('keeps a large picture as JPEG', async () => {
    const chromium = scripted({ png: 2_000_000 })
    const capture = await capturePage(chromium.browser, {}, request('http://localhost:1/'))
    expect(capture).toMatchObject({ mediaType: 'image/jpeg' })
    expect(capture.image).toHaveLength(5)
    expect(chromium.shots.map(({ type }) => type)).toEqual(['png', 'jpeg'])
  })

  it('reaches only the addresses the browser may reach', async () => {
    const policy = { blockedHosts: ['tracker.example'] }
    await expect(capturePage(scripted().browser, policy, request('https://tracker.example/'))).rejects.toThrow()
    const chromium = scripted()
    await capturePage(chromium.browser, policy, request('http://localhost:1/'))
    const visit = async (url: string): Promise<string> => {
      const calls: string[] = []
      await chromium.route({
        request: () => ({ url: () => url, isNavigationRequest: () => false }),
        continue: () => { calls.push('continue'); return Promise.resolve() },
        abort: (reason: string) => { calls.push(reason); return Promise.resolve() },
      })
      return calls.join()
    }
    expect(await visit('http://localhost:1/app.js')).toBe('continue')
    expect(await visit('https://tracker.example/pixel.gif')).toBe('blockedbyclient')
  })

  it('closes the page when the visit is called off, and reports what the page failed with otherwise', async () => {
    const cancel = new AbortController()
    let fail: (error: Error) => void = () => { throw new Error('the page was not opened') }
    const chromium = scripted({ goto: () => new Promise((_resolve, reject) => { fail = reject }) })
    const work = capturePage(chromium.browser, {}, request('http://localhost:1/', { signal: cancel.signal }))
    await vi.waitFor(() => { expect(chromium.listeners.size).toBe(2) })
    chromium.context.close.mockImplementationOnce(() => { fail(new Error('target closed')); return Promise.reject(new Error('already closed')) })
      .mockImplementation(() => Promise.resolve())
    cancel.abort(new Error('called off'))
    await expect(work).rejects.toThrow('called off')
    await expect(capturePage(scripted().browser, {}, request('http://localhost:1/', { signal: cancel.signal }))).rejects.toThrow('called off')
    const broken = scripted({ goto: () => Promise.reject(new Error('connection refused')) })
    await expect(capturePage(broken.browser, {}, request('http://localhost:1/'))).rejects.toThrow('connection refused')
    expect(broken.context.close).toHaveBeenCalledTimes(1)
  })
})

describe('compareCaptures', () => {
  it('says how much differs and from where', async () => {
    const picture = { image: Buffer.from('x'), mediaType: 'image/png' } as const
    const different = scripted({ answer: { changed: 0.5, from: 0.25 } })
    expect(await compareCaptures(different.browser, picture, picture)).toEqual({ changed: 0.5, from: 0.25 })
    expect(different.context.close).toHaveBeenCalledTimes(1)
    expect(await compareCaptures(scripted({ answer: { changed: 0, from: 0 } }).browser, picture, picture)).toEqual({ changed: 0 })
  })
})

describe('the real Chromium', () => {
  let site: Server
  let base = ''

  beforeAll(async () => {
    site = createServer((req, res) => {
      const url = new URL(req.url as string, 'http://localhost')
      if (url.pathname === '/missing') res.statusCode = 404
      const color = url.searchParams.get('color') ?? 'blue'
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Shop</title>
        <style>body{margin:0}header{height:1500px;background:white}main{height:500px;background:${color}}</style>
        <header>Welcome</header><main></main><script>console.error('broken ${color}')</script>`)
    })
    await new Promise<void>((resolve) => { site.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${String((site.address() as AddressInfo).port)}`
  })

  afterAll(async () => { await new Promise((resolve) => { site.close(resolve) }) })

  it('captures two versions at once, finds where they differ, and closes when nothing uses it', async () => {
    const manager = new BrowserManager({ paceMs: 0 })
    try {
      const [blue, green, phone] = await Promise.all([
        manager.capture(request(`${base}/`)), manager.capture(request(`${base}/?color=green`)),
        manager.capture(request(`${base}/missing`, { screen: PHONE })),
      ])
      expect(blue).toMatchObject({ mediaType: 'image/png', width: 800, height: 2_000, title: 'Shop', status: 200, text: 'Welcome', errors: ['broken blue'] })
      expect([...blue.image.slice(1, 4)]).toEqual([...Buffer.from('PNG')])
      expect(phone).toMatchObject({ width: 390, height: 2_000, status: 404 })
      const { changed, from } = await manager.compare(blue, green)
      expect(changed).toBeCloseTo(0.25, 2)
      expect(from).toBeCloseTo(0.75, 2)
      expect(await manager.compare(blue, blue)).toEqual({ changed: 0 })

      // A picture never closes the browser of an agent session, nor the other way round.
      const session = await manager.session('agent')
      await manager.capture(request(`${base}/`))
      await (await session.tab()).page.goto(`${base}/`)
      const during = manager.capture(request(`${base}/?color=red`))
      await manager.closeSession('agent')
      expect((await during).errors).toEqual(['broken red'])
    } finally {
      await manager.dispose()
    }
  }, 120_000)
})
