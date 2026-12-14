/** Each service's request and reader, and which one answers a search. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { credentialRef } from '@eddym06/traceagent-credentials'
import LocalCredentialProvider from '@eddym06/traceagent-credentials-local'
import WebRuntime, { WebError, type WebSearchResult } from '@eddym06/traceagent-web'
import * as providers from '@eddym06/traceagent-web-search-providers'
import { ENGINES, runEngine, type EngineId } from '@eddym06/traceagent-web-search-providers'

const answers: Record<EngineId, unknown> = {
  openai: { output: [
    { type: 'web_search_call', action: { sources: [{ url: 'https://b.example/' }] } },
    { type: 'message', content: [{ text: 'answer', annotations: [{ type: 'url_citation', url: 'https://a.example/', title: 'A' }] }] },
  ] },
  xai: { output: [{ type: 'message', content: [{ text: 'answer', annotations: [{ type: 'url_citation', url: 'https://a.example/', title: '1' }] }] }] },
  anthropic: { content: [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://a.example/', title: 'A' }] }] },
  google: { candidates: [{ content: { parts: [{ text: 'answer' }] }, groundingMetadata: {
    groundingChunks: [{ web: { uri: 'https://a.example/', title: 'A' } }],
    groundingSupports: [{ segment: { text: 'said A' }, groundingChunkIndices: [0] }],
  } }] },
  openrouter: { choices: [{ message: { content: 'answer', annotations: [{ type: 'url_citation', url_citation: { url: 'https://a.example/', title: 'A', content: 'c' } }] } }] },
  groq: { choices: [{ message: { content: 'answer', executed_tools: [{ search_results: { results: [{ url: 'https://a.example/', title: 'A', content: 'c' }] } }] } }] },
  qwen: { output: { choices: [{ message: { content: 'answer' } }], search_info: { search_results: [{ url: 'https://a.example/', title: 'A' }] } } },
  brave: { web: { results: [{ url: 'https://a.example/', title: 'A', description: 'd' }] } },
}

const respond = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })
afterEach(() => { vi.unstubAllGlobals() })

describe('engines', () => {
  it('sends each key only to its own host, without following redirects, and reads the sources', async () => {
    for (const id of Object.keys(ENGINES) as EngineId[]) {
      const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => respond(answers[id]))
      vi.stubGlobal('fetch', fetchMock)
      const found = await runEngine(id, 'node release', ENGINES[id].model ?? '', 'secret-key')
      expect(found.sources[0]?.url, id).toBe('https://a.example/')
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(new URL(url).hostname, id).toBe(ENGINES[id].host)
      expect(url, id).not.toContain('secret-key')
      expect(init.redirect, id).toBe('error')
      expect(JSON.stringify(init.headers), id).toContain('secret-key')
    }
  })

  it('reports the status and reason without the key, and refuses an answer without sources', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond({ error: { message: 'bad plan' } }, 402)))
    await expect(runEngine('openai', 'q', 'm', 'secret-key')).rejects.toThrow('openai search failed (HTTP 402): bad plan')
    vi.stubGlobal('fetch', vi.fn(async () => respond({ web: { results: [] } })))
    await expect(runEngine('brave', 'q', '', 'k')).rejects.toBeInstanceOf(WebError)
  })
})

describe('the auto provider', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'ta-web-providers-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  async function mount(config: providers.Config, session: { provider: string; model: string } | undefined, keys: readonly string[]) {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: providers.AUTO_PROVIDER_ID })
    await ctx.plugin(LocalCredentialProvider, { path: join(dir, '.credentials.yaml'), watch: false })
    for (const ref of keys) await ctx.credentials.set(credentialRef(ref), 'stored-key')
    ctx.provide('agents', { currentInitiator: () => session && { session: { requestHeader: () => ({ config: session }) } } } as never)
    const deepseek = vi.fn(async (): Promise<WebSearchResult> => ({ content: 'deepseek', sources: [], truncated: false }))
    ctx.web.registerSearchProvider({ id: 'deepseek-official', available: () => true, search: deepseek })
    await ctx.plugin(providers, config)
    return { ctx, deepseek }
  }

  it("asks the session's own provider with the session's model", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => respond(answers.openai))
    vi.stubGlobal('fetch', fetchMock)
    const { ctx, deepseek } = await mount({}, { provider: 'openai', model: 'gpt-mine' }, ['OPENAI_API_KEY', 'BRAVE_SEARCH_API_KEY'])
    await expect(ctx.web.search({ query: 'q' })).resolves.toMatchObject({ content: 'answer' })
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toMatchObject({ model: 'gpt-mine' })
    expect(deepseek).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('uses the chosen external service for a provider that cannot search, then DeepSeek', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(answers.brave)))
    const external = await mount({ external: 'brave' }, { provider: 'mistral', model: 'm' }, ['BRAVE_SEARCH_API_KEY'])
    await expect(external.ctx.web.search({ query: 'q' })).resolves.toMatchObject({ sources: [{ url: 'https://a.example/' }] })
    await external.ctx.fiber.dispose()

    const without = await mount({}, { provider: 'mistral', model: 'm' }, [])
    await expect(without.ctx.web.search({ query: 'q' })).resolves.toMatchObject({ content: 'deepseek' })
    await without.ctx.fiber.dispose()
  })

  it('uses only the pinned engine and says why it could not answer', async () => {
    const { ctx, deepseek } = await mount({ engine: 'brave' }, undefined, [])
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow('brave: no key configured')
    expect(deepseek).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })
})
