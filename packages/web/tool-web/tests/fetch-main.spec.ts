/**
 * `web_fetch` main-content extraction and its per-session cache, exercised
 * through the real tool registry and web seam with a stub fetch provider.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { type ToolExecutionResult } from '@eddym06/traceagent-tools'
import WebRuntime, { type WebFetchProvider, type WebFetchResult } from '@eddym06/traceagent-web'
import * as ToolWeb from '@eddym06/traceagent-tool-web'
import { formatFetchOutput } from '@eddym06/traceagent-tool-web'

const signal = new AbortController().signal

/** Render an HTML body the way `web_fetch` shows it, without the header. */
function body(html: string, full = false): string {
  const out = formatFetchOutput({ url: 'https://a.test', statusCode: 200, truncated: false, body: { kind: 'html', content: html } }, 100_000, full)
  return out.slice(out.indexOf('instructions.\n\n') + 'instructions.\n\n'.length)
}

/** The header line(s) above the trust notice. */
function header(html: string, full = false): string {
  const out = formatFetchOutput({ url: 'https://a.test', statusCode: 200, truncated: false, body: { kind: 'html', content: html } }, 100_000, full)
  return out.slice(0, out.indexOf('\n\n'))
}

describe('main-content extraction', () => {
  const page = '<header><a href="/">Site</a></header><nav><a href="/x">Menu</a></nav>'
    + '<main><h1>Title</h1><p>Body text.</p><div class="code"><pre><code>npm i</code></pre><button>Copy</button></div></main>'
    + '<aside>Related</aside><footer>Copyright</footer>'

  it('keeps the main landmark and says so in the header', () => {
    expect(body(page)).toBe('# Title\n\nBody text.\n\n```\nnpm i\n```')
    expect(header(page)).toBe('Fetched https://a.test (HTTP 200)\nShowing the main content only; pass full: true for the whole page.')
  })

  it('returns the whole page with full: true', () => {
    const text = body(page, true)
    expect(text).toContain('Menu')
    expect(text).toContain('Copyright')
    expect(text).toContain('Copy')
    expect(header(page, true)).toBe('Fetched https://a.test (HTTP 200)')
  })

  it('treats role="main" as the landmark and keeps the ancestors that hold it', () => {
    const html = '<div><nav>Menu</nav><div role="main"><p>Inside</p></div><p>Outside</p></div>'
    expect(body(html)).toBe('Inside')
  })

  it('uses a lone article when the page has no main landmark', () => {
    const html = '<p>Teaser</p><article><header><h1>Post</h1><p>By Ana</p></header><p>Text</p><footer>Tags</footer></article>'
    expect(body(html)).toBe('# Post\n\nBy Ana\n\nText\n\nTags')
  })

  it('keeps every article of an index page but drops the page chrome', () => {
    const html = '<header>Site</header><article><p>One</p></article><article><p>Two</p></article>'
      + '<section><aside>Note</aside></section><div role="complementary">Ads</div><div role="navigation">Links</div>'
      + '<div role="banner">Banner</div><svg><text>icon</text></svg><search>Find</search><dialog open>Cookies</dialog>'
      + '<div role="alertdialog">Alert</div><div role="search">Search</div><p>Kept</p>'
    expect(body(html)).toBe('One\n\nTwo\n\nNote\n\nKept')
    expect(header(html)).toBe('Fetched https://a.test (HTTP 200)')
  })

  it('keeps a header or sidebar inside role="main"', () => {
    const html = '<div role="main"><div><header>Lead</header><aside>Callout</aside></div></div>'
    expect(body(html)).toBe('Lead\n\nCallout')
  })
})

/** A stub provider counting fetches, answering with the given status. */
function stubProvider(statusCode = 200): WebFetchProvider & { calls: string[] } {
  const calls: string[] = []
  return {
    id: 'stub-fetch',
    available: () => true,
    calls,
    fetch: (request: { url: string }): Promise<WebFetchResult> => {
      calls.push(request.url)
      return Promise.resolve({ url: request.url, statusCode, body: { kind: 'text', content: `body ${String(calls.length)}` }, truncated: false })
    },
  }
}

async function mount(provider: WebFetchProvider, config: ToolWeb.Config = {}) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(WebRuntime, { fetchProvider: 'stub-fetch' })
  ctx.web.registerFetchProvider(provider)
  await ctx.plugin(ToolWeb, config)
  let counter = 0
  const call = (args: unknown, session?: string): Promise<ToolExecutionResult> => ctx.tools.execute({
    signal,
    callId: ToolCallId(`fetch-${String(++counter)}`),
    name: 'web_fetch',
    arguments: args,
    ...session === undefined ? {} : { agent: { id: session, session: { id: session, header: { cwd: '/' } } } as never },
  })
  return { ctx, call }
}

