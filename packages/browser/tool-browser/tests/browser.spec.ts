import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as BrowserPlugin from '../src/index.ts'
import * as BrowserService from '../src/service.ts'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { cellName, checkUrl, makeGrid, pointIn, regionOf } from '../src/index.ts'
import { cdpAllowed, cdpRefusal } from '../src/policy.ts'
import { startMockLlmServer } from '../../../test-support/llm-mock-server/src/index.ts'

const PAGE = `<!doctype html><html><head><title>Fixture Shop</title>
<style>
  body{font:16px sans-serif;margin:0} .pointer{cursor:pointer;padding:6px;border:1px solid #999;display:inline-block}
  #cover{position:absolute;left:0;top:0;right:0;bottom:0;background:#fff;z-index:5}
  #scroller{height:120px;width:300px;overflow:auto;border:1px solid #333} #scroller div{height:400px}
  .tall{height:2600px;background:linear-gradient(#fff,#ccc)}
  dialog{border:2px solid #333}
</style></head><body>
<header><nav><a href="/other">Other page</a> <a href="/other" target="_blank">Open in new tab</a> <a href="#pricing">Pricing</a></nav></header>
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
  <button id="prompt-open" onclick="document.getElementById('prompt-result').textContent=prompt('What should I name it?','') || 'No answer'">Open prompt</button>
  <span id="prompt-result"></span>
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

let server: Server
let base = ''
let dataDir = ''
/** Whether /journey/dynamic may show its finished report. */
let dynamicReady = false

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'ta-browser-'))
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url?.startsWith('/journey/dynamic-state')) {
      res.end(dynamicReady ? 'ready' : 'loading')
    } else if (req.url?.startsWith('/journey/dynamic')) {
      // The report finishes only once the test says so, so the loading state
      // is still on screen when a slow runner takes its first snapshot.
      res.end('<title>Dynamic report</title><main><p>Loading report</p><script>const poll=setInterval(async()=>{'
        + 'if((await (await fetch("/journey/dynamic-state")).text())!=="ready")return;clearInterval(poll);'
        + 'document.querySelector("main").innerHTML="<h1>Report ready</h1><p>Fresh results</p>"},100)</script></main>')
    } else if (req.url?.startsWith('/journey/slow')) {
      setTimeout(() => res.end('<title>Slow report</title><h1>Report ready</h1><p>Delayed local result.</p>'), 700)
    } else if (req.url?.startsWith('/journey/login') && req.method === 'POST') {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk) => { body += String(chunk) })
      req.on('end', () => {
        expect(body).toContain('username=browser-user')
        expect(body).toContain('password=private-passphrase')
        res.end(`<title>Search report</title><main><h1>Search report</h1>
          <form action="/journey/search"><label for="query">Search products</label>
          <input id="query" name="query" type="search"><button>Search</button></form>
          <table><caption>Inventory</caption><tr><th>Product</th><th>Stock</th></tr>
          <tr><td>Desk lamp</td><td>12</td></tr><tr><td>Floor lamp</td><td>4</td></tr></table>
          <a href="/journey/slow">Open slow report</a></main>`)
      })
    } else if (req.url?.startsWith('/journey/search')) {
      res.end(`<title>Search results</title><h1>Search results</h1><p>Found desk lamp and floor lamp.</p>
        <table><caption>Matching products</caption><tr><th>Product</th><th>Stock</th></tr>
        <tr><td>Desk lamp</td><td>12</td></tr><tr><td>Floor lamp</td><td>4</td></tr></table>
        <a href="/journey/slow">Open slow report</a>`)
    } else if (req.url?.startsWith('/journey')) {
      res.end(`<title>Sign in</title><h1>Sign in to local inventory</h1>
        <form action="/journey/login" method="post"><label for="username">Username</label>
        <input id="username" name="username"><label for="password">Password</label>
        <input id="password" name="password" type="password"><button>Sign in</button></form>`)
    } else if (req.url?.startsWith('/upload')) res.end('<title>Upload</title><h1>Upload</h1><label for="f">Resume</label><input id="f" type="file"><div id="picked" aria-live="polite"></div><script>document.getElementById("f").addEventListener("change",e=>{document.getElementById("picked").textContent="picked:"+e.target.files[0].name+":"+e.target.files[0].size})</script>')
    else if (req.url?.startsWith('/drag')) res.end('<title>Drag</title><style>#src{width:60px;height:40px;background:#9cf;display:inline-block}#zone{width:160px;height:80px;border:2px dashed #333;display:inline-block;margin-left:120px}</style><h1>Drag</h1><div id="src" draggable="true" role="button" tabindex="0">drag me</div><div id="zone" role="button" tabindex="0">drop here</div><div id="out" aria-live="polite"></div><script>const z=document.getElementById("zone");document.getElementById("src").addEventListener("dragstart",e=>e.dataTransfer.setData("text","x"));z.addEventListener("dragover",e=>e.preventDefault());z.addEventListener("drop",e=>{e.preventDefault();document.getElementById("out").textContent="dropped"})</script>')
    else if (req.url?.startsWith('/diag/api')) {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, note: 'seen' }))
    } else if (req.url?.startsWith('/diag')) {
      res.end(`<title>Diagnostics</title><h1>Diagnostics</h1>
        <script>
          console.error('diag boom');
          fetch('/diag/api?token=secret');
          fetch('http://127.0.0.1:1/nope').catch(() => {});
          setTimeout(() => { throw new Error('diag threw'); }, 0);
        </script>`)
    } else if (req.url?.startsWith('/login-cookie')) { res.setHeader('set-cookie', 'ta_sid=abc123; Max-Age=3600; Path=/'); res.end('<title>Cookie set</title><h1>Cookie set</h1>') }
    else if (req.url?.startsWith('/whoami')) res.end(`<title>Whoami</title><h1>cookie:${req.headers.cookie ?? 'none'}</h1>`)
    else if (req.url?.startsWith('/other')) res.end('<title>Other</title><h1>Other page</h1><a href="/">Home</a>')
    else if (req.url?.startsWith('/submitted')) res.end(`<title>Submitted</title><h1>Submitted</h1><p>${req.url}</p>`)
    else res.end(PAGE)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => { resolve() }))
  const address = server.address()
  base = `http://127.0.0.1:${String((address as { port: number }).port)}`
}, 30_000)

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => { resolve() }))
  await rm(dataDir, { recursive: true, force: true })
})

