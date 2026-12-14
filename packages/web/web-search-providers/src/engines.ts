/**
 * One request and one reader per search service: the model providers that search
 * on their own servers, and Brave's search API. Endpoints are fixed to each
 * service's own host, so a key can only reach the service that issued it.
 */

import { WebError } from '@eddym06/traceagent-web'
import type { WebSearchResult, WebSearchSource } from '@eddym06/traceagent-web'
import { mapAnthropicResponse } from '@eddym06/traceagent-web-search-deepseek'

/** Services this module can call. */
export type EngineId = 'openai' | 'anthropic' | 'google' | 'openrouter' | 'groq' | 'xai' | 'qwen' | 'brave'

/** One service: where it lives, which key it takes, and how to ask and read it. */
export interface Engine {
  /** Credential reference used when the model settings name none. */
  readonly keyEnv: string
  /** The only host the key is sent to. */
  readonly host: string
  /** Model asked when the session does not use this provider; absent for a plain search API. */
  readonly model?: string
  /** Whether the session's own model is asked; false when only one model can search. */
  readonly usesSessionModel?: boolean
  readonly request: (query: string, model: string, key: string) => { url: string; init: RequestInit }
  readonly read: (body: unknown) => WebSearchResult
}

/** Longest provider answer kept beside the sources. */
const MAX_CONTENT = 4_000

type Json = Record<string, unknown>

const record = (value: unknown): Json => typeof value === 'object' && value !== null ? value as Json : {}
const list = (value: unknown): readonly Json[] => Array.isArray(value) ? value.map(record) : []
const text = (value: unknown): string => typeof value === 'string' ? value : ''

/** Sources in first-seen order, one per address. */
function sources(rows: readonly { url: unknown; title?: unknown; snippet?: unknown; publishedAt?: unknown }[]): WebSearchSource[] {
  const seen = new Map<string, WebSearchSource>()
  for (const row of rows) {
    const url = text(row.url)
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    const title = text(row.title)
    const snippet = text(row.snippet)
    const publishedAt = text(row.publishedAt)
    seen.set(url, {
      url,
      ...title === '' ? {} : { title },
      ...snippet === '' ? {} : { snippet: snippet.slice(0, 500) },
      ...publishedAt === '' ? {} : { publishedAt },
    })
  }
  return [...seen.values()]
}

/** A result, or a failure when the service answered without a single source. */
function result(found: WebSearchSource[], content = ''): WebSearchResult {
  if (found.length === 0) throw new WebError('the search service returned no sources', 'WEB_PROVIDER_ERROR')
  return { sources: found, truncated: false, ...content === '' ? {} : { content: content.slice(0, MAX_CONTENT) } }
}

const instruction = (query: string): string => `Search the web for: ${query}\nAnswer briefly and cite your sources.`

/** A JSON POST that never follows a redirect, so the key stays with the host asked. */
function post(url: string, headers: Record<string, string>, body: unknown): { url: string; init: RequestInit } {
  return { url, init: { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } }
}

