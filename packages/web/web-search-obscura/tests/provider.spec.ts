import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { WebError } from '@eddym06/traceagent-web'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const visits: { url: string }[] = []
let handler: (url: string) => { url: string; status: number; value: string } | Error

vi.mock('../src/cdp.ts', () => ({
  visitPage: (_endpoint: unknown, url: string) => {
    visits.push({ url })
    const outcome = handler(url)
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome)
  },
}))

const { ObscuraFetchProvider, ObscuraSearchProvider, ObscuraWeb } = await import('../src/provider.ts')

const fixture = (name: string): string => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')
const ENDPOINT = { host: '127.0.0.1', port: 1, token: 't'.repeat(64) }
const source = { whenReady: async () => ENDPOINT, reportUnhealthy: vi.fn() }
const publicDns = async () => [{ address: '93.184.216.34' }]

beforeEach(() => {
  visits.length = 0
  source.reportUnhealthy.mockClear()
})

describe('ObscuraSearchProvider', () => {
  it('returns the seam shape from a real DuckDuckGo page and caches the query', async () => {
    handler = url => ({ url, status: 200, value: fixture('ddg-results.html') })
    const provider = new ObscuraSearchProvider(new ObscuraWeb({ source }))
    expect(provider.id).toBe('obscura')
    expect(provider.available()).toBe(true)
    const first = await provider.search({ query: '  TraceAgent   github ', maxResults: 3 })
    expect(first.truncated).toBe(false)
    expect(first.sources).toHaveLength(3)
    expect(first.sources[0]?.url).toBe('https://github.com/traceagent')
    expect(visits).toHaveLength(1)
    expect(visits[0]?.url).toBe('https://html.duckduckgo.com/html/?q=TraceAgent+github')
    await provider.search({ query: 'traceagent github' })
    expect(visits).toHaveLength(1)
  })

  it('falls back to the next engine when DuckDuckGo serves a challenge', async () => {
    handler = url => url.includes('html.duckduckgo.com')
      ? { url, status: 200, value: '<div class="anomaly-modal__modal">Unfortunately, bots use DuckDuckGo too.</div>' }
      : { url, status: 200, value: fixture('ddg-lite-results.html') }
    const result = await new ObscuraSearchProvider(new ObscuraWeb({ source })).search({ query: 'node 24 release notes' })
    expect(visits.map(visit => new URL(visit.url).hostname)).toEqual(['html.duckduckgo.com', 'lite.duckduckgo.com'])
    expect(result.sources[0]?.url).toBe('https://nodejs.org/en/blog/release/v24.0.0')
  })

  it('drops results that mention no word of the query and tries the next engine', async () => {
    handler = url => ({ url, status: 200, value: fixture(url.includes('lite') ? 'ddg-lite-results.html' : 'ddg-results.html') })
    const result = await new ObscuraSearchProvider(new ObscuraWeb({ source })).search({ query: 'node release' })
    expect(visits.map(visit => new URL(visit.url).hostname)).toEqual(['html.duckduckgo.com', 'lite.duckduckgo.com'])
    expect(result.sources[0]?.url).toBe('https://nodejs.org/en/blog/release/v24.0.0')

    await expect(new ObscuraSearchProvider(new ObscuraWeb({ source, engines: ['duckduckgo'] })).search({ query: 'zzzz' }))
      .rejects.toThrow(/duckduckgo: results unrelated to the query/)
  })

  it('names every engine in the error when all of them fail, and never fabricates results', async () => {
    handler = url => url.includes('bing') ? { url, status: 200, value: '<li class="b_no">none</li>' } : new WebError('boom', 'WEB_TIMEOUT')
    await expect(new ObscuraSearchProvider(new ObscuraWeb({ source })).search({ query: 'x' }))
      .rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR', message: expect.stringMatching(/duckduckgo: boom.*duckduckgo-lite: boom.*bing: no results/) as string })
  })

  it('caps the query length and the result count, and rejects an empty query', async () => {
    handler = url => ({ url, status: 200, value: fixture('ddg-results.html') })
    const web = new ObscuraWeb({ source, maxQueryChars: 20, cacheTtlMs: 0 })
    const result = await web.search({ query: `traceagent ${'q'.repeat(500)}`, maxResults: 999 })
    expect(new URL(visits[0]?.url ?? '').searchParams.get('q')).toHaveLength(20)
    expect(result.sources.length).toBeLessThanOrEqual(25)
    await expect(web.search({ query: '   ' })).rejects.toMatchObject({ code: 'WEB_INVALID_REQUEST' })
  })

  it('propagates the not-ready error from the supervisor unchanged', async () => {
    const notReady = new WebError('Web search is not ready after 30000 ms', 'WEB_PROVIDER_UNAVAILABLE')
    const web = new ObscuraWeb({ source: { whenReady: async () => { throw notReady }, reportUnhealthy: vi.fn() } })
    await expect(web.search({ query: 'x' })).rejects.toBe(notReady)
  })

  it('asks the supervisor to restart a server that refuses connections', async () => {
    handler = () => new WebError('could not connect to the local Obscura server', 'WEB_PROVIDER_ERROR')
    await expect(new ObscuraWeb({ source, engines: ['duckduckgo'] }).search({ query: 'x' })).rejects.toBeInstanceOf(WebError)
    expect(source.reportUnhealthy).toHaveBeenCalled()
  })
})

describe('page reading and the opt-in fetch provider', () => {
  it('returns rendered text in the fetch seam shape and truncates to the cap', async () => {
    handler = url => ({ url, status: 200, value: 'x'.repeat(50) })
    const provider = new ObscuraFetchProvider(new ObscuraWeb({ source, resolver: publicDns, maxTextChars: 10 }))
    const result = await provider.fetch({ url: 'https://example.org/a' })
    expect(result).toEqual({ url: 'https://example.org/a', statusCode: 200, body: { kind: 'text', content: 'x'.repeat(10) }, truncated: true })
  })

  it('applies the destination policy before Obscura is contacted', async () => {
    handler = url => ({ url, status: 200, value: 'secret' })
    const web = new ObscuraWeb({ source, resolver: publicDns })
    for (const url of ['http://127.0.0.1:9222/json', 'http://localhost/', 'file:///etc/passwd', 'https://u:p@example.org/', 'http://169.254.169.254/']) {
      await expect(web.readPage(url)).rejects.toBeInstanceOf(WebError)
    }
    await expect(new ObscuraWeb({ source, resolver: async () => [{ address: '10.0.0.1' }] }).readPage('https://rebind.example/'))
      .rejects.toMatchObject({ code: 'WEB_BLOCKED_URL' })
    expect(visits).toHaveLength(0)
  })

  it('refuses a page whose redirect ended on a private address', async () => {
    handler = () => ({ url: 'http://192.168.1.1/admin', status: 200, value: 'router' })
    await expect(new ObscuraWeb({ source, resolver: publicDns }).readPage('https://example.org/'))
      .rejects.toMatchObject({ code: 'WEB_BLOCKED_URL' })
  })
})
