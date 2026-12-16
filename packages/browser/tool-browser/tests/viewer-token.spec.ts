import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BrowserManager } from '../src/session.ts'
import { VIEWER_TOKEN_HEADER, createViewerHandler, tokenMatches } from '../src/viewer.ts'

const TOKEN = 'per-launch-secret'

// The handler reads only these members on the routes exercised here.
const manager = {
  config: {},
  engine: () => null,
  peek: () => undefined,
  ended: () => undefined,
} as unknown as BrowserManager

let guarded: Server
let open: Server
let guardedBase = ''
let openBase = ''

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

beforeAll(async () => {
  const withToken = createViewerHandler(manager, { token: TOKEN })
  const withoutToken = createViewerHandler(manager)
  guarded = createServer((req, res) => { void withToken(req, res) })
  open = createServer((req, res) => { void withoutToken(req, res) })
  guardedBase = await listen(guarded)
  openBase = await listen(open)
})

afterAll(async () => {
  for (const server of [guarded, open]) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
})

describe('viewer access token', () => {
  it('refuses live-view requests without the launch token when one is configured', async () => {
    const missing = await fetch(`${guardedBase}/_ta/browser/s/a/status`)
    expect(missing.status).toBe(401)
    const wrong = await fetch(`${guardedBase}/_ta/browser/s/a/status`, { headers: { [VIEWER_TOKEN_HEADER]: 'nope' } })
    expect(wrong.status).toBe(401)
    const posted = await fetch(`${guardedBase}/_ta/browser/s/a/nav`, {
      method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body: '{"action":"reload"}',
    })
    expect(posted.status).toBe(401)
    const right = await fetch(`${guardedBase}/_ta/browser/s/a/status`, { headers: { [VIEWER_TOKEN_HEADER]: TOKEN } })
    expect(right.status).toBe(200)
  })

  it('keeps working without a token where none is configured', async () => {
    const response = await fetch(`${openBase}/_ta/browser/s/a/status`)
    expect(response.status).toBe(200)
  })

  it('no longer lets other sites read live-view data', async () => {
    const response = await fetch(`${openBase}/_ta/browser/engine`)
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('compares tokens of any length safely', () => {
    const request = (value: string | string[] | undefined) => ({ headers: { [VIEWER_TOKEN_HEADER]: value } }) as never
    expect(tokenMatches(request(undefined), undefined)).toBe(true)
    expect(tokenMatches(request(undefined), TOKEN)).toBe(false)
    expect(tokenMatches(request([TOKEN, TOKEN]), TOKEN)).toBe(false)
    expect(tokenMatches(request('short'), TOKEN)).toBe(false)
    expect(tokenMatches(request(TOKEN), TOKEN)).toBe(true)
  })
})
