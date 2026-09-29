import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as BrowserPlugin from '../src/index.ts'
import * as BrowserService from '../src/service.ts'
import { cellName, checkUrl, makeGrid, pointIn, regionOf } from '../src/index.ts'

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

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'ta-browser-'))
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url?.startsWith('/other')) res.end('<title>Other</title><h1>Other page</h1><a href="/">Home</a>')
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
  readonly decision?: 'allowed-once' | 'rejected'
  readonly allowEval?: boolean
  readonly sandboxMode?: string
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
  await ctx.plugin(BrowserService, { paceMs: 0, recordToDisk: false })
  await ctx.plugin(BrowserPlugin, { allowEval: options.allowEval === true })
  return ctx
}

const agent = { session: { id: 'sess-1', requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) }, options: {} }
let n = 0
const run = async (ctx: Context, name: string, args: Record<string, unknown> = {}) => {
  const result = await ctx.tools.execute({ callId: ToolCallId(`c${String(++n)}`), name, arguments: args, signal: new AbortController().signal, agent } as never)
  const text = result.content.map(block => (block.type === 'text' ? block.text : '[image]')).join('\n')
  return { isError: result.isError, text, content: result.content }
}
const idOf = (text: string, pattern: RegExp): number => {
  const match = pattern.exec(text)
  if (match === null) throw new Error(`no match for ${String(pattern)} in:\n${text}`)
  return Number(match[1])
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
  })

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
  })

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
