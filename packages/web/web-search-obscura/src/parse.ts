/**
 * Pure result-page parsers: DuckDuckGo HTML, DuckDuckGo Lite, and Bing. Each takes the
 * page's serialized HTML and returns normalized sources, or reports that the engine served
 * a bot challenge instead of results. No network, no DOM: the markup is small and regular,
 * and the parsers are pinned by saved real pages in `tests/fixtures`.
 * @module @eddym06/traceagent-web-search-obscura/parse
 */

import type { WebSearchSource } from '@eddym06/traceagent-web'

/** The engines this package can read, in default fallback order. */
export type EngineId = 'duckduckgo' | 'duckduckgo-lite' | 'bing'

/** Parse outcome: sources, or a challenge/empty marker the caller turns into fallback. */
export interface ParsedPage {
  readonly sources: WebSearchSource[]
  /** The engine served an anti-bot interstitial rather than results. */
  readonly blocked: boolean
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '...', ndash: '-', mdash: '-', middot: '·',
}

/**
 * Decode the HTML entities that appear in result pages.
 * @param input - raw input to check.
 * @returns the decoded text.
 */
export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) return safeCodePoint(Number.parseInt(body.slice(2), 16), whole)
    if (body.startsWith('#')) return safeCodePoint(Number.parseInt(body.slice(1), 10), whole)
    return ENTITIES[body.toLowerCase()] ?? whole
  })
}

function safeCodePoint(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return fallback
  return String.fromCodePoint(code)
}

/**
 * Strip tags, decode entities, collapse whitespace.
 * @param html - page HTML to process.
 * @returns the element's visible text.
 */
export function textOf(html: string): string {
  // Inline emphasis tags vanish ("Node<b>.js</b>" stays one word); other tags become a space.
  const flattened = html.replace(/<\/?(?:b|i|em|strong|span|wbr|mark|u)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' ')
  return decodeEntities(flattened).replace(/\s+/g, ' ').trim()
}

/**
 * Resolve a result link to its destination. DuckDuckGo wraps every result in
 * `//duckduckgo.com/l/?uddg=<encoded url>`; other engines link directly. Returns undefined
 * for anything that is not an absolute http(s) URL after unwrapping (relative links,
 * `javascript:`, ad redirects).
 * @param href - result link as the page wrote it.
 * @returns the destination URL.
 */
export function resolveResultUrl(href: string): string | undefined {
  const raw = decodeEntities(href).trim()
  let url: URL
  try {
    url = new URL(raw.startsWith('//') ? `https:${raw}` : raw)
  } catch {
    return undefined
  }
  if (/(^|\.)duckduckgo\.com$/.test(url.hostname) && url.pathname === '/l/') {
    const target = url.searchParams.get('uddg')
    if (target === null) return undefined
    try {
      url = new URL(target)
    } catch {
      return undefined
    }
  }
  if (/(^|\.)bing\.com$/.test(url.hostname) && url.pathname.startsWith('/ck/')) {
    const encoded = url.searchParams.get('u')
    const decoded = encoded === null ? undefined : decodeBingTarget(encoded)
    if (decoded === undefined) return undefined
    url = new URL(decoded)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  return url.href
}

/** Bing wraps targets as `u=a1<base64url>`. */
function decodeBingTarget(value: string): string | undefined {
  if (!value.startsWith('a1')) return undefined
  try {
    const decoded = Buffer.from(value.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    return /^https?:\/\//.test(decoded) ? decoded : undefined
  } catch {
    return undefined
  }
}

function dedupe(sources: WebSearchSource[]): WebSearchSource[] {
  const seen = new Set<string>()
  const out: WebSearchSource[] = []
  for (const source of sources) {
    if (seen.has(source.url)) continue
    seen.add(source.url)
    out.push(source)
  }
  return out
}

function source(url: string, title: string, snippet: string): WebSearchSource {
  return {
    url,
    ...title.length > 0 ? { title } : {},
    ...snippet.length > 0 ? { snippet } : {},
  }
}

/**
 * DuckDuckGo `html.duckduckgo.com/html/` results.
 * @param html - page HTML to process.
 * @returns the parsed results.
 */
export function parseDuckDuckGoHtml(html: string): ParsedPage {
  const sources: WebSearchSource[] = []
  const blocks = html.split(/<div class="result results_links[^"]*"/).slice(1)
  for (const block of blocks) {
    if (/result--ad|result__badge--ad/.test(block.slice(0, 400))) continue
    const anchor = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(block)
      ?? /<a[^>]*href="([^"]*)"[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    if (anchor === null) continue
    const url = resolveResultUrl(anchor[1] ?? '')
    if (url === undefined) continue
    const snippet = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    sources.push(source(url, textOf(anchor[2] ?? ''), textOf(snippet?.[1] ?? '')))
  }
  const blocked = sources.length === 0 && /anomaly-modal|Unfortunately, bots use DuckDuckGo too|challenge-form|g-recaptcha/i.test(html)
  return { sources: dedupe(sources), blocked }
}

