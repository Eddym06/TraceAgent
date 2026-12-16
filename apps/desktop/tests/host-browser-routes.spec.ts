import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { forwardBrowserViewer, isBrowserViewerPath } from '../../desktop-host/src/browser-routes.ts'
import { DesktopHostProcess } from '../src/host-process.ts'
import { sameOrigin, tokenMatches } from '../../../packages/browser/tool-browser/src/viewer.ts'

const TOKEN = 'launch-token'

let server: Server
let port: number
let seen: { method: string; url: string; headers: IncomingHttpHeaders; body: string; sameOrigin: boolean }
const roots: string[] = []

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += String(chunk) })
    req.on('end', () => {
      seen = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
        sameOrigin: sameOrigin(req),
      }
      if (!tokenMatches(req, TOKEN)) {
        res.statusCode = 401
        res.end('unauthorized')
        return
      }
      if (req.method === 'POST' && !seen.sameOrigin) {
        res.statusCode = 403
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end('{"error":"cross-site request"}')
        return
      }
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

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('desktop browser viewer forwarding', () => {
  it('claims only the viewer prefix', () => {
    expect(isBrowserViewerPath('/_ta/browser')).toBe(true)
    expect(isBrowserViewerPath('/_ta/browser/s/a/viewer')).toBe(true)
    expect(isBrowserViewerPath('/_ta/browserx')).toBe(false)
    expect(isBrowserViewerPath('/assets/index.js')).toBe(false)
  })

  it('returns the web server response for the same path and query', async () => {
    const response = await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/viewer?theme=dark'), port, TOKEN)
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await response.text()).toBe('player')
    expect(seen.url).toBe('/_ta/browser/s/a/viewer?theme=dark')
    expect(seen.headers.host).toBe(`127.0.0.1:${String(port)}`)
    expect(seen.headers['x-ta-viewer-token']).toBe(TOKEN)
  })

  it('sends the launch token in place of any token the page supplies', async () => {
    const response = await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/status', {
      headers: { 'x-ta-viewer-token': 'forged' },
    }), port, TOKEN)
    expect(response.status).toBe(200)
    expect(seen.headers['x-ta-viewer-token']).toBe(TOKEN)
    const stale = await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/status'), port, 'other-launch')
    expect(stale.status).toBe(401)
  })

  it('forwards a body and rewrites only the application origin', async () => {
    const post = async (origin: string): Promise<void> => {
      await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/nav', {
        method: 'POST', headers: { origin }, body: '{"action":"reload"}',
      }), port, TOKEN)
    }
    await post('traceagent-app://app')
    expect(seen.body).toBe('{"action":"reload"}')
    expect(seen.headers.origin).toBe(`http://127.0.0.1:${String(port)}`)
    await post('https://example.test')
    expect(seen.headers.origin).toBe('https://example.test')
    expect(seen.sameOrigin).toBe(false)
  })

  it('accepts custom-scheme POSTs that omit origin and sec-fetch-site while keeping cross-site rejected', async () => {
    const customScheme = await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/nav', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"action":"back"}',
    }), port, TOKEN)
    expect(customScheme.status).toBe(200)
    expect(seen.body).toBe('{"action":"back"}')
    expect(seen.headers.origin).toBe(`http://127.0.0.1:${String(port)}`)
    expect(seen.sameOrigin).toBe(true)

    const crossSite = await forwardBrowserViewer(new Request('traceagent-app://app/_ta/browser/s/a/nav', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: '{"action":"back"}',
    }), port, TOKEN)
    expect(crossSite.status).toBe(403)
    expect(seen.sameOrigin).toBe(false)
  })

  it('carries a streaming POST body through DesktopHostProcess byte pipes to the viewer server', async () => {
    const runtime = mkdtempSync(join(tmpdir(), 'ta-desktop-browser-pipe-'))
    roots.push(runtime)
    const packageRoot = join(runtime, 'node_modules', '@eddym06', 'traceagent-desktop-host')
    mkdirSync(join(packageRoot, 'lib'), { recursive: true })
    writeFileSync(join(packageRoot, 'package.json'), '{"name":"@eddym06/traceagent-desktop-host","type":"module"}\n')
    const browserRoutesPath = pathToFileURL(join(process.cwd(), 'apps', 'desktop-host', 'src', 'browser-routes.ts')).href
    writeFileSync(join(packageRoot, 'lib', 'index.js'), `
import { closeSync, createReadStream, createWriteStream } from 'node:fs'
import { forwardBrowserViewer } from ${JSON.stringify(browserRoutesPath)}
const requestPipe = createReadStream('', { fd: 3, autoClose: false })
const responsePipe = createWriteStream('', { fd: 4, autoClose: false })
const MAGIC = 0x44534833
const HEADER = 13
function responseFrame(type, streamId, payload = Buffer.alloc(0)) {
  const frame = Buffer.allocUnsafe(HEADER + payload.length)
  frame.writeUInt32BE(MAGIC, 0)
  frame.writeUInt8(type, 4)
  frame.writeUInt32BE(streamId, 5)
  frame.writeUInt32BE(payload.length, 9)
  payload.copy(frame, HEADER)
  return frame
}
const streams = new Map()
let buf = Buffer.alloc(0)
requestPipe.on('data', chunk => {
  buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
  while (buf.length >= HEADER) {
    if (buf.readUInt32BE(0) !== MAGIC) throw new Error('bad magic')
    const type = buf.readUInt8(4)
    const streamId = buf.readUInt32BE(5)
    const len = buf.readUInt32BE(9)
    if (buf.length < HEADER + len) return
    const payload = buf.subarray(HEADER, HEADER + len)
    buf = buf.subarray(HEADER + len)
    if (type === 1) {
      const meta = JSON.parse(payload)
      let ctrl
      const body = meta.hasBody ? new ReadableStream({ start(c) { ctrl = c } }) : null
      streams.set(streamId, { meta, ctrl })
      if (!meta.hasBody) void dispatch(streamId, meta, null)
      else streams.get(streamId).run = dispatch(streamId, meta, body)
    } else if (type === 2) {
      streams.get(streamId).ctrl.enqueue(payload)
    } else if (type === 3) {
      streams.get(streamId).ctrl.close()
    }
  }
})
async function dispatch(streamId, meta, body) {
  const req = new Request(meta.url, {
    method: meta.method,
    headers: new Headers(meta.headers),
    ...(body === null ? {} : { body, duplex: 'half' }),
  })
  const res = await forwardBrowserViewer(req, ${String(port)}, ${JSON.stringify(TOKEN)})
  const bytes = Buffer.from(await res.arrayBuffer())
  responsePipe.write(responseFrame(1, streamId, Buffer.from(JSON.stringify({ status: res.status, headers: [...res.headers.entries()], hasBody: bytes.length > 0 }))))
  if (bytes.length > 0) responsePipe.write(responseFrame(2, streamId, bytes))
  responsePipe.write(responseFrame(3, streamId))
}
process.on('message', m => {
  if (m.type === 'shutdown') {
    requestPipe.destroy(); closeSync(3)
    responsePipe.end(() => { responsePipe.destroy(); closeSync(4); process.disconnect(); process.exitCode = 0 })
  }
})
process.send({ type: 'ready', protocolVersion: 3, traceagentVersion: 'test' })
`)
    const host = new DesktopHostProcess(process.execPath, runtime, runtime)
    try {
      const response = await host.fetch(new Request('traceagent-app://app/_ta/browser/s/a/open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"url":"https://example.com"}',
      }))
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('player')
      expect(seen.url).toBe('/_ta/browser/s/a/open')
      expect(seen.body).toBe('{"url":"https://example.com"}')
      expect(seen.sameOrigin).toBe(true)
    } finally {
      await host.stop().catch(() => undefined)
    }
  })
})
