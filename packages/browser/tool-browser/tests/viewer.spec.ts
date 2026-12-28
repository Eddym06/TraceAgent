import { createServer } from 'node:http'
import type { Server, IncomingMessage, ServerResponse } from 'node:http'
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium } from 'playwright-core'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as BrowserPlugin from '../src/index.ts'
import * as BrowserService from '../src/service.ts'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { hostIsAddress, sameOrigin } from '../src/viewer.ts'
import { VIEWER_STRINGS, pickViewerLang } from '../src/viewer-page.ts'

const PAGE = `<!doctype html><html><head><title>Fixture Shop</title>
<style>
  body{font:16px sans-serif;margin:0} .pointer{cursor:pointer;padding:6px;border:1px solid #999;display:inline-block}
  #cover{position:absolute;left:0;top:0;right:0;bottom:0;background:#fff;z-index:5}
  #scroller{height:120px;width:300px;overflow:auto;border:1px solid #333} #scroller div{height:400px}
  .tall{height:2600px;background:linear-gradient(#fff,#ccc)}
  dialog{border:2px solid #333}
</style></head><body>
<header><nav><a href="/other">Other page</a> <a href="#pricing">Pricing</a></nav></header>
<main>
  <h1>Fixture Shop</h1>
  <p>Welcome to the fixture. Prices update below.</p>
  <form id="f" action="/submitted" method="get">
    <label for="q">Search products</label><input id="q" name="q" type="text" placeholder="e.g. lamp">
    <label for="pw">Password</label><input id="pw" name="pw" type="password">
    <label for="c">Country</label>
    <select id="c" name="c"><option>Spain</option><option>Chile</option><option>Peru</option></select>
    <label><input id="terms" name="terms" type="checkbox"> Accept terms</label>
    <button type="submit" id="go">Go search</button>
  </form>
  <button id="add" onclick="document.getElementById('msg').textContent='Added to cart';var b=document.createElement('button');b.textContent='Checkout now';b.id='co';document.body.appendChild(b)">Add to cart</button>
  <div id="msg" aria-live="polite"></div>
  <div class="pointer" onclick="this.textContent='clicked div'">Clickable div</div>
  <button id="hidden-btn" style="display:none">Hidden button</button>
  <div style="position:relative;display:inline-block"><button id="under">Covered button</button><div id="cover"></div></div>
  <button id="modal-open" onclick="document.getElementById('dlg').showModal()">Open dialog</button>
  <button id="alert-open" onclick="alert('Continue with this step?')">Open browser dialog</button>
  <dialog id="dlg"><p>Are you sure?</p><button onclick="document.getElementById('dlg').close()">Close dialog</button></dialog>
  <div id="scroller" tabindex="0"><div>scrolling area</div></div>
  <div id="host"></div>
  <iframe id="fr" title="inner frame" srcdoc="<button id='inner'>Inside frame</button>" width="300" height="60"></iframe>
  <div class="tall">tall spacer</div>
  <h2 id="pricing">Pricing</h2><p>Bottom of the page.</p><a href="/bottom">Bottom link</a>
</main>
<script>
  const host=document.getElementById('host'); const root=host.attachShadow({mode:'open'});
  root.innerHTML='<button id="sb">Shadow button</button>';
  setTimeout(()=>{const p=document.createElement('p');p.textContent='Late price: 99 USD';document.querySelector('main').insertBefore(p,document.getElementById('f'))},300)
</script>
</body></html>`


interface Route { kind: string; path: string; handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }

let site: Server
let app: Server
let siteBase = ''
let appBase = ''
const routes: Route[] = []

beforeAll(async () => {
  site = createServer((_q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(PAGE) })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', () => { resolve() }))
  siteBase = `http://127.0.0.1:${String((site.address() as { port: number }).port)}`
  app = createServer((req, res) => {
    const path = new URL(String(req.url), 'http://x').pathname
    const route = routes.find(r => path === r.path || path.startsWith(`${r.path}/`))
    if (route === undefined) { res.statusCode = 404; res.end(); return }
    void route.handler(req, res)
  })
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', () => { resolve() }))
  appBase = `http://127.0.0.1:${String((app.address() as { port: number }).port)}`
}, 30_000)
afterAll(async () => {
  await new Promise<void>(resolve => site.close(() => { resolve() }))
  await new Promise<void>(resolve => app.close(() => { resolve() }))
})

