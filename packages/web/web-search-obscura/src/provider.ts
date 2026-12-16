/**
 * Search and page reading over the managed Obscura server. {@link ObscuraSearchProvider}
 * implements the `ctx.web` search seam; {@link ObscuraFetchProvider} is an opt-in fetch
 * provider that returns the rendered text of a page. Search never leaves the fixed search
 * engines' hosts; page reading applies the public-address policy first.
 * @module @eddym06/traceagent-web-search-obscura/provider
 */

import { WebError } from '@eddym06/traceagent-web'
import type {
  WebFetchProvider,
  WebFetchRequest,
  WebFetchResult,
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
  WebSearchSource,
} from '@eddym06/traceagent-web'
import { visitPage } from './cdp.ts'
import type { ObscuraEndpoint } from './cdp.ts'
import { PARSERS, searchUrl } from './parse.ts'
import type { EngineId } from './parse.ts'
import { assertPublicPageUrl } from './policy.ts'
import type { Resolver } from './policy.ts'

/** Stable provider id. */
export const OBSCURA_PROVIDER_ID = 'obscura'

/** Where the provider gets a ready endpoint; the supervisor implements it. */
export interface EndpointSource {
  whenReady(timeoutMs: number, signal?: AbortSignal): Promise<ObscuraEndpoint>
  reportUnhealthy(): void
}

/** Tunables, all with safe defaults. */
export interface ObscuraWebOptions {
  readonly source: EndpointSource
  /** Search engines to try, in order. Default DuckDuckGo HTML, DuckDuckGo Lite, Bing. */
  readonly engines?: readonly EngineId[]
  /** Wait for a not-yet-ready server. Default 30 s. */
  readonly readyTimeoutMs?: number
  /** Per engine page budget. Default 20 s. */
  readonly pageTimeoutMs?: number
  /** Longest accepted query, in characters. Default 400. */
  readonly maxQueryChars?: number
  /** Most sources returned when the request sets no bound. Default 10; hard ceiling 25. */
  readonly defaultResults?: number
  /** Cache lifetime for a query. Default 5 min; 0 disables. */
  readonly cacheTtlMs?: number
  /** Concurrent pages. Default 3. */
  readonly concurrency?: number
  /** Longest page text returned by reading, in characters. Default 100 000 (as web-fetch-http). */
  readonly maxTextChars?: number
  /** Resolver override for tests. */
  readonly resolver?: Resolver
  readonly now?: () => number
}

const MAX_HTML_CHARS = 2_000_000
const MAX_SNIPPET_CHARS = 500
const MAX_TITLE_CHARS = 200
const RESULT_CEILING = 25

/** The shared engine behind both providers. */
export class ObscuraWeb {
  private readonly cache = new Map<string, { at: number; sources: WebSearchSource[] }>()
  private active = 0
  private readonly queue: (() => void)[] = []

  private readonly options: ObscuraWebOptions

  constructor(options: ObscuraWebOptions) {
    this.options = options
  }

  private async slot<T>(run: () => Promise<T>): Promise<T> {
    const limit = this.options.concurrency ?? 3
    if (this.active >= limit) await new Promise<void>((resolve) => { this.queue.push(resolve) })
    this.active += 1
    try {
      return await run()
    } finally {
      this.active -= 1
      this.queue.shift()?.()
    }
  }

