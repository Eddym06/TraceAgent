/**
 * `web_fetch` saves the fetched source text it cuts through `ctx.spillStore`
 * before any result policy runs: the provider's uncut decoded text when the
 * provider capped the body, or the body itself when it exceeds the tool's own
 * conversion cap. Exercised with the real HTTP provider and the local spill
 * backend, without `ta-spill-policy`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { SpillStore, type SaveTextSpill, type SpillRef } from '@eddym06/traceagent-spill'
import WebRuntime from '@eddym06/traceagent-web'
import * as WebFetchLocal from '@eddym06/traceagent-web-fetch-http'
import LocalSpillStore from '@eddym06/traceagent-spill-local'
import * as ToolWeb from '@eddym06/traceagent-tool-web'
import { publicHttpNetwork } from '../../web-fetch-http/src/network.ts'

type Handler = (req: IncomingMessage, res: ServerResponse) => void

const testToolSignal = new AbortController().signal
const BODY = `${'A'.repeat(3000)}MARKER-AT-THE-END`

let server: Server
let base: string
let handler: Handler
let spillRoot: string
let ctx: Context

/** A spill backend whose saves always fail. */
class FailingSpillStore extends SpillStore {
  saveText(_input: SaveTextSpill): Promise<SpillRef> {
    return Promise.reject(new Error('disk full'))
  }
}

/**
 * Mount the web runtime, the real HTTP provider, and `web_fetch`.
 *
 * @param provider - provider limits.
 * @param tool - tool-web config.
 * @param spill - which spill backend to mount, if any.
 */
async function mount(
  provider: { maxBodyChars?: number; maxResponseBytes?: number },
  tool: { fetchMaxOutputChars?: number; fetchCacheTtlMs?: number } = {},
  spill: 'local' | 'failing' | 'none' = 'local',
): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(WebRuntime, { fetchProvider: WebFetchLocal.LOCAL_FETCH_PROVIDER_ID })
  await ctx.plugin(WebFetchLocal, provider)
  if (spill === 'local') await ctx.plugin(LocalSpillStore, { root: spillRoot })
  if (spill === 'failing') await ctx.plugin(FailingSpillStore)
  await ctx.plugin(ToolWeb, tool)
}

beforeEach(async () => {
  vi.spyOn(publicHttpNetwork, 'resolve').mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
  handler = (_req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(BODY) }
  server = createServer((req, res) => { handler(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  spillRoot = mkdtempSync(join(tmpdir(), 'ta-early-spill-web-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await new Promise<void>(resolve => server.close(() => { resolve() }))
  rmSync(spillRoot, { recursive: true, force: true })
})

/**
 * Run one `web_fetch` call and return its model-facing text.
 *
 * @param withSession - whether the call carries an owning session.
 * @param callId - the call id.
 */
async function fetchText(withSession = true, callId = 'call-1'): Promise<string> {
  const agent = withSession ? { session: { id: SessionId('web-sess'), header: { id: SessionId('web-sess') } } } : undefined
  const exec = { callId: ToolCallId(callId), name: 'web_fetch', arguments: { url: base }, agent, signal: testToolSignal } as unknown as ToolExecution
  const out = await ctx.tools.execute(exec)
  expect(out.isError).toBe(false)
  return out.content.map(block => (block as { text?: string }).text ?? '').join('')
}

/**
 * The saved path the footer names.
 *
 * @param text - the model-facing text.
 */
function savedPath(text: string): string {
  const match = /is saved at (\S+?)\. Use read/.exec(text)
  expect(match).not.toBeNull()
  return match![1]!
}

describe('web_fetch early spill', () => {
  it('saves the text the provider cut and names it in the footer', async () => {
    await mount({ maxBodyChars: 1000 })
    const text = await fetchText()
    expect(text).not.toContain('MARKER-AT-THE-END')
    expect(text).toContain(`The complete fetched text (${String(BODY.length)} bytes) is saved at `)
    expect(text).not.toContain('Fetch a more specific URL')
    expect(readFileSync(savedPath(text), 'utf8')).toBe(BODY)
  })

  it('says the saved text is partial when the provider byte limit stopped the read', async () => {
    await mount({ maxBodyChars: 1000, maxResponseBytes: 2000 })
    const text = await fetchText()
    expect(text).toContain('The fetched text up to the provider\'s size limit (2000 bytes) is saved at ')
    expect(readFileSync(savedPath(text), 'utf8')).toBe(BODY.slice(0, 2000))
  })

  it('saves the HTML source when the tool conversion cap cuts a page the provider kept whole', async () => {
    const page = `<html><body><main><p>${'word '.repeat(800)}</p><p>MARKER-AT-THE-END</p></main></body></html>`
    handler = (_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(page) }
    await mount({ maxBodyChars: 500_000 }, { fetchMaxOutputChars: 2000 })
    const text = await fetchText()
    expect(text.length).toBeLessThanOrEqual(2000)
    expect(text).toContain(`The complete fetched HTML source (${String(page.length)} bytes) is saved at `)
    const path = savedPath(text)
    expect(path.endsWith('.html')).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe(page)
  })

  it('answers a cached repeat with the same saved copy', async () => {
    await mount({ maxBodyChars: 1000 })
    const first = savedPath(await fetchText(true, 'call-1'))
    const second = savedPath(await fetchText(true, 'call-2'))
    expect(second).toBe(first)
  })

  it('saves nothing when the result is not cut', async () => {
    await mount({})
    const text = await fetchText()
    expect(text).toContain('MARKER-AT-THE-END')
    expect(text).not.toContain('Content truncated')
  })

  it('keeps the generic notice without a spill backend', async () => {
    await mount({ maxBodyChars: 1000 }, {}, 'none')
    expect(await fetchText()).toContain('(Content truncated. Fetch a more specific URL or section for the full text.)')
  })

  it('keeps the generic notice for a call with no owning session', async () => {
    await mount({ maxBodyChars: 1000 })
    expect(await fetchText(false)).toContain('(Content truncated. Fetch a more specific URL or section for the full text.)')
  })

  it('keeps the generic notice and warns when the backend rejects the save', async () => {
    await mount({ maxBodyChars: 1000 }, {}, 'failing')
    const warn = vi.spyOn(ctx.logger, 'warn')
    expect(await fetchText()).toContain('(Content truncated. Fetch a more specific URL or section for the full text.)')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })
})