const saved: Array<{ name: string; bytes: number }> = []

/** Reasons the approval channel was asked, in order; reset by each `setup`. */
let asked: string[] = []

interface SetupOptions {
  readonly workspace?: string
  readonly decision?: 'allowed-once' | 'rejected'
  readonly allowEval?: boolean
  readonly allowCdp?: boolean
  readonly sandboxMode?: string
  readonly profileDir?: string
  readonly maxUploadBytes?: number
}

async function setup(options: SetupOptions = {}): Promise<Context> {
  asked = []
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  ctx.provide('llm', { resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) })
  ctx.provide('attachments', {
    saveImage: async (input: { data: Uint8Array; mediaType: string; name: string }) => {
      saved.push({ name: input.name, bytes: input.data.byteLength })
      return { attachmentId: `att-${String(saved.length)}`, mediaType: input.mediaType, bytes: input.data.byteLength, width: 1280, height: 800, name: input.name }
    },
  })
  ctx.provide('approval', {
    request: async (request: { reason?: string }) => {
      asked.push(request.reason ?? '')
      return options.decision ?? 'allowed-once'
    },
  })
  if (options.sandboxMode !== undefined) ctx.provide('sandboxPolicy', { resolve: () => ({ mode: options.sandboxMode }) })
  await ctx.plugin(LocalFileSystem)
  const persistentProfile = options.profileDir === undefined ? {} : { persistentProfile: true }
  await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false, ...persistentProfile })
  await ctx.plugin(BrowserPlugin, {
    allowEval: options.allowEval === true,
    allowCdp: options.allowCdp === true,
    maxUploadBytes: options.maxUploadBytes ?? 1024 * 1024,
  })
  return ctx
}

const agentFor = (id: string) => ({ session: { id, header: { get cwd() { return dataDir } }, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) }, options: {} })
const agent = agentFor('sess-1')
let n = 0
const run = async (ctx: Context, name: string, args: Record<string, unknown> = {}, who: unknown = agent) => {
  const result = await ctx.tools.execute({ callId: ToolCallId(`c${String(++n)}`), name, arguments: args, signal: new AbortController().signal, agent: who } as never)
  const text = result.content.map(block => (block.type === 'text' ? block.text : '[image]')).join('\n')
  return { isError: result.isError, text, content: result.content }
}
const idOf = (text: string, pattern: RegExp): number => {
  const match = pattern.exec(text)
  if (match === null) throw new Error(`no match for ${String(pattern)} in:\n${text}`)
  return Number(match[1])
}

interface MockToolChunk {
  readonly choices?: readonly {
    readonly delta?: {
      readonly tool_calls?: readonly { readonly function?: { readonly name?: string; readonly arguments?: string } }[]
    }
  }[]
}

