import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { forwardBrowserViewer, isBrowserViewerPath } from '../../desktop-host/src/browser-routes.ts'

let server: Server
let port: number
let seen: { method: string; url: string; headers: IncomingHttpHeaders; body: string }

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += String(chunk) })
    req.on('end', () => {
      seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body }
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.end('player')
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
})

describe('desktop browser viewer forwarding', () => {
  it('claims only the viewer prefix', () => {
    expect(isBrowserViewerPath('/_ta/browser')).toBe(true)
    expect(isBrowserViewerPath('/_ta/browser/s/a/viewer')).toBe(true)
    expect(isBrowserViewerPath('/_ta/browserx')).toBe(false)
    expect(isBrowserViewerPath('/assets/index.js')).toBe(false)
  })

  it('returns the web server response for the same path and query', async () => {
    const response = await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/viewer?theme=dark'), port)
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await response.text()).toBe('player')
    expect(seen.url).toBe('/_ta/browser/s/a/viewer?theme=dark')
    expect(seen.headers.host).toBe(`127.0.0.1:${String(port)}`)
  })

  it('forwards a body and rewrites only the application origin', async () => {
    const post = async (origin: string): Promise<void> => {
      await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/nav', {
        method: 'POST', headers: { origin }, body: '{"action":"reload"}',
      }), port)
    }
    await post('traceagent-app://app')
    expect(seen.body).toBe('{"action":"reload"}')
    expect(seen.headers.origin).toBe(`http://127.0.0.1:${String(port)}`)
    await post('https://example.test')
    expect(seen.headers.origin).toBe('https://example.test')
  })
})