const bearer = (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` })

/** The Responses format shared by OpenAI and xAI: citations are annotations on the answer. */
function readResponses(body: unknown): WebSearchResult {
  const output = list(record(body).output)
  const parts = output.filter(item => item.type === 'message').flatMap(item => list(item.content))
  const answer = parts.map(part => text(part.text)).join('')
  const cited = parts.flatMap(part => list(part.annotations)).filter(note => note.type === 'url_citation')
  const consulted = output.flatMap(item => list(record(item.action).sources))
  // xAI titles a citation with its number; a number is not a page title.
  return result(sources([...cited, ...consulted].map(note => ({
    url: note.url, title: /^\d+$/.test(text(note.title)) ? '' : note.title,
  }))), answer)
}

/** Every service, keyed by id. */
export const ENGINES: Readonly<Record<EngineId, Engine>> = {
  openai: {
    keyEnv: 'OPENAI_API_KEY',
    host: 'api.openai.com',
    model: 'gpt-5.2',
    usesSessionModel: true,
    request: (query, model, key) => post('https://api.openai.com/v1/responses', bearer(key), {
      model, input: instruction(query), tools: [{ type: 'web_search' }], include: ['web_search_call.action.sources'],
    }),
    read: readResponses,
  },
  xai: {
    keyEnv: 'XAI_API_KEY',
    host: 'api.x.ai',
    model: 'grok-4.7',
    usesSessionModel: true,
    request: (query, model, key) => post('https://api.x.ai/v1/responses', bearer(key), {
      model, input: [{ role: 'user', content: instruction(query) }], tools: [{ type: 'web_search' }],
    }),
    read: readResponses,
  },
  anthropic: {
    keyEnv: 'ANTHROPIC_API_KEY',
    host: 'api.anthropic.com',
    model: 'claude-haiku-5-5',
    usesSessionModel: true,
    request: (query, model, key) => post(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      { model, max_tokens: 4096, messages: [{ role: 'user', content: instruction(query) }], tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] },
    ),
    read: body => mapAnthropicResponse(body as Parameters<typeof mapAnthropicResponse>[0]),
  },
  google: {
    keyEnv: 'GEMINI_API_KEY',
    host: 'generativelanguage.googleapis.com',
    model: 'gemini-3.8-flash',
    usesSessionModel: true,
    request: (query, model, key) => post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      { contents: [{ parts: [{ text: instruction(query) }] }], tools: [{ google_search: {} }] },
    ),
    read: (body) => {
      const candidate = list(record(body).candidates)[0] ?? {}
      const metadata = record(candidate.groundingMetadata)
      const supports = list(metadata.groundingSupports)
      const snippetOf = (index: number): string => text(record(supports.find(support =>
        Array.isArray(support.groundingChunkIndices) && support.groundingChunkIndices.includes(index))?.segment).text)
      return result(
        sources(list(metadata.groundingChunks).map((chunk, index) => ({
          url: record(chunk.web).uri, title: record(chunk.web).title, snippet: snippetOf(index),
        }))),
        list(record(candidate.content).parts).map(part => text(part.text)).join(''),
      )
    },
  },
  openrouter: {
    keyEnv: 'OPENROUTER_API_KEY',
    host: 'openrouter.ai',
    model: 'openai/gpt-5.2',
    usesSessionModel: true,
    request: (query, model, key) => post('https://openrouter.ai/api/v1/chat/completions', bearer(key), {
      model, messages: [{ role: 'user', content: instruction(query) }], tools: [{ type: 'openrouter:web_search' }],
    }),
    read: (body) => {
      const message = record(list(record(body).choices)[0]?.message)
      return result(sources(list(message.annotations).filter(note => note.type === 'url_citation').map((note) => {
        const cited = record(note.url_citation)
        return { url: cited.url, title: cited.title, snippet: cited.content }
      })), text(message.content))
    },
  },
  groq: {
    keyEnv: 'GROQ_API_KEY',
    host: 'api.groq.com',
    // Only the Compound systems return their search results.
    model: 'groq/compound-mini',
    request: (query, model, key) => post('https://api.groq.com/openai/v1/chat/completions', bearer(key), {
      model, messages: [{ role: 'user', content: instruction(query) }],
    }),
    read: (body) => {
      const message = record(list(record(body).choices)[0]?.message)
      const rows = list(message.executed_tools).flatMap(tool => list(record(tool.search_results).results))
      return result(sources(rows.map(row => ({ url: row.url, title: row.title, snippet: row.content }))), text(message.content))
    },
  },
  qwen: {
    keyEnv: 'DASHSCOPE_API_KEY',
    host: 'dashscope-intl.aliyuncs.com',
    model: 'qwen-plus',
    request: (query, model, key) => post(
      'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/text-generation/generation',
      bearer(key),
      {
        model,
        input: { messages: [{ role: 'user', content: instruction(query) }] },
        parameters: { enable_search: true, search_options: { enable_source: true, forced_search: true }, result_format: 'message' },
      },
    ),
    read: (body) => {
      const output = record(record(body).output)
      return result(
        sources(list(record(output.search_info).search_results).map(row => ({ url: row.url, title: row.title }))),
        text(record(list(output.choices)[0]?.message).content),
      )
    },
  },
  brave: {
    keyEnv: 'BRAVE_SEARCH_API_KEY',
    host: 'api.search.brave.com',
    request: (query, _model, key) => ({
      url: `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, text_decorations: 'false' }).toString()}`,
      init: { redirect: 'error', headers: { accept: 'application/json', 'x-subscription-token': key } },
    }),
    read: body => result(sources(list(record(record(body).web).results)
      .map(row => ({ url: row.url, title: row.title, snippet: row.description, publishedAt: row.page_age })))),
  },
}

/**
 * Run one search against one service.
 * @param id - service to ask.
 * @param query - what to search for.
 * @param model - model to ask, ignored by a plain search API.
 * @param key - that service's credential.
 * @param signal - optional cancellation.
 * @returns the service's sources, and its answer when it writes one.
 * @throws {@link WebError} when the request fails or returns no sources.
 */
export async function runEngine(
  id: EngineId,
  query: string,
  model: string,
  key: string,
  signal?: AbortSignal,
): Promise<WebSearchResult> {
  const engine = ENGINES[id]
  const { url, init } = engine.request(query, model, key)
  let response: Response
  try {
    response = await fetch(url, { ...init, ...signal === undefined ? {} : { signal } })
  } catch (error) {
    if (signal?.aborted === true) throw new WebError('the search was canceled', 'WEB_ABORTED', { cause: error })
    throw new WebError(`${id} search could not reach ${engine.host}: ${String(error)}`, 'WEB_PROVIDER_ERROR', { cause: error })
  }
  if (!response.ok) {
    let detail = ''
    try {
      const body = record(await response.json())
      detail = text(record(body.error).message) || text(body.message) || text(body.error)
    } catch {
      // A body that is not JSON adds nothing to the status.
    }
    throw new WebError(`${id} search failed (HTTP ${String(response.status)})${detail === '' ? '' : `: ${detail.slice(0, 300)}`}`, 'WEB_PROVIDER_ERROR')
  }
  return engine.read(await response.json())
}