async function mockedToolCall(
  ctx: Context,
  name: string,
  args: Record<string, unknown>,
): Promise<Awaited<ReturnType<typeof run>>> {
  const mock = await startMockLlmServer({
    apiKey: 'mock-only-key',
    sequence: ['tool_call_success'],
    toolName: name,
    toolArguments: JSON.stringify(args),
  })
  try {
    const response = await fetch(`${mock.baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: 'Bearer mock-only-key', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'test', messages: [{ role: 'user', content: 'Use one browser tool.' }], stream: true }),
    })
    if (!response.ok) throw new Error(`Mock model returned HTTP ${String(response.status)}`)
    let toolName = ''
    let argumentText = ''
    for (const line of (await response.text()).split('\n')) {
      if (!line.startsWith('data: {')) continue
      const chunk = JSON.parse(line.slice(6)) as MockToolChunk
      for (const call of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
        toolName += call.function?.name ?? ''
        argumentText += call.function?.arguments ?? ''
      }
    }
    expect(mock.requests).toHaveLength(1)
    expect(mock.requests[0]?.headers.authorization).toBe('Bearer mock-only-key')
    expect(toolName).toBe(name)
    return await run(ctx, toolName, JSON.parse(argumentText) as Record<string, unknown>)
  } finally {
    await mock.close()
  }
}

async function removeProfile(home: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rm(home, { recursive: true, force: true })
      return
    } catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined
      if (process.platform !== 'win32' || (code !== 'EBUSY' && code !== 'EPERM') || attempt >= 39) throw error
      await new Promise<void>(resolve => setTimeout(resolve, 50))
    }
  }
}

describe('grid and policy (pure)', () => {
  it('addresses cells and regions', () => {
    const grid = makeGrid(1280, 800)
    expect(grid.cols).toBe(8)
    expect(grid.rows).toBe(5)
    expect(cellName(2, 3)).toBe('C4')
    expect(regionOf('C4', grid)).toEqual({ x: 320, y: 480, w: 160, h: 160 })
    expect(regionOf('B2:D3', grid)).toEqual({ x: 160, y: 160, w: 480, h: 320 })
    expect(pointIn('A1', grid)).toEqual({ x: 80, y: 80 })
    expect(pointIn('A1', grid, 0, 0)).toEqual({ x: 0, y: 0 })
    expect(() => regionOf('Z9', grid)).toThrow(/outside the board/)
    expect(() => pointIn('A1:B2', grid)).toThrow(/single cell/)
  })

  it('blocks metadata endpoints, file urls and honours the allow list', () => {
    expect(checkUrl('http://169.254.169.254/latest', {})).toMatch(/blocked/)
    expect(checkUrl('file:///etc/passwd', {})).toMatch(/file:/)
    expect(checkUrl('http://localhost:3000', {})).toBeUndefined()
    expect(checkUrl('https://a.example.com', { allowedHosts: ['example.com'] })).toBeUndefined()
    expect(checkUrl('https://evil.test', { allowedHosts: ['example.com'] })).toMatch(/not in the allowed/)
    expect(checkUrl('chrome://settings', {})).toMatch(/not reachable/)
  })

  it('admits only the read-only protocol methods', () => {
    expect(cdpAllowed('Performance.getMetrics')).toBe(true)
    expect(cdpAllowed('DOM.getOuterHTML')).toBe(true)
    expect(cdpAllowed('Page.getLayoutMetrics')).toBe(true)
    expect(cdpAllowed('Page.navigate')).toBe(false)
    expect(cdpAllowed('Runtime.evaluate')).toBe(false)
    expect(cdpAllowed('Network.setCookie')).toBe(false)
    expect(cdpRefusal('Page.navigate')).toContain('does not allow Page.navigate')
  })
})

describe('agent browser (real Chromium)', () => {
  it('distills the page: indexes real controls, skips hidden and covered ones, pierces shadow DOM and frames', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      expect(nav.isError).toBe(false)
      const text = nav.text
      expect(text).toContain('Title: Fixture Shop')
      expect(text).toContain('<page_content untrusted="true">')
      expect(text).toMatch(/# Fixture Shop/)
      expect(text).toMatch(/\[\d+\] link "Other page" → \/other/)
      expect(text).toMatch(/\[\d+\] textbox "Search products"/)
      expect(text).toMatch(/\[\d+\] textbox "Password"/)
      expect(text).toMatch(/\[\d+\] combobox "Country" = "Spain" \{Spain\|Chile\|Peru\}/)
      expect(text).toMatch(/\[\d+\] checkbox "Accept terms" \[unchecked\]/)
      expect(text).toMatch(/\[\d+\] button "Go search"/)
      expect(text).toMatch(/\[\d+\] clickable "Clickable div"/)
      expect(text).toMatch(/\[\d+\] button "Shadow button"/)
      expect(text).toMatch(/frame inner frame/)
      expect(text).toMatch(/\[\d+\] button "Inside frame"/)
      expect(text).not.toContain('Hidden button')
      expect(text).not.toContain('Covered button')
      expect(text).toMatch(/scrollable/)
      expect(text).toMatch(/↓ \d+ more interactive elements below; headings: "Pricing"/)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 60_000)

  it('reads console messages, request details and load metrics from the same page', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: `${base}/diag` })
      await new Promise(resolve => setTimeout(resolve, 400))

      const notice = await run(ctx, 'browser_observe', {})
      expect(notice.text).toContain('console error(s) or warning(s) logged; browser_console lists them')

      const consoleMessages = await run(ctx, 'browser_console', {})
      expect(consoleMessages.isError).toBe(false)
      expect(consoleMessages.text).toContain('[error] diag boom')
      expect(consoleMessages.text).toMatch(/\[error\] Uncaught Error: diag threw \S*\/diag:\d+:\d+/)
      expect(consoleMessages.text.match(/Uncaught Error: diag threw/g)).toHaveLength(1)
      expect((await run(ctx, 'browser_observe', {})).text).not.toContain('console error(s) or warning(s) logged')

      const network = await run(ctx, 'browser_network', { filter: '/diag/api' })
      expect(network.text).toMatch(/\d+\. 200 GET (fetch|xhr) \d+ms \S+ .*\/diag\/api\?token=%3Credacted%3E/)
      const apiNumber = idOf(network.text, /^(\d+)\. 200 GET/m)

      const body = await run(ctx, 'browser_network', { body: apiNumber })
      expect(body.text).toContain('"ok":true')

      const headers = await run(ctx, 'browser_network', { headers: apiNumber })
      expect(headers.text).toContain('Response headers:')

      const failed = await run(ctx, 'browser_network', { failedOnly: true })
      expect(failed.text).toContain('FAILED')

      const perf = await run(ctx, 'browser_perf', {})
      expect(perf.isError).toBe(false)
      expect(perf.text).toContain('Load: TTFB')
      expect(perf.text).toContain('Stability: CLS')

      const cleared = await run(ctx, 'browser_console', { clear: true })
      expect(cleared.text).toContain('diag boom')
      expect((await run(ctx, 'browser_console', {})).text).toContain('console is empty')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 60_000)

  it('acts by number, reports deltas, keeps ids stable, and handles typing, select, checkbox, navigation', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const add = idOf(nav.text, /\[(\d+)\] button "Add to cart"/)

      const click = await run(ctx, 'browser_click', { id: add })
      expect(click.isError).toBe(false)
      expect(click.text).toMatch(/1 new elements off screen/)
      expect(click.text).toContain('New text:')
      expect(click.text).toContain('Added to cart')
      expect(click.text).not.toContain('# Fixture Shop')

      const again = await run(ctx, 'browser_observe')
      expect(idOf(again.text, /\[(\d+)\] button "Add to cart"/)).toBe(add)
      expect(again.text).toContain('Late price: 99 USD')

      const q = idOf(again.text, /\[(\d+)\] textbox "Search products"/)
      const typed = await run(ctx, 'browser_type', { id: q, text: 'desk lamp' })
      expect(typed.isError).toBe(false)
      const seen = await run(ctx, 'browser_observe')
      expect(seen.text).toMatch(/textbox "Search products" = "desk lamp"/)

      const country = idOf(seen.text, /\[(\d+)\] combobox "Country"/)
      await run(ctx, 'browser_select', { id: country, value: 'Chile' })
      const terms = idOf(seen.text, /\[(\d+)\] checkbox "Accept terms"/)
      await run(ctx, 'browser_click', { id: terms })
      const after = await run(ctx, 'browser_observe')
      expect(after.text).toMatch(/combobox "Country" = "Chile"/)
      expect(after.text).toMatch(/checkbox "Accept terms" \[checked\]/)

      const go = idOf(after.text, /\[(\d+)\] button "Go search"/)
      const submitted = await run(ctx, 'browser_click', { id: go })
      expect(submitted.text).toContain('Submitted')
      expect(submitted.text).toContain('q=desk+lamp')
      expect(submitted.text).toContain('c=Chile')
      expect(submitted.text).toContain('terms=on')

      const back = await run(ctx, 'browser_navigate', { action: 'back' })
      expect(back.text).toContain('Title: Fixture Shop')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('fills several fields in one call, reports the ones it could not set, and shows the new states', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const q = idOf(nav.text, /\[(\d+)\] textbox "Search products"/)
      const country = idOf(nav.text, /\[(\d+)\] combobox "Country"/)
      const terms = idOf(nav.text, /\[(\d+)\] checkbox "Accept terms"/)
      const go = idOf(nav.text, /\[(\d+)\] button "Go search"/)

      const filled = await run(ctx, 'browser_fill_form', { fields: [
        { id: q, value: 'desk lamp' },
        { id: country, value: 'Chile' },
        { id: terms, value: 'true' },
        { id: go, value: 'x' },
      ] })
      expect(filled.isError).toBe(false)
      expect(filled.text).toContain('Filled 3 of 4 field(s).')
      expect(filled.text).toContain('is a button, not a field')
      expect(filled.text).toMatch(/Changed \(\d+\):/)
      expect(filled.text).not.toContain('Submitted')

      const after = await run(ctx, 'browser_observe')
      expect(after.text).toMatch(/textbox "Search products" = "desk lamp"/)
      expect(after.text).toMatch(/combobox "Country" = "Chile"/)
      expect(after.text).toMatch(/checkbox "Accept terms" \[checked\]/)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('finds controls, waits for late page results, and tracks an in-progress result', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const found = await run(ctx, 'browser_observe', { query: 'Search products' })
      expect(found.text).toContain('Find: Search products')
      expect(found.text).toMatch(/\[\d+\] textbox "Search products"/)
      expect(found.text).not.toContain('Add to cart')
      const search = idOf(nav.text, /\[(\d+)\] textbox "Search products"/)
      expect((await run(ctx, 'browser_wait', { id: search })).isError).toBe(false)
      expect((await run(ctx, 'browser_wait', { url: '/' })).isError).toBe(false)
      const page = ctx.browser.manager.peek('sess-1')?.active?.page
      await page?.locator('#q').evaluate((element) => { (element as HTMLInputElement).style.display = 'none' })
      expect((await run(ctx, 'browser_wait', { id: search, state: 'hidden', timeout_ms: 2000 })).isError).toBe(false)

      dynamicReady = false
      const dynamic = await run(ctx, 'browser_navigate', { url: `${base}/journey/dynamic` })
      expect(dynamic.text).toContain('Loading report')
      dynamicReady = true
      const waited = await run(ctx, 'browser_wait', { text: 'Report ready', timeout_ms: 5000 })
      expect(waited.isError).toBe(false)
      expect(waited.text).toContain('Report ready')
      expect(ctx.browser.live.status('sess-1').actions.at(-1)?.state).toBe('done')
      expect(ctx.browser.live.status('sess-1').tabs[0]?.title).toBe('Dynamic report')
      expect(nav.isError).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('keeps the agent out while the user holds the browser, and lets it back in once they hand it over', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: base })
      const session = ctx.browser.manager.peek('sess-1')
      session?.setUserControl(true)
      const refused = await run(ctx, 'browser_observe')
      expect(refused.isError).toBe(true)
      expect(refused.text).toContain('The user has taken control of the browser')
      session?.setUserControl(false)
      expect((await run(ctx, 'browser_observe')).isError).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 60_000)

  it('tells the agent what the user did once it gets the browser back', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: base })
      const session = ctx.browser.manager.peek('sess-1')
      expect(session).toBeDefined()
      expect(await session?.userInput({ kind: 'click', x: 10, y: 10 })).toBe('done')
      expect(await session?.userInput({ kind: 'type', text: 'hola' })).toBe('done')
      session?.setUserControl(false)

      const after = await run(ctx, 'browser_observe')
      expect(after.text).toContain('The user used the browser while you were away:')
      expect(after.text).toContain('- clicked at 10, 10')
      expect(after.text).toContain('- typed 4 characters')
      expect(after.text).toContain('Read it again before acting on what you saw earlier.')

      const later = await run(ctx, 'browser_observe')
      expect(later.text).not.toContain('while you were away')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 60_000)

  it('runs only allowlisted protocol methods when cdp is enabled', async () => {
    const ctx = await setup({ allowCdp: true })
    try {
      await run(ctx, 'browser_navigate', { url: base })
      await run(ctx, 'browser_cdp', { method: 'Performance.enable' })
      const metrics = await run(ctx, 'browser_cdp', { method: 'Performance.getMetrics' })
      expect(metrics.isError).toBe(false)
      expect(metrics.text).toContain('DomContentLoaded')

      const denied = await run(ctx, 'browser_cdp', { method: 'Page.navigate', params: { url: 'https://example.com' } })
      expect(denied.isError).toBe(true)
      expect(denied.text).toContain('does not allow Page.navigate')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 60_000)

  it('refreshes a stale element only when one matching target remains', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const id = idOf(nav.text, /\[(\d+)\] button "Add to cart"/)
      const page = ctx.browser.manager.peek('sess-1')?.active?.page
      expect(page).toBeDefined()
      await page?.evaluate(() => {
        const button = document.querySelector('#add')
        if (button) button.replaceWith(button.cloneNode(true))
      })

      const click = await run(ctx, 'browser_click', { id })
      expect(click.isError).toBe(false)
      expect(click.text).toContain('was refreshed as')
      expect(click.text).toContain('Added to cart')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('does not guess between two elements when refreshing a stale target', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const id = idOf(nav.text, /\[(\d+)\] button "Add to cart"/)
      const page = ctx.browser.manager.peek('sess-1')?.active?.page
      await page?.evaluate(() => {
        const original = document.querySelector('#add')
        if (original) {
          const duplicate = original.cloneNode(true) as HTMLElement
          duplicate.id = 'add-copy'
          original.after(duplicate)
          original.replaceWith(original.cloneNode(true))
        }
      })
      const click = await run(ctx, 'browser_click', { id })
      expect(click.isError).toBe(true)
      expect(click.text).toContain('changed or disappeared')
      expect(await page?.locator('#msg').textContent()).toBe('')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('detects modal dialogs, scrolls, and reads Markdown', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const open = idOf(nav.text, /\[(\d+)\] button "Open dialog"/)
      const opened = await run(ctx, 'browser_click', { id: open })
      expect(opened.text).toContain('A dialog is open')
      expect(opened.text).toMatch(/button "Close dialog"/)
      const close = idOf(opened.text, /\[(\d+)\] button "Close dialog"/)
      const closed = await run(ctx, 'browser_click', { id: close })
      expect(closed.text).not.toMatch(/Close dialog\b.*\n.*focused/)

      const scrolled = await run(ctx, 'browser_scroll', { direction: 'bottom' })
      expect(scrolled.text).toMatch(/scroll 100%/)
      expect(scrolled.text).toMatch(/link "Bottom link" → \/bottom/)
      expect(scrolled.text).toMatch(/## Pricing|## main|Pricing/)

      const read = await run(ctx, 'browser_extract', {})
      expect(read.text).toContain('# Fixture Shop')
      expect(read.text).toContain('Welcome to the fixture.')
      expect(read.text).not.toContain('[Other page]')
      const whole = await run(ctx, 'browser_extract', { full: true })
      expect(whole.text).toContain('[Other page](/other)')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('lets the model inspect and resolve JavaScript dialogs', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      const id = idOf(nav.text, /\[(\d+)\] button "Open browser dialog"/)
      const opened = await run(ctx, 'browser_click', { id })
      expect(opened.isError).toBe(false)
      expect(opened.text).toContain('A alert dialog is waiting for a decision')
      expect(opened.text).toContain('Continue with this step?')
      expect(ctx.browser.live.status('sess-1').actions.at(-1)?.state).toBe('waiting')

      const dismissed = await run(ctx, 'browser_dialog', { action: 'dismiss' })
      expect(dismissed.isError).toBe(false)
      expect(dismissed.text).toContain('Resolved the alert dialog')
      const actions = ctx.browser.live.status('sess-1').actions
      expect(actions.at(-2)?.state).toBe('done')
      expect(actions.at(-1)?.state).toBe('done')

      const promptView = await run(ctx, 'browser_observe')
      const promptId = idOf(promptView.text, /\[(\d+)\] button "Open prompt"/)
      const prompted = await run(ctx, 'browser_click', { id: promptId })
      expect(prompted.text).toContain('What should I name it?')
      const answered = await run(ctx, 'browser_dialog', { action: 'accept', prompt: 'Quarterly report' })
      expect(answered.text).toContain('Quarterly report')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('takes marked and gridded screenshots, zooms a region, and clicks by grid cell', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: base })
      saved.length = 0
      const shot = await run(ctx, 'browser_screenshot', { grid: true })
      expect(shot.isError).toBe(false)
      expect(shot.text).toContain('marked elements')
      expect(shot.text).toContain('Grid: columns A-H, rows 1-5')
      expect(shot.content.some(block => block.type === 'image')).toBe(true)
      expect(saved).toHaveLength(1)
      expect(saved[0]?.bytes).toBeGreaterThan(3000)

      const zoom = await run(ctx, 'browser_screenshot', { region: 'A1:C2', marks: false })
      expect(zoom.isError).toBe(false)
      expect(zoom.text).toContain('region A1:C2')

      const hit = await run(ctx, 'browser_click', { cell: 'A1', dx: 0.1, dy: 0.1 })
      expect(hit.isError).toBe(false)
      const bad = await run(ctx, 'browser_click', { cell: 'Q9' })
      expect(bad.isError).toBe(true)
      const both = await run(ctx, 'browser_click', { cell: 'A1', id: 1 })
      expect(both.isError).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('streams rrweb events for a live mirror, resuming from the latest snapshot', async () => {
    const ctx = await setup()
    try {
      const nav = await run(ctx, 'browser_navigate', { url: base })
      await run(ctx, 'browser_click', { id: idOf(nav.text, /\[(\d+)\] button "Add to cart"/) })
      const live = ctx.browser.live
      const status = live.status('sess-1')
      expect(status.open).toBe(true)
      expect(status.tabs).toHaveLength(1)
      expect(status.actions.map(a => a.tool)).toEqual(['browser_navigate', 'browser_click'])

      const first = await live.pull('sess-1', undefined, 0, 2000)
      expect(first.reset).toBe(true)
      const types = first.events.map(e => e.type)
      expect(types).toContain(2)
      expect(types).toContain(3)
      expect(types).toContain(5)
      expect(first.next).toBeGreaterThan(0)

      const pending = live.pull('sess-1', undefined, first.next, 3000)
      await run(ctx, 'browser_press', { key: 'Tab' })
      const next = await pending
      expect(next.reset).toBe(false)
      expect(next.events.length).toBeGreaterThan(0)
      expect(JSON.stringify(first.events)).not.toMatch(/"pw"\s*:\s*"secret/)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('runs a keyless mocked login, search, table and slow-page journey with a private recording', async () => {
    const ctx = await setup()
    try {
      const nav = await mockedToolCall(ctx, 'browser_navigate', { url: `${base}/journey` })
      expect(nav.isError).toBe(false)
      expect(nav.text).toContain('Sign in to local inventory')

      const username = idOf(nav.text, /\[(\d+)\] textbox "Username"/)
      await mockedToolCall(ctx, 'browser_type', { id: username, text: 'browser-user' })
      const loginView = await run(ctx, 'browser_observe')
      const password = idOf(loginView.text, /\[(\d+)\] textbox "Password"/)
      await mockedToolCall(ctx, 'browser_type', { id: password, text: 'private-passphrase' })
      const ready = await run(ctx, 'browser_observe')
      const login = idOf(ready.text, /\[(\d+)\] button "Sign in"/)
      const searchPage = await mockedToolCall(ctx, 'browser_click', { id: login })
      expect(searchPage.text).toContain('Inventory')
      expect(searchPage.text).toContain('Desk lamp')

      const search = idOf(searchPage.text, /\[(\d+)\] searchbox "Search products"/)
      await mockedToolCall(ctx, 'browser_type', { id: search, text: 'lamp' })
      const searchReady = await run(ctx, 'browser_observe')
      const submit = idOf(searchReady.text, /\[(\d+)\] button "Search"/)
      const results = await mockedToolCall(ctx, 'browser_click', { id: submit })
      expect(results.text).toContain('Search results')
      expect(results.text).toContain('Matching products')
      expect(results.text).toContain('Floor lamp')

      const slow = idOf(results.text, /\[(\d+)\] link "Open slow report"/)
      const slowPage = await mockedToolCall(ctx, 'browser_click', { id: slow })
      expect(slowPage.text).toContain('Report ready')

      const status = ctx.browser.live.status('sess-1')
      expect(status.open).toBe(true)
      expect(status.actions.map(action => action.tool)).toContain('browser_click')
      const replay = await ctx.browser.live.pull('sess-1', undefined, 0, 2_000)
      expect(replay.reset).toBe(true)
      expect(replay.events.some(event => event.type === 2)).toBe(true)
      expect(JSON.stringify(replay.events)).not.toContain('private-passphrase')

      const blocked = await mockedToolCall(ctx, 'browser_navigate', { url: 'http://169.254.169.254/latest/meta-data' })
      expect(blocked.isError).toBe(true)
      expect(blocked.text).toMatch(/blocked/)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)

  it('refuses blocked addresses and reports unreachable ones plainly', async () => {
    const ctx = await setup()
    try {
      const blocked = await run(ctx, 'browser_navigate', { url: 'http://169.254.169.254/latest/meta-data' })
      expect(blocked.isError).toBe(true)
      expect(blocked.text).toMatch(/blocked/)
      const probe = createServer()
      await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', () => { resolve() }))
      const closedPort = (probe.address() as { port: number }).port
      await new Promise<void>(resolve => probe.close(() => { resolve() }))
      const refused = await run(ctx, 'browser_navigate', { url: `http://127.0.0.1:${String(closedPort)}/` })
      expect(refused.isError).toBe(true)
      expect(refused.text).toMatch(/refused|nothing is listening/i)
      expect((await run(ctx, 'browser_click', { id: 999 })).isError).toBe(true)
      const closed = await run(ctx, 'browser_close')
      expect(closed.text).toBe('Browser closed.')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 90_000)
})

