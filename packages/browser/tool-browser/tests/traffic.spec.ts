import { describe, expect, it } from 'vitest'
import type { Request, Response } from 'playwright-core'
import {
  REDACTED, TabTraffic, TrafficRing, clip, formatBytes, formatConsole, formatNetwork, isTextual,
  pageErrorEntry, readBody, redactHeaders, redactUrl,
} from '../src/traffic.ts'
import { METRICS_SCRIPT, READ_METRICS, formatMetrics, readMetrics } from '../src/metrics.ts'

function request(url: string, method = 'GET', type = 'xhr'): Request {
  return { method: () => method, url: () => url, resourceType: () => type } as unknown as Request
}

function response(request: Request, status: number, headers: Record<string, string>, body?: string): Response {
  return {
    request: () => request,
    status: () => status,
    headers: () => headers,
    body: async () => Promise.resolve(Buffer.from(body ?? '')),
  } as unknown as Response
}

describe('redaction', () => {
  it('masks secret query values and drops userinfo', () => {
    expect(redactUrl('https://user:pw@api.example.com/x?token=abc&page=2')).toBe('https://api.example.com/x?token=%3Credacted%3E&page=2')
    expect(redactUrl('https://example.com/a?api_key=secret&q=hola')).toBe('https://example.com/a?api_key=%3Credacted%3E&q=hola')
  })

  it('leaves an ordinary address alone', () => {
    expect(redactUrl('https://example.com/docs?page=3')).toBe('https://example.com/docs?page=3')
  })

  it('masks a malformed address by pattern', () => {
    expect(redactUrl('not a url?token=abc')).toBe('not a url?token=<redacted>')
  })

  it('keeps header names and masks credential values', () => {
    expect(redactHeaders({
      Authorization: 'Bearer abc',
      Cookie: 'sid=1',
      'Set-Cookie': 'sid=1',
      'Content-Type': 'application/json',
    })).toEqual({
      Authorization: REDACTED,
      Cookie: REDACTED,
      'Set-Cookie': REDACTED,
      'Content-Type': 'application/json',
    })
  })
})

describe('formatting', () => {
  it('clips with the dropped count and formats sizes', () => {
    expect(clip('abcdef', 3)).toBe('abc… (3 more chars)')
    expect(clip('abc', 3)).toBe('abc')
    expect(formatBytes(undefined)).toBe('-')
    expect(formatBytes(512)).toBe('512B')
    expect(formatBytes(2048)).toBe('2.0kB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0MB')
  })

  it('accepts only textual content types', () => {
    expect(isTextual('application/json; charset=utf-8')).toBe(true)
    expect(isTextual('text/html')).toBe(true)
    expect(isTextual('image/png')).toBe(false)
    expect(isTextual(undefined)).toBe(false)
  })
})

describe('TrafficRing', () => {
  it('keeps numbers stable across eviction and clear', () => {
    const ring = new TrafficRing<string>(2)
    ring.push('a')
    ring.push('b')
    ring.push('c')
    expect(ring.entries().map(entry => [entry.n, entry.value])).toEqual([[2, 'b'], [3, 'c']])
    expect(ring.at(1)).toBeUndefined()
    expect(ring.at(2)).toBe('b')
    ring.clear()
    expect(ring.entries()).toEqual([])
    expect(ring.push('d')).toBe(4)
  })
})