const text = (result: ToolExecutionResult): string => result.content.map(block => block.type === 'text' ? block.text : '').join('')

describe('web_fetch session cache', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('answers a repeat fetch in the same session from the cache, with its age', async () => {
    const provider = stubProvider()
    const { call } = await mount(provider)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const first = await call({ url: 'https://a.test' }, 's1')
    now.mockReturnValue(1_042_000)
    const second = await call({ url: 'https://a.test' }, 's1')
    expect(provider.calls).toEqual(['https://a.test'])
    expect(text(first)).toContain('Fetched https://a.test (HTTP 200)\n')
    expect(text(second)).toContain('Fetched https://a.test (HTTP 200, cached 42s ago)')
    expect(text(second)).toContain('body 1')
    expect(second.meta).toEqual({ url: 'https://a.test', statusCode: 200, truncated: false })
  })

  it('keeps sessions apart and refetches on refresh: true', async () => {
    const provider = stubProvider()
    const { call } = await mount(provider)
    await call({ url: 'https://a.test' }, 's1')
    await call({ url: 'https://a.test' }, 's2')
    const refreshed = await call({ url: 'https://a.test', refresh: true }, 's1')
    expect(provider.calls).toHaveLength(3)
    expect(text(refreshed)).toContain('body 3')
    expect(text(await call({ url: 'https://a.test' }, 's1'))).toContain('body 3')
    expect(provider.calls).toHaveLength(3)
  })

  it('never caches a call without a session or a failed status', async () => {
    const plain = stubProvider()
    const { call } = await mount(plain)
    await call({ url: 'https://a.test' })
    await call({ url: 'https://a.test' })
    expect(plain.calls).toHaveLength(2)
    const missing = stubProvider(404)
    const other = await mount(missing)
    await other.call({ url: 'https://a.test' }, 's1')
    await other.call({ url: 'https://a.test' }, 's1')
    expect(missing.calls).toHaveLength(2)
    const moved = stubProvider(199)
    const third = await mount(moved)
    await third.call({ url: 'https://a.test' }, 's1')
    await third.call({ url: 'https://a.test' }, 's1')
    expect(moved.calls).toHaveLength(2)
  })

  it('expires entries after the TTL and evicts the least recently used', async () => {
    const provider = stubProvider()
    const { call } = await mount(provider, { fetchCacheTtlMs: 1000, fetchCacheMaxEntries: 2 })
    const now = vi.spyOn(Date, 'now').mockReturnValue(0)
    await call({ url: 'https://a.test' }, 's1')
    await call({ url: 'https://b.test' }, 's1')
    await call({ url: 'https://a.test' }, 's1')
    await call({ url: 'https://c.test' }, 's1')
    expect(provider.calls).toEqual(['https://a.test', 'https://b.test', 'https://c.test'])
    await call({ url: 'https://b.test' }, 's1')
    expect(provider.calls).toHaveLength(4)
    now.mockReturnValue(5000)
    await call({ url: 'https://c.test' }, 's1')
    expect(provider.calls).toHaveLength(5)
  })

  it('turns the cache and its guidance off with a zero TTL', async () => {
    const provider = stubProvider()
    const { ctx, call } = await mount(provider, { fetchCacheTtlMs: 0 })
    await call({ url: 'https://a.test' }, 's1')
    await call({ url: 'https://a.test' }, 's1')
    expect(provider.calls).toHaveLength(2)
    const sections = (await ctx.systemPrompt.assemble()).sections.map(section => section.text).join('\n')
    expect(sections).toContain('pass full: true')
    expect(sections).not.toContain('refresh: true')
  })

  it('rejects an invalid cache config', async () => {
    await expect(mount(stubProvider(), { fetchCacheTtlMs: -1 })).rejects.toThrow('fetchCacheTtlMs must be a non-negative integer')
    await expect(mount(stubProvider(), { fetchCacheTtlMs: 1.5 })).rejects.toThrow('fetchCacheTtlMs must be a non-negative integer')
    await expect(mount(stubProvider(), { fetchCacheMaxEntries: 0 })).rejects.toThrow('fetchCacheMaxEntries must be a positive integer')
  })
})