describe('approval and eval (real Chromium)', () => {
  it('rejects navigation to a new host when the user says no, and never opens it', async () => {
    const ctx = await setup({ decision: 'rejected' })
    try {
      const nav = await run(ctx, 'browser_navigate', { url: 'https://example.com/' })
      expect(nav.isError).toBe(true)
      expect(nav.text).toMatch(/approval|rejected|denied/i)
      expect(asked).toEqual(['Open example.com in the agent browser'])
      expect(ctx.browser.manager.peek('sess-1')).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('follows a popup opened by the page and reports the new active tab', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: base })
      const link = idOf((await run(ctx, 'browser_observe')).text, /\[(\d+)\] link "Open in new tab"/)
      const opened = await run(ctx, 'browser_click', { id: link })

      expect(opened.isError).toBe(false)
      const status = ctx.browser.live.status('sess-1')
      expect(status.tabs).toHaveLength(2)
      expect(opened.text).toContain('Other page')
      expect(status.tabs.find(tab => tab.active)?.title).toContain('Other')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('asks for a form submission, runs it once approved, and remembers the host afterwards', async () => {
    const ctx = await setup()
    try {
      expect((await run(ctx, 'browser_navigate', { url: base })).isError).toBe(false)
      expect(asked).toEqual([])
      const view = await run(ctx, 'browser_observe')
      const go = idOf(view.text, /\[(\d+)\] button "Go search"/)
      const submitted = await run(ctx, 'browser_click', { id: go })
      expect(submitted.text).toContain('Submitted')
      expect(asked).toEqual([`Click [${String(go)}] button "Go search", which sends a form`])
      expect(ctx.browser.manager.peek('sess-1')?.visitedHosts.has('127.0.0.1')).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 30_000)

  it('does not ask, and never asked, when the sandbox is fully open', async () => {
    const ctx = await setup({ decision: 'rejected', sandboxMode: 'danger-full-access' })
    try {
      await run(ctx, 'browser_navigate', { url: base })
      const go = idOf((await run(ctx, 'browser_observe')).text, /\[(\d+)\] button "Go search"/)
      expect((await run(ctx, 'browser_click', { id: go })).text).toContain('Submitted')
      expect(asked).toEqual([])
    } finally {
      await ctx.fiber.dispose()
    }
  }, 30_000)

  it('still asks under a restricted sandbox mode', async () => {
    const ctx = await setup({ decision: 'rejected', sandboxMode: 'workspace-write' })
    try {
      await run(ctx, 'browser_navigate', { url: base })
      const go = idOf((await run(ctx, 'browser_observe')).text, /\[(\d+)\] button "Go search"/)
      expect((await run(ctx, 'browser_click', { id: go })).isError).toBe(true)
      expect(asked).toHaveLength(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('has no browser_eval unless the deployment allows it', async () => {
    const ctx = await setup()
    try {
      const result = await run(ctx, 'browser_eval', { expression: '1+1' })
      expect(result.isError).toBe(true)
      expect(ctx.tools.schemas().map(schema => schema.name)).not.toContain('browser_eval')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('runs browser_eval only after approval and marks its result as page data', async () => {
    const ctx = await setup({ allowEval: true })
    try {
      await run(ctx, 'browser_navigate', { url: base })
      const result = await run(ctx, 'browser_eval', { expression: 'document.title + "/" + (await Promise.resolve(2))' })
      expect(result.isError).toBe(false)
      expect(result.text).toContain('"Fixture Shop/2"')
      expect(result.text).toContain('untrusted="true"')
      expect(asked).toEqual(['Run script inside the page of the agent browser'])
      const undef = await run(ctx, 'browser_eval', { expression: 'undefined' })
      expect(undef.text).toContain('undefined')
      const big = await run(ctx, 'browser_eval', { expression: '"x".repeat(50000)' })
      expect(big.text).toContain('(truncated)')
      const denied = await setup({ allowEval: true, decision: 'rejected' })
      try {
        expect((await run(denied, 'browser_eval', { expression: '1' })).isError).toBe(true)
      } finally {
        await denied.fiber.dispose()
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

describe('upload, drag and a persistent profile (real Chromium)', () => {
  it('uploads a workspace file to a file input after approval, and refuses anything else', async () => {
    const ctx = await setup({ maxUploadBytes: 64 })
    try {
      await writeFile(join(dataDir, 'cv.txt'), 'hello resume')
      await writeFile(join(dataDir, 'big.bin'), 'x'.repeat(200))
      await run(ctx, 'browser_navigate', { url: `${base}/upload` })
      const input = idOf((await run(ctx, 'browser_observe')).text, /\[(\d+)\][^\n]*type=file/)
      const missing = await run(ctx, 'browser_upload', { id: input, path: 'nope.txt' })
      expect(missing.isError).toBe(true)
      const outside = await run(ctx, 'browser_upload', { id: input, path: '/etc/hostname' })
      expect(outside.text).toMatch(/outside the workspace/)
      const dir = await run(ctx, 'browser_upload', { id: input, path: '.' })
      expect(dir.text).toMatch(/not a file/)
      const big = await run(ctx, 'browser_upload', { id: input, path: 'big.bin' })
      expect(big.text).toMatch(/limit is 64/)
      const link = await run(ctx, 'browser_upload', { id: 9999, path: 'cv.txt' })
      expect(link.isError).toBe(true)
      const ok = await run(ctx, 'browser_upload', { id: input, path: 'cv.txt' })
      expect(ok.isError).toBe(false)
      expect(ok.text).toContain('picked:cv.txt:12')
      expect(asked).toHaveLength(6)
      expect(asked.at(-1)).toBe('Upload "cv.txt" to 127.0.0.1')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses to upload into an element that is not a file input', async () => {
    const ctx = await setup()
    try {
      await writeFile(join(dataDir, 'cv.txt'), 'hello resume')
      await run(ctx, 'browser_navigate', { url: base })
      const search = idOf((await run(ctx, 'browser_observe')).text, /\[(\d+)\] textbox "Search products"/)
      const result = await run(ctx, 'browser_upload', { id: search, path: 'cv.txt' })
      expect(result.isError).toBe(true)
      expect(result.text).toMatch(/not a file input/)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('drags between elements and between grid cells', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: `${base}/drag` })
      const view = (await run(ctx, 'browser_observe')).text
      expect(view).toContain('drag me')
      const src = idOf(view, /\[(\d+)\][^\n]*drag me/)
      const zone = idOf(view, /\[(\d+)\][^\n]*drop here/)
      const dropped = await run(ctx, 'browser_drag', { from: src, to: zone })
      expect(dropped.isError).toBe(false)
      expect(dropped.text).toContain('dropped')
      const cells = await run(ctx, 'browser_drag', { from: 'A1', to: 'H5' })
      expect(cells.isError).toBe(false)
      const bad = await run(ctx, 'browser_drag', { from: 9999, to: 'A1' })
      expect(bad.isError).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps cookies between sessions with a persistent profile, and serves it to one session at a time', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-profile-'))
    const previous = process.env.TA_HOME
    process.env.TA_HOME = home
    const ctx = await setup({ profileDir: home })
    try {
      await run(ctx, 'browser_navigate', { url: `${base}/login-cookie` })
      const busy = await run(ctx, 'browser_navigate', { url: `${base}/whoami` }, agentFor('sess-2'))
      expect(busy.isError).toBe(true)
      expect(busy.text).toMatch(/persistent browser profile is in use by session "sess-1"/)
      await run(ctx, 'browser_close')
      const again = await run(ctx, 'browser_navigate', { url: `${base}/whoami` }, agentFor('sess-2'))
      expect(again.isError).toBe(false)
      expect(again.text).toContain('cookie:ta_sid=abc123')
      expect(existsSync(join(home, 'browser', 'profile'))).toBe(true)
    } finally {
      await ctx.fiber.dispose()
      if (previous === undefined) delete process.env.TA_HOME
      else process.env.TA_HOME = previous
      await removeProfile(home)
    }
  }, 60_000)

  // Both this test and the one above launch Chromium twice (browser_close shuts the last session's browser down).
  // On the Windows coverage lane one launch takes 5 to 10 s, and the pair ran 24 s and over 30 s there, so they get
  // the 60 s that the other real-Chromium tests in this file use.
  it('starts each session clean without a persistent profile', async () => {
    const ctx = await setup()
    try {
      await run(ctx, 'browser_navigate', { url: `${base}/login-cookie` })
      await run(ctx, 'browser_close')
      const again = await run(ctx, 'browser_navigate', { url: `${base}/whoami` })
      expect(again.text).toContain('cookie:none')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 60_000)
})