describe('TabTraffic', () => {
  it('records console messages with their source', () => {
    const traffic = new TabTraffic()
    traffic.log('error', 'boom', { url: 'https://example.com/app.js?token=1', line: 4 })
    expect(traffic.console.entries()).toMatchObject([
      { value: { level: 'error', text: 'boom', url: 'https://example.com/app.js?token=%3Credacted%3E', line: 4 } },
    ])
  })

  it('counts errors and warnings as unread until the console is read or cleared', () => {
    const traffic = new TabTraffic()
    traffic.log('error', 'boom')
    traffic.log('warning', 'stale')
    traffic.log('info', 'ready')
    expect(traffic.unreadProblems()).toBe(2)
    traffic.consoleRead()
    expect(traffic.unreadProblems()).toBe(0)
    traffic.log('error', 'again')
    traffic.clearConsole()
    expect(traffic.unreadProblems()).toBe(0)
    expect(traffic.console.entries()).toEqual([])
  })

  it('renders an uncaught exception with its first stack frame', () => {
    const error = new Error('diag threw')
    error.stack = 'Error: diag threw\n    at http://127.0.0.1:4173/checkout:12:9\n    at ignored:1:1'
    expect(pageErrorEntry(error)).toEqual({ level: 'error', text: 'Uncaught Error: diag threw http://127.0.0.1:4173/checkout:12:9' })
    const bare = Object.assign(new Error('no stack'), { stack: '' })
    expect(pageErrorEntry(bare)).toEqual({ level: 'error', text: 'Uncaught Error: no stack' })
  })

  it('pairs a request with its response and size', () => {
    const traffic = new TabTraffic()
    const req = request('https://example.com/api/items?token=1')
    traffic.begin(req)
    traffic.settle(response(req, 200, { 'content-type': 'application/json', 'content-length': '2048' }, '[]'))
    const [entry] = traffic.network.entries()
    expect(entry?.value).toMatchObject({
      method: 'GET',
      url: 'https://example.com/api/items?token=%3Credacted%3E',
      type: 'xhr',
      status: 200,
      bytes: 2048,
    })
    expect(typeof entry?.value.durationMs).toBe('number')
  })

  it('records a request that never got a response', () => {
    const traffic = new TabTraffic()
    const req = request('https://example.com/missing')
    traffic.begin(req)
    traffic.fail(req, 'net::ERR_NAME_NOT_RESOLVED')
    expect(traffic.network.entries()[0]?.value).toMatchObject({ failure: 'net::ERR_NAME_NOT_RESOLVED' })
  })

  it('ignores a response for a request it never saw', () => {
    const traffic = new TabTraffic()
    traffic.settle(response(request('https://example.com/x'), 200, {}, ''))
    expect(traffic.network.entries()).toEqual([])
  })
})

describe('listings', () => {
  it('explains an empty console and an empty network list', () => {
    expect(formatConsole([], 10)).toContain('console is empty')
    expect(formatNetwork([], 10)).toContain('has made no requests')
  })

  it('names the entries it left out', () => {
    const traffic = new TabTraffic()
    traffic.log('log', 'one')
    traffic.log('log', 'two')
    expect(formatConsole(traffic.console.entries(), 1)).toContain('1 older message(s) not shown')
  })

  it('marks a failed request', () => {
    const traffic = new TabTraffic()
    const req = request('https://example.com/missing')
    traffic.begin(req)
    traffic.fail(req, 'net::ERR_NAME_NOT_RESOLVED')
    expect(formatNetwork(traffic.network.entries(), 10)).toContain('FAILED GET xhr')
  })
})

describe('readBody', () => {
  it('returns a textual body', async () => {
    const traffic = new TabTraffic()
    const req = request('https://example.com/api?token=1')
    traffic.begin(req)
    traffic.settle(response(req, 200, { 'content-type': 'application/json' }, '{"ok":true}'))
    const entry = traffic.network.entries()[0]?.value
    expect(entry).toBeDefined()
    expect(await readBody(entry!)).toBe('{"ok":true}')
  })

  it('refuses a binary body and explains a missing one', async () => {
    const traffic = new TabTraffic()
    const image = request('https://example.com/a.png')
    traffic.begin(image)
    traffic.settle(response(image, 200, { 'content-type': 'image/png' }, 'binary'))
    const png = traffic.network.entries()[0]?.value
    expect(await readBody(png!)).toContain('No text body')

    const pending = request('https://example.com/late')
    traffic.begin(pending)
    const late = traffic.network.entries()[1]?.value
    expect(await readBody(late!)).toContain('no response body')
  })
})

describe('metrics', () => {
  it('installs the buffered observers and reads the navigation entry', () => {
    expect(METRICS_SCRIPT).toContain("'largest-contentful-paint'")
    expect(METRICS_SCRIPT).toContain("'layout-shift'")
    expect(METRICS_SCRIPT).toContain("'longtask'")
    expect(READ_METRICS).toContain("getEntriesByType('navigation')")
    expect(READ_METRICS).toContain('window.__taMetrics')
  })

  it('drops zero and non-numeric values', () => {
    expect(readMetrics({ ttfb: 120, load: 0, cls: 0, longTasks: 0, fcp: 'x' })).toEqual({ ttfb: 120, cls: 0 })
    expect(readMetrics(undefined)).toEqual({})
  })

  it('reports three lines and explains a missing navigation entry', () => {
    const text = formatMetrics({ ttfb: 120, load: 2400, fcp: 300, lcp: 1200, cls: 0.04, tbt: 120, longTasks: 3 }, 'https://example.com/')
    expect(text).toContain('TTFB 120ms')
    expect(text).toContain('load 2.40s')
    expect(text).toContain('LCP 1.20s')
    expect(text).toContain('CLS 0.040')
    expect(text).toContain('3 long task(s)')
    expect(formatMetrics({}, 'https://example.com/')).toContain('No navigation timing')
  })
})