/**
 * DuckDuckGo `lite.duckduckgo.com/lite/` results (table layout).
 * @param html - page HTML to process.
 * @returns the parsed results.
 */
export function parseDuckDuckGoLite(html: string): ParsedPage {
  const sources: WebSearchSource[] = []
  const anchors = [...html.matchAll(/<a[^>]*class=['"]result-link['"][^>]*>/g)]
  anchors.forEach((match, index) => {
    const start = match.index
    const end = anchors[index + 1]?.index ?? html.length
    const chunk = html.slice(start, end)
    const href = /href="([^"]*)"/.exec(match[0])?.[1] ?? ''
    const url = resolveResultUrl(href)
    if (url === undefined) return
    const title = /<a[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/.exec(chunk)
    const snippet = /<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/.exec(chunk)
    sources.push(source(url, textOf(title?.[1] ?? ''), textOf(snippet?.[1] ?? '')))
  })
  const blocked = sources.length === 0 && /anomaly-modal|Unfortunately, bots use DuckDuckGo too|challenge-form|g-recaptcha/i.test(html)
  return { sources: dedupe(sources), blocked }
}

/**
 * Bing results (`li.b_algo`). Bing may answer an automated client with a page that claims
 * there are no results; that is reported as an empty, unblocked page and the caller moves on.
 * @param html - page HTML to process.
 * @returns the parsed results.
 */
export function parseBing(html: string): ParsedPage {
  const sources: WebSearchSource[] = []
  const blocks = html.split(/<li class="b_algo[^"]*"/).slice(1)
  for (const block of blocks) {
    const anchor = /<h2[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    if (anchor === null) continue
    const url = resolveResultUrl(anchor[1] ?? '')
    if (url === undefined) continue
    const snippet = /<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(block)
      ?? /<div class="b_caption[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/.exec(block)
    sources.push(source(url, textOf(anchor[2] ?? ''), textOf(snippet?.[1] ?? '')))
  }
  const blocked = sources.length === 0 && /captcha|unusual traffic|Verify you are human/i.test(html)
  return { sources: dedupe(sources), blocked }
}

/** Parser for each engine's page. */
export const PARSERS: Readonly<Record<EngineId, (html: string) => ParsedPage>> = {
  duckduckgo: parseDuckDuckGoHtml,
  'duckduckgo-lite': parseDuckDuckGoLite,
  bing: parseBing,
}

/**
 * Search-page URL for each engine; `query` is encoded here.
 * @param engine - search engine to use.
 * @param query - search terms.
 * @returns the search page URL.
 */
export function searchUrl(engine: EngineId, query: string): string {
  const q = encodeURIComponent(query).replace(/%20/g, '+')
  switch (engine) {
    case 'duckduckgo': return `https://html.duckduckgo.com/html/?q=${q}`
    case 'duckduckgo-lite': return `https://lite.duckduckgo.com/lite/?q=${q}`
    case 'bing': return `https://www.bing.com/search?q=${q}&setlang=en`
  }
}