  /**
   * Search the web.
   * @returns sources with title/url/snippet; `truncated` is left for the seam to set.
   * @throws {@link WebError}: `WEB_INVALID_REQUEST` for an empty query, `WEB_PROVIDER_UNAVAILABLE` when the engine
   * is not ready in time, `WEB_PROVIDER_ERROR` when every search engine failed.
   * @param request - search request from the model.
   * @param signal - aborts the work when signalled.
   */
  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const maxChars = this.options.maxQueryChars ?? 400
    const query = request.query.replace(/\s+/g, ' ').trim().slice(0, maxChars)
    if (query.length === 0) throw new WebError('the search query is empty', 'WEB_INVALID_REQUEST')
    const limit = Math.min(Math.max(1, Math.floor(request.maxResults ?? this.options.defaultResults ?? 10)), RESULT_CEILING)
    const now = (this.options.now ?? Date.now)()
    const ttl = this.options.cacheTtlMs ?? 300_000
    const cached = this.cache.get(query.toLowerCase())
    if (ttl > 0 && cached !== undefined && now - cached.at < ttl) {
      return { sources: cached.sources.slice(0, limit), truncated: false }
    }
    const endpoint = await this.options.source.whenReady(this.options.readyTimeoutMs ?? 30_000, signal)
    const failures: string[] = []
    for (const engine of this.options.engines ?? ['duckduckgo', 'duckduckgo-lite', 'bing'] as const) {
      try {
        const visit = await this.slot(() => visitPage(endpoint, searchUrl(engine, query), {
          expression: 'document.documentElement.outerHTML',
          timeoutMs: this.options.pageTimeoutMs ?? 20_000,
          ...signal === undefined ? {} : { signal },
        }))
        const parsed = PARSERS[engine](visit.value.slice(0, MAX_HTML_CHARS))
        const related = relatedTo(query, parsed.sources)
        if (related.length > 0) {
          const sources = related.map(clip)
          if (ttl > 0) {
            if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value as string)
            this.cache.set(query.toLowerCase(), { at: now, sources })
          }
          return { sources: sources.slice(0, limit), truncated: false }
        }
        failures.push(`${engine}: ${parsed.blocked
          ? 'served a bot challenge'
          : parsed.sources.length > 0 ? 'results unrelated to the query' : 'no results'}`)
      } catch (error: unknown) {
        if (error instanceof WebError && error.code === 'WEB_ABORTED') throw error
        failures.push(`${engine}: ${error instanceof Error ? error.message : String(error)}`)
        if (error instanceof WebError && error.message.includes('local Obscura server')) this.options.source.reportUnhealthy()
      }
    }
    throw new WebError(
      `Web search found nothing usable (${failures.join('; ')}). This can mean the query has no results or that the search engines are rate-limiting; try a differently worded query or retry shortly.`,
      'WEB_PROVIDER_ERROR',
    )
  }

  /**
   * Load a page in Obscura (JavaScript runs) and return its visible text.
   * @throws {@link WebError} `WEB_INVALID_URL` / `WEB_BLOCKED_URL` from the destination policy, or provider errors.
   * @param url - address to open.
   * @param signal - aborts the work when signalled.
   * @returns resolves with the page's address, status, visible text and whether it was cut.
   */
  async readPage(url: string, signal?: AbortSignal): Promise<{ url: string; status: number; text: string; truncated: boolean }> {
    const target = await assertPublicPageUrl(url, this.options.resolver)
    const endpoint = await this.options.source.whenReady(this.options.readyTimeoutMs ?? 30_000, signal)
    const visit = await this.slot(() => visitPage(endpoint, target.href, {
      expression: '(document.body ? document.body.innerText : document.documentElement.textContent) || ""',
      timeoutMs: (this.options.pageTimeoutMs ?? 20_000) + 10_000,
      ...signal === undefined ? {} : { signal },
    }))
    // Obscura re-validates every hop, but check where it ended up against the same policy.
    await assertPublicPageUrl(visit.url, this.options.resolver)
    const cap = this.options.maxTextChars ?? 100_000
    const truncated = visit.value.length > cap
    return {
      url: visit.url,
      status: visit.status === 0 ? 200 : visit.status,
      text: truncated ? visit.value.slice(0, cap) : visit.value,
      truncated,
    }
  }
}

/** Lower-case text without accents, so "música" and "musica" compare equal. */
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * Keep the results that mention at least one word of the query. A search page can
 * answer an automated client with results for something else, which the model
 * would otherwise take as real. A query without a word of three latin letters or
 * digits is not filtered.
 */
function relatedTo(query: string, sources: readonly WebSearchSource[]): readonly WebSearchSource[] {
  const words = plain(query).match(/[a-z0-9]{3,}/g)
  if (words === null) return sources
  return sources.filter((source) => {
    const text = plain(`${source.title ?? ''} ${source.snippet ?? ''} ${source.url}`)
    return words.some(word => text.includes(word))
  })
}

function clip(source: WebSearchSource): WebSearchSource {
  return {
    url: source.url,
    ...source.title === undefined ? {} : { title: source.title.slice(0, MAX_TITLE_CHARS) },
    ...source.snippet === undefined ? {} : { snippet: source.snippet.slice(0, MAX_SNIPPET_CHARS) },
  }
}

/** `ctx.web` search provider. Always `available()`: a search that arrives early waits for the engine. */
export class ObscuraSearchProvider implements WebSearchProvider {
  readonly id = OBSCURA_PROVIDER_ID
  private readonly web: ObscuraWeb

  constructor(web: ObscuraWeb) {
    this.web = web
  }
  available(): boolean { return true }
  search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    return this.web.search(request, signal)
  }
}

/** Opt-in `ctx.web` fetch provider returning rendered page text (kind `text`). */
export class ObscuraFetchProvider implements WebFetchProvider {
  readonly id = OBSCURA_PROVIDER_ID
  private readonly web: ObscuraWeb

  constructor(web: ObscuraWeb) {
    this.web = web
  }
  available(): boolean { return true }
  async fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
    const page = await this.web.readPage(request.url, signal)
    return { url: page.url, statusCode: page.status, body: { kind: 'text', content: page.text }, truncated: page.truncated }
  }
}