describe('viewer', () => {
  it('rejects a Host header that names a domain', () => {
    expect(hostIsAddress('127.0.0.1:3000')).toBe(true)
    expect(hostIsAddress('localhost:3000')).toBe(true)
    expect(hostIsAddress('[::1]:3000')).toBe(true)
    expect(hostIsAddress('evil.example.com')).toBe(false)
    expect(hostIsAddress(undefined)).toBe(false)
  })

  it('picks the viewer language from the query, then Accept-Language, and every language has every key', () => {
    expect(pickViewerLang(null, 'es-DO,es;q=0.9,en;q=0.8')).toBe('es')
    expect(pickViewerLang('zh', 'es-ES')).toBe('zh')
    expect(pickViewerLang(null, 'fr-FR')).toBe('en')
    expect(pickViewerLang(undefined, undefined)).toBe('en')
    for (const lang of ['es', 'zh'] as const) expect(Object.keys(VIEWER_STRINGS[lang]).sort()).toEqual(Object.keys(VIEWER_STRINGS.en).sort())
  })

  it('mirrors the agent page live inside a sandboxed viewer', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('webServer', { register: (route: Route) => { routes.push(route); return () => { routes.splice(routes.indexOf(route), 1) } }, host: '127.0.0.1', port: 0 })
    await ctx.plugin(LocalFileSystem)
    await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false })
    await ctx.plugin(BrowserPlugin)
    const agent = { session: { id: 'sess-9', header: {}, requestHeader: () => undefined }, options: {} }
    const run = (name: string, args: Record<string, unknown> = {}) => ctx.tools.execute({ callId: ToolCallId('c' + String(Math.random())), name, arguments: args, signal: new AbortController().signal, agent } as never)
    expect(routes).toHaveLength(1)

    const executablePath = process.env.TRACEAGENT_BROWSER_EXECUTABLE
    const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath }).catch(async () => chromium.launch({ channel: 'chrome' }))
    try {
      await run('browser_navigate', { url: siteBase })
      const view = await browser.newPage({ viewport: { width: 480, height: 900 } })
      const errors: string[] = []
      view.on('pageerror', e => errors.push(e.message))
      view.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      await view.goto(`${appBase}/_ta/browser/s/sess-9/viewer?theme=dark`)
      await view.waitForFunction(() => document.querySelector('.replayer-wrapper iframe') !== null, undefined, { timeout: 15_000 })
      await view.waitForFunction(() => {
        const f = document.querySelector('.replayer-wrapper iframe') as HTMLIFrameElement | null
        return f?.contentDocument?.body?.innerText.includes('Fixture Shop') === true
      }, undefined, { timeout: 15_000 })

      const add = (await run('browser_observe')).content.map(b => (b.type === 'text' ? b.text : '')).join('')
      const id = Number(/\[(\d+)\] button "Add to cart"/.exec(add)?.[1])
      await run('browser_click', { id })
      await view.waitForFunction(() => {
        const f = document.querySelector('.replayer-wrapper iframe') as HTMLIFrameElement | null
        return f?.contentDocument?.body?.innerText.includes('Added to cart') === true
      }, undefined, { timeout: 15_000 })
      await view.waitForFunction(() => document.querySelectorAll('.row').length >= 2, undefined, { timeout: 10_000 })
      await view.waitForTimeout(600)
      const rows = await view.$$eval('.row .lbl', els => els.map(e => e.textContent))
      expect(rows.join('|')).toContain(`Click [${String(id)}] button "Add to cart"`)
      expect(await view.textContent('.row .state')).toBe('Done')
      expect(await view.textContent('.tab[aria-selected=true] span')).toBe('Fixture Shop')
      expect(await view.textContent('#url')).toContain('127.0.0.1')
      const fittedZoom = await view.textContent('#zoom-value')
      await view.click('#zoom-in')
      expect(await view.textContent('#zoom-value')).not.toBe(fittedZoom)
      await view.click('#zoom-fit')
      expect(await view.textContent('#zoom-value')).toBe(fittedZoom)

      const afterAdd = (await run('browser_observe')).content.map(block => block.type === 'text' ? block.text : '').join('')
      const alertMatch = /\[(\d+)\] button "Open browser dialog"/.exec(afterAdd)
      if (alertMatch === null) throw new Error(`Browser dialog control was not observed:\n${afterAdd}`)
      const alertId = Number(alertMatch[1])
      const dialogResult = await run('browser_click', { id: alertId })
      expect(dialogResult.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain('dialog is waiting for a decision')
      await view.waitForFunction(() => document.querySelector('.row[data-state=waiting]') !== null, undefined, { timeout: 10_000 })
      expect(await view.locator('.row[data-state=waiting]').getAttribute('title')).toContain('Continue with this step?')
      await run('browser_dialog', { action: 'dismiss' })
      await view.waitForFunction(() => document.querySelector('.row[data-state=done]') !== null, undefined, { timeout: 10_000 })

      await run('browser_tabs', { action: 'new' })
      await view.waitForFunction(() => document.querySelectorAll('.tab').length === 2, undefined, { timeout: 10_000 })
      const fixtureTab = view.locator('.tab').filter({ hasText: 'Fixture Shop' })
      const fixtureId = await fixtureTab.getAttribute('data-id')
      await fixtureTab.click()
      expect(await view.textContent('#view-hint')).toBe('Inspecting another tab')
      expect(await fixtureTab.getAttribute('aria-selected')).toBe('true')
      const blankTab = view.locator('.tab').filter({ hasText: 'blank' })
      expect(await blankTab.getAttribute('data-agent')).toBe('true')
      await view.click('#follow')
      expect(await blankTab.getAttribute('aria-selected')).toBe('true')
      const fixtureIndex = await view.evaluate(async () => {
        const cfg = (window as unknown as { __V: { base: string } }).__V
        const status = await fetch(`${cfg.base}/status`).then(r => r.json()) as { tabs: { title: string }[] }
        return status.tabs.findIndex(tab => tab.title === 'Fixture Shop') + 1
      })
      await run('browser_tabs', { action: 'switch', tab: fixtureIndex })
      await view.waitForFunction((id) => {
        const selected = document.querySelector('.tab[aria-selected=true]')
        return selected?.getAttribute('data-id') === id && selected?.getAttribute('data-agent') === 'true'
      }, fixtureId, { timeout: 10_000 })

      await view.click('#mode')
      await view.waitForFunction(() => document.body.getAttribute('data-mode') === 'replay', undefined, { timeout: 10_000 })
      await view.waitForFunction(() => {
        const frame = document.querySelector('.replayer-wrapper iframe') as HTMLIFrameElement | null
        return frame?.contentDocument?.body?.innerText.includes('Fixture Shop') === true
      }, undefined, { timeout: 10_000 })
      const shot = process.env.VIS_OUT
      if (shot !== undefined) {
        for (const theme of ['light', 'dark'] as const) {
          for (const width of [420, 900]) {
            await view.setViewportSize({ width, height: 800 })
            await view.evaluate((mode) => { document.documentElement.setAttribute('data-theme', mode) }, theme)
            await view.waitForTimeout(300)
            writeFileSync(`${shot}/viewer-${theme}-${String(width)}.png`, await view.screenshot())
          }
        }
      }
      expect(errors.filter(e => !/favicon/i.test(e))).toEqual([])
    } finally {
      await browser.close()
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('waits quietly before a browser exists and keeps the last page after it closes', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('webServer', { register: (route: Route) => { routes.push(route); return () => { routes.splice(routes.indexOf(route), 1) } }, host: '127.0.0.1', port: 0 })
    await ctx.plugin(LocalFileSystem)
    await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false, endedSessionsKept: 1 })
    await ctx.plugin(BrowserPlugin)
    const run = (sessionId: string, name: string, args: Record<string, unknown> = {}) => ctx.tools.execute({
      callId: ToolCallId('c' + String(Math.random())), name, arguments: args, signal: new AbortController().signal,
      agent: { session: { id: sessionId, header: {}, requestHeader: () => undefined }, options: {} },
    } as never)
    const get = async (sessionId: string, action: string): Promise<{ status: number; body: Record<string, unknown> }> => {
      const response = await fetch(`${appBase}/_ta/browser/s/${sessionId}/${action}`)
      return { status: response.status, body: await response.json() as Record<string, unknown> }
    }

    const executablePath = process.env.TRACEAGENT_BROWSER_EXECUTABLE
    const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath }).catch(async () => chromium.launch({ channel: 'chrome' }))
    try {
      // The Browser tab can be open before the agent touches the browser.
      const view = await browser.newPage({ viewport: { width: 480, height: 900 } })
      const errors: string[] = []
      view.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
      await view.goto(`${appBase}/_ta/browser/s/sess-a/viewer`)
      // Privacy block lists drop a request for the replay library's own file name, so the viewer
      // must not ask for it under that name.
      const assetUrls = await view.evaluate(() => [...document.querySelectorAll('script[src], link[href]')]
        .map(node => node.getAttribute('src') ?? node.getAttribute('href') ?? '')
        .filter(address => address.startsWith('/')))
      expect(assetUrls).toEqual(['/_ta/browser/assets/replay-player.css', '/_ta/browser/assets/replay-player.js'])
      for (const asset of assetUrls) expect((await fetch(appBase + asset)).status).toBe(200)
      expect(await get('sess-a', 'events?tab=&since=0&wait=0')).toEqual({
        status: 200, body: { tabId: '', events: [], next: 0, reset: false },
      })
      await view.waitForFunction(() => document.querySelector('#badge-text')?.textContent === 'Live', undefined, { timeout: 10_000 })

      await run('sess-a', 'browser_navigate', { url: siteBase })
      await view.waitForFunction(() => {
        const frame = document.querySelector('.replayer-wrapper iframe') as HTMLIFrameElement | null
        return frame?.contentDocument?.body?.innerText.includes('Fixture Shop') === true
      }, undefined, { timeout: 15_000 })

      const listOpen = async (): Promise<unknown> => (await fetch(`${appBase}/_ta/browser/open`)).json()
      expect(await listOpen()).toEqual({ sessions: ['sess-a'] })
      await run('sess-a', 'browser_close')
      expect(await listOpen()).toEqual({ sessions: [] })
      const closed = await get('sess-a', 'status')
      expect(closed.body).toMatchObject({ open: false, ended: true, activeTabId: 't1' })
      expect((closed.body.tabs as { title: string }[]).map(tab => tab.title)).toEqual(['Fixture Shop'])
      await view.waitForFunction(() => document.querySelector('#badge-text')?.textContent === 'Closed', undefined, { timeout: 10_000 })
      expect(await view.evaluate(() => (document.querySelector('#empty') as HTMLElement).hidden)).toBe(true)

      // A viewer opened only now still gets the page and can replay it.
      const late = await browser.newPage({ viewport: { width: 480, height: 900 } })
      await late.goto(`${appBase}/_ta/browser/s/sess-a/viewer`)
      await late.waitForFunction(() => {
        const frame = document.querySelector('.replayer-wrapper iframe') as HTMLIFrameElement | null
        return frame?.contentDocument?.body?.innerText.includes('Fixture Shop') === true
      }, undefined, { timeout: 15_000 })
      expect(((await get('sess-a', 'history')).body.events as unknown[]).length).toBeGreaterThan(0)

      // Only the newest closed session is kept here, and reopening forgets the old recording.
      await run('sess-b', 'browser_navigate', { url: siteBase })
      await run('sess-b', 'browser_close')
      expect((await get('sess-a', 'status')).body).toMatchObject({ open: false, tabs: [] })
      expect((await get('sess-b', 'status')).body).toMatchObject({ ended: true })
      await run('sess-b', 'browser_navigate', { url: siteBase })
      expect((await get('sess-b', 'status')).body).toMatchObject({ open: true })
      expect((await get('sess-b', 'status')).body.ended).toBeUndefined()
      expect(errors.filter(error => !/favicon/i.test(error))).toEqual([])
    } finally {
      await browser.close()
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('recognizes a request from this app and refuses one from another site', () => {
    const request = (headers: Record<string, string>) => ({ headers } as unknown as IncomingMessage)
    expect(sameOrigin(request({ 'sec-fetch-site': 'same-origin' }))).toBe(true)
    expect(sameOrigin(request({ 'sec-fetch-site': 'cross-site', origin: 'http://127.0.0.1:1', host: '127.0.0.1:1' }))).toBe(false)
    expect(sameOrigin(request({ origin: 'http://127.0.0.1:3080', host: '127.0.0.1:3080' }))).toBe(true)
    expect(sameOrigin(request({ origin: 'https://evil.test', host: '127.0.0.1:3080' }))).toBe(false)
    expect(sameOrigin(request({ origin: 'not a url', host: '127.0.0.1:3080' }))).toBe(false)
    expect(sameOrigin(request({ host: '127.0.0.1:3080' }))).toBe(false)
  })

  it('opens an address in the session browser when the user asks, and says why when it cannot', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('webServer', { register: (route: Route) => { routes.push(route); return () => { routes.splice(routes.indexOf(route), 1) } }, host: '127.0.0.1', port: 0 })
    await ctx.plugin(LocalFileSystem)
    await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false })
    await ctx.plugin(BrowserPlugin)
    const open = async (body: string, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }): Promise<{ status: number; body: Record<string, unknown> }> => {
      const response = await fetch(`${appBase}/_ta/browser/s/sess-u/open`, { method: 'POST', headers, body })
      return { status: response.status, body: await response.json() as Record<string, unknown> }
    }
    const status = async (): Promise<Record<string, unknown>> => await (await fetch(`${appBase}/_ta/browser/s/sess-u/status`)).json() as Record<string, unknown>
    try {
      // Another site must not steer the agent's browser through the user's session.
      expect(await open(JSON.stringify({ url: siteBase }), {})).toEqual({ status: 403, body: { error: 'cross-site request' } })
      expect((await open('not json')).status).toBe(400)
      expect((await open('[1]')).status).toBe(400)
      expect((await open(JSON.stringify({ url: 'x'.repeat(9000) }))).status).toBe(400)
      expect((await open(JSON.stringify({ url: 'ftp://example.com/' }))).status).toBe(400)
      expect((await open(JSON.stringify({ url: 'http://169.254.169.254/latest' }))).status).toBe(400)
      expect((await status()).open).toBe(false)

      // The first request starts the browser; the page shows in the timeline like any other step.
      expect(await open(JSON.stringify({ url: `${siteBase}/` }))).toEqual({ status: 200, body: { ok: true } })
      const opened = await status()
      expect((opened.tabs as { url: string }[])[0]?.url).toBe(`${siteBase}/`)
      expect((opened.actions as { tool: string; state: string; label: string }[]).map(action => [action.tool, action.state, action.label]))
        .toEqual([['user_open', 'done', `${siteBase}/`]])

      // The agent is mid-action: the page under it stays where it is.
      const session = ctx.browser.manager.peek('sess-u')
      if (session?.active === undefined) throw new Error('the session should have an active tab')
      const running = session.beginAction('browser_click', 'busy', session.active)
      expect(await open(JSON.stringify({ url: `${siteBase}/other` }))).toEqual({ status: 409, body: { error: 'the agent is using the browser' } })
      session.finishAction(running, 'done', 1, session.active)

      // A page that cannot load is reported, and recorded as a failed step.
      const failed = await open(JSON.stringify({ url: 'http://127.0.0.1:1/' }))
      expect(failed.status).toBe(502)
      expect(typeof failed.body.error).toBe('string')
      expect(((await status()).actions as { state: string }[]).at(-1)?.state).toBe('error')

      expect((await fetch(`${appBase}/_ta/browser/s/sess-u/status`, { method: 'POST' })).status).toBe(405)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('lets the user click, type and scroll in the session browser, and holds the agent back meanwhile', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('webServer', { register: (route: Route) => { routes.push(route); return () => { routes.splice(routes.indexOf(route), 1) } }, host: '127.0.0.1', port: 0 })
    await ctx.plugin(LocalFileSystem)
    await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false })
    await ctx.plugin(BrowserPlugin)
    const send = async (what: 'input' | 'control' | 'open', body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }): Promise<number> => {
      const response = await fetch(`${appBase}/_ta/browser/s/sess-d/${what}`, { method: 'POST', headers, body: JSON.stringify(body) })
      return response.status
    }
    try {
      // Nothing to drive before a browser exists, and another site may not drive it at all.
      expect(await send('input', { kind: 'click', x: 1, y: 1 })).toBe(404)
      expect(await send('control', { on: true })).toBe(404)
      expect(await send('input', { kind: 'click', x: 1, y: 1 }, {})).toBe(403)
      expect(await send('control', { on: true }, {})).toBe(403)
      // The Settings page asks which browser the agent drives; nothing has started yet.
      expect(await (await fetch(`${appBase}/_ta/browser/engine`)).json()).toBeNull()
      expect(await send('open', { url: `${siteBase}/` })).toBe(200)
      const engine = await (await fetch(`${appBase}/_ta/browser/engine`)).json() as { via: string; version: string }
      expect(['custom', 'playwright', 'chrome', 'msedge']).toContain(engine.via)
      expect(engine.version).toMatch(/^\d+\./)
      const session = ctx.browser.manager.peek('sess-d')
      if (session?.active === undefined) throw new Error('the session should have an active tab')
      const page = session.active.page
      // The fixture inserts its late price above the form 300 ms after load, which moves
      // #add down; measure only after that, or the click lands where the button used to be.
      await page.getByText('Late price: 99 USD').waitFor()
      const centre = async (selector: string): Promise<{ x: number; y: number }> => {
        const box = await page.locator(selector).boundingBox()
        if (box === null) throw new Error(`${selector} has no box`)
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }

      // Only inputs the viewer sends are accepted.
      for (const bad of [{ kind: 'click', x: 'a', y: 1 }, { kind: 'click', x: 1e9, y: 1 }, { kind: 'type', text: '' }, { kind: 'press', key: 'rm -rf' }, { kind: 'nope' }]) {
        expect(await send('input', bad)).toBe(400)
      }
      expect(await send('control', { on: 'yes' })).toBe(400)

      expect(await send('input', { kind: 'click', ...await centre('#add') })).toBe(200)
      expect(await page.locator('#msg').textContent()).toBe('Added to cart')
      expect(await send('input', { kind: 'click', ...await centre('#q') })).toBe(200)
      expect(await send('input', { kind: 'type', text: 'lamp' })).toBe(200)
      expect(await send('input', { kind: 'press', key: 'Backspace' })).toBe(200)
      expect(await page.locator('#q').inputValue()).toBe('lam')
      expect(await send('input', { kind: 'scroll', x: 100, y: 100, dx: 0, dy: 400 })).toBe(200)
      await expect.poll(async () => await page.evaluate('window.scrollY'), { timeout: 5000 }).toBeGreaterThan(0)

      // What the user did shows in the timeline without the text they typed.
      const labels = session.status().actions.filter(action => action.tool === 'user_input').map(action => action.label)
      expect(labels).toHaveLength(4)
      expect(labels.map(label => label.replace(/\d+, \d+$/, 'x, y'))).toEqual([
        'You clicked at x, y', 'You clicked at x, y', 'You typed 4 characters', 'You pressed Backspace',
      ])

      // While the user holds the browser the agent's tools wait; handing it back releases them.
      expect(session.userControl).toBe(true)
      expect(await send('control', { on: false })).toBe(200)
      expect(session.userControl).toBe(false)
      expect(await send('control', { on: true })).toBe(200)
      expect(session.userControl).toBe(true)

      // The agent is mid-action: the user's click waits for it.
      const running = session.beginAction('browser_click', 'busy', session.active)
      expect(await send('input', { kind: 'click', x: 5, y: 5 })).toBe(409)
      session.finishAction(running, 'done', 1, session.active)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('takes control on the first click in the viewer, with no button to find, and hands it back', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.provide('webServer', { register: (route: Route) => { routes.push(route); return () => { routes.splice(routes.indexOf(route), 1) } }, host: '127.0.0.1', port: 0 })
    await ctx.plugin(LocalFileSystem)
    await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false })
    await ctx.plugin(BrowserPlugin)
    const executablePath = process.env.TRACEAGENT_BROWSER_EXECUTABLE
    const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath }).catch(async () => chromium.launch({ channel: 'chrome' }))
    try {
      await fetch(`${appBase}/_ta/browser/s/sess-e/open`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ url: `${siteBase}/` }) })
      const session = ctx.browser.manager.peek('sess-e')
      if (session?.active === undefined) throw new Error('the session should have an active tab')
      const page = session.active.page
      const view = await browser.newPage({ viewport: { width: 520, height: 900 }, locale: 'es-ES' })
      await view.goto(`${appBase}/_ta/browser/s/sess-e/viewer?theme=dark`)
      await view.waitForFunction(() => document.querySelector<HTMLIFrameElement>('.replayer-wrapper iframe')?.contentDocument?.body?.innerText.includes('Fixture Shop') === true, undefined, { timeout: 15_000 })
      // Nothing to take: no hidden mode, the page itself is the control.
      expect(await view.locator('#banner').isVisible()).toBe(false)
      expect(await view.locator('#touch').isVisible()).toBe(true)
      // The touch layer sits exactly over the agent's page, which is centred in the pane at its true proportions.
      const box = await view.locator('#touch').boundingBox()
      // Measure #add after the fixture's late price has moved it (see the test above).
      await page.getByText('Late price: 99 USD').waitFor()
      // The viewer mirrors the page a moment later: click only once it shows the moved layout too.
      await view.waitForFunction(() => document.querySelector<HTMLIFrameElement>('.replayer-wrapper iframe')?.contentDocument?.body?.innerText.includes('Late price: 99 USD') === true, undefined, { timeout: 15_000 })
      const target = await page.locator('#add').boundingBox()
      if (box === null || target === null) throw new Error('no boxes to click')
      const scale = box.width / 1280
      await view.mouse.click(box.x + (target.x + target.width / 2) * scale, box.y + (target.y + target.height / 2) * scale)
      await expect.poll(async () => await page.locator('#msg').textContent(), { timeout: 5000 }).toBe('Added to cart')
      expect(session.userControl).toBe(true)
      expect(await view.locator('#banner').isVisible()).toBe(true)
      expect(await view.locator('#banner').textContent()).toContain('Estás controlando el navegador')
      expect(await view.locator('#release').textContent()).toBe('Devolver al agente')
      // The agent waits while the user holds the browser.
      const refused = await ctx.tools.execute({ callId: ToolCallId('c-held'), name: 'browser_observe', arguments: {}, signal: new AbortController().signal, agent: { session: { id: 'sess-e', header: {}, requestHeader: () => undefined }, options: {} } } as never).catch((error: unknown) => error)
      expect(refused instanceof Error ? refused.message : JSON.stringify(refused)).toContain('taken control')
      await view.locator('#release').click()
      await expect.poll(() => session.userControl, { timeout: 5000 }).toBe(false)
      expect(await view.locator('#banner').isVisible()).toBe(false)
    } finally {
      await browser.close()
      await ctx.fiber.dispose()
    }
  }, 90_000)
})
