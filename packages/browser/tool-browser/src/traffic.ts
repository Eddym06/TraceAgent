/**
 * Bounded, redacted records of what the current page logged and requested.
 *
 * The buffers exist so the model can ask "what failed?" without a screenshot
 * or a raw DevTools session: entries are capped, numbered, and only leave the
 * process when a tool asks for them, so an idle page costs nothing.
 * @module @eddym06/traceagent-tool-browser/src/traffic
 */

import type { Request, Response } from 'playwright-core'

/** Most console messages one tab keeps. */
export const CONSOLE_CAP = 200
/** Most network entries one tab keeps. */
export const NETWORK_CAP = 200
/** Longest console message kept, in characters. */
export const CONSOLE_TEXT_MAX = 500
/** Longest response body a `body: n` request returns, in characters. */
export const BODY_MAX = 8_192
/** Longest URL kept in an entry, in characters. */
const URL_MAX = 300

/** Query parameters whose values never leave the process. */
const SECRET_PARAM = new RegExp(`^(?:${[
  'token', 'access[_-]?token', 'refresh[_-]?token', 'id[_-]?token', 'api[_-]?key', 'apikey', 'key',
  'secret', 'client[_-]?secret', 'sig', 'signature', 'password', 'passwd', 'pwd', 'auth', 'code',
].join('|')})$`, 'iu')

/** Headers whose values never leave the process. */
const SECRET_HEADER = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token)$/iu

/** Placeholder written where a secret was removed. */
export const REDACTED = '<redacted>'

/**
 * One console message as the tab recorded it.
 */
export interface ConsoleEntry {
  /** Console level: log, info, warning, error or debug. */
  readonly level: string
  /** Message text, clipped to {@link CONSOLE_TEXT_MAX}. */
  readonly text: string
  /** Page that logged it. */
  readonly url?: string
  /** Source line reported by the browser, when known. */
  readonly line?: number
}

/** One request, its outcome, and the response handle used to read a body. */
export interface NetworkEntry {
  readonly method: string
  /** Redacted address. */
  readonly url: string
  /** Playwright resource type: document, script, xhr, fetch, image, ... */
  readonly type: string
  /** Final status code; absent while the request is in flight or after a failure. */
  status?: number
  /** Playwright failure text, for a request that never got a response. */
  failure?: string
  /** Wall-clock duration from request start to response or failure. */
  durationMs?: number
  /** Declared or measured body size, when known. */
  bytes?: number
  /** Response handle kept for a later body read; never serialized to the model. */
  response?: Response
}

/** Entries numbered monotonically, so a number survives newer traffic. */
export class TrafficRing<T> {
  private items: T[] = []
  private next = 1

  /** @param cap - most entries kept; the oldest are dropped first. */
  constructor(readonly cap: number) {}

  /**
   * Append one entry.
   * @param value - entry to keep.
   * @returns its stable number.
   */
  push(value: T): number {
    const n = this.next
    this.next += 1
    this.items.push(value)
    if (this.items.length > this.cap) this.items.shift()
    return n
  }

  /**
   * List the entries still kept in the ring.
   * @returns kept entries with their stable numbers, oldest first.
   */
  entries(): Array<{ readonly n: number; readonly value: T }> {
    const first = this.next - this.items.length
    return this.items.map((value, index) => ({ n: first + index, value }))
  }

  /**
   * Read one kept entry.
   * @param n - stable number returned by {@link TrafficRing.push}.
   * @returns the entry, or undefined when it was dropped or never existed.
   */
  at(n: number): T | undefined {
    const index = n - (this.next - this.items.length)
    return index >= 0 && index < this.items.length ? this.items[index] : undefined
  }

  /** Drop every kept entry; numbering keeps increasing. */
  clear(): void {
    this.items = []
  }
}

/** Per-tab buffers plus the listeners that fill them. */
export class TabTraffic {
  /** Console messages, oldest first. */
  readonly console: TrafficRing<ConsoleEntry> = new TrafficRing<ConsoleEntry>(CONSOLE_CAP)
  /** Requests, oldest first. */
  readonly network: TrafficRing<NetworkEntry> = new TrafficRing<NetworkEntry>(NETWORK_CAP)
  private readonly started = new Map<Request, { entry: NetworkEntry; at: number }>()
  private unread = 0

  /**
   * Record one console message.
   * @param level - console level reported by the browser.
   * @param text - message text.
   * @param location - reporting URL and line, when known.
   */
  log(level: string, text: string, location?: { url: string; line: number }): void {
    this.console.push({
      level,
      text: clip(text, CONSOLE_TEXT_MAX),
      ...location === undefined || location.url === '' ? {} : { url: redactUrl(location.url) },
      ...location === undefined ? {} : { line: location.line },
    })
    if (level === 'error' || level === 'warning') this.unread += 1
  }

  /**
   * Count the console problems the agent has not seen yet.
   * @returns console errors and warnings recorded since the last read.
   */
  unreadProblems(): number {
    return this.unread
  }

  /** Mark the kept console entries as read, so a view stops pointing at them. */
  consoleRead(): void {
    this.unread = 0
  }

  /** Empty the console buffer and its unread count. */
  clearConsole(): void {
    this.console.clear()
    this.unread = 0
  }

  /**
   * Record a request that is starting.
   * @param request - Playwright request handle.
   */
  begin(request: Request): void {
    const entry: NetworkEntry = {
      method: request.method(),
      url: redactUrl(request.url()),
      type: request.resourceType(),
    }
    const n = this.network.push(entry)
    this.started.set(request, { entry, at: Date.now() })
    // The map is keyed by handle, and dropped entries must not pin responses.
    const oldest = this.network.at(this.network.entries()[0]?.n ?? n)
    if (oldest === undefined) this.started.delete(request)
  }

  /**
   * Record a response for a request that started.
   * @param response - Playwright response handle.
   */
  settle(response: Response): void {
    const request = response.request()
    const pending = this.started.get(request)
    if (pending === undefined) return
    this.started.delete(request)
    pending.entry.status = response.status()
    pending.entry.durationMs = Date.now() - pending.at
    pending.entry.response = response
    const length = Number(response.headers()['content-length'])
    if (Number.isFinite(length) && length > 0) pending.entry.bytes = length
  }

  /**
   * Record a request that never got a response.
   * @param request - Playwright request handle.
   * @param failure - failure text reported by Playwright.
   */
  fail(request: Request, failure: string): void {
    const pending = this.started.get(request)
    if (pending === undefined) return
    this.started.delete(request)
    pending.entry.failure = failure === '' ? 'request failed' : failure
    pending.entry.durationMs = Date.now() - pending.at
  }
}

/**
 * Turn one uncaught page exception into a console entry.
 *
 * Chromium reports an exception through `pageerror`, not through
 * `consoleAPICalled`, so this is the only way the exception reaches
 * `browser_console`; the first stack frame names the script and line.
 * @param error - error reported by the page.
 * @returns the console level and text to keep.
 */
export function pageErrorEntry(error: Error): { level: string; text: string } {
  const frame = (error.stack ?? '').split('\n').find(line => /^\s+at /u.test(line))
  const where = frame === undefined ? '' : ` ${frame.trim().replace(/^at /u, '')}`
  return { level: 'error', text: `Uncaught ${error.name}: ${error.message}${where}` }
}

/**
 * Remove credentials from an address before it reaches the model.
 * @param value - absolute URL.
 * @returns the URL with secret query values and userinfo replaced.
 */
export function redactUrl(value: string): string {
  const clipped = value.length > URL_MAX ? `${value.slice(0, URL_MAX)}…` : value
  try {
    const url = new URL(clipped)
    if (url.username !== '' || url.password !== '') {
      url.username = ''
      url.password = ''
    }
    let touched = false
    for (const [key] of [...url.searchParams]) {
      if (SECRET_PARAM.test(key)) {
        url.searchParams.set(key, REDACTED)
        touched = true
      }
    }
    return touched ? url.toString() : clipped
  } catch {
    // A malformed address still gets its query values masked.
    return clipped.replace(/([?&](?:token|key|secret|sig|signature|password|auth)=)[^&#]*/giu, `$1${REDACTED}`)
  }
}

/**
 * Redact a header map, keeping the names so the shape of a request is visible.
 * @param headers - response or request headers.
 * @returns the same names with secret values replaced.
 */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    out[name] = SECRET_HEADER.test(name) ? REDACTED : clip(value, 300)
  }
  return out
}

/**
 * Shorten one value for display.
 * @param value - text to shorten.
 * @param max - character budget.
 * @returns the value, or its head plus a marker naming the dropped count.
 */
export function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}… (${String(value.length - max)} more chars)`
}

/**
 * Whether a response body can be shown as text.
 * @param contentType - response content-type header.
 * @returns true for JSON, text, XML, JavaScript and form payloads.
 */
export function isTextual(contentType: string | undefined): boolean {
  if (contentType === undefined) return false
  return /^(?:text\/|application\/(?:json|xml|javascript|ecmascript|x-www-form-urlencoded|graphql|ld\+json))/iu.test(contentType)
}

/**
 * One line of bytes for a table.
 * @param bytes - size in bytes.
 * @returns a compact unit, or a dash when unknown.
 */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '-'
  if (bytes < 1024) return `${String(bytes)}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

/**
 * Render the console listing.
 * @param entries - kept entries with their numbers.
 * @param limit - how many of the newest entries to show.
 * @returns one line per message, or an explanatory line when there are none.
 */
export function formatConsole(
  entries: ReadonlyArray<{ readonly n: number; readonly value: ConsoleEntry }>,
  limit: number,
): string {
  const shown = entries.slice(-limit)
  if (shown.length === 0) return 'The console is empty. Load or interact with the page, then read it again.'
  const lines = shown.map(({ n, value }) => {
    const where = value.url === undefined ? '' : ` (${value.url}${value.line === undefined ? '' : `:${String(value.line)}`})`
    return `${String(n)}. [${value.level}] ${value.text}${where}`
  })
  const dropped = entries.length - shown.length
  return `${dropped > 0 ? `${String(dropped)} older message(s) not shown; read again or raise limit.\n` : ''}${lines.join('\n')}`
}

/**
 * Render the request listing.
 * @param entries - kept entries with their numbers.
 * @param limit - how many of the newest entries to show.
 * @returns one line per request, or an explanatory line when there are none.
 */
export function formatNetwork(
  entries: ReadonlyArray<{ readonly n: number; readonly value: NetworkEntry }>,
  limit: number,
): string {
  const shown = entries.slice(-limit)
  if (shown.length === 0) return 'This page has made no requests yet. Load or interact with the page, then read it again.'
  const lines = shown.map(({ n, value }) => {
    const status = value.failure !== undefined ? 'FAILED' : value.status === undefined ? 'pending' : String(value.status)
    const took = value.durationMs === undefined ? '-' : `${String(value.durationMs)}ms`
    const size = formatBytes(value.bytes)
    const tail = value.failure === undefined ? '' : ` ${value.failure}`
    return `${String(n)}. ${status} ${value.method} ${value.type} ${took} ${size} ${value.url}${tail}`
  })
  const dropped = entries.length - shown.length
  return `${dropped > 0 ? `${String(dropped)} older request(s) not shown; read again or raise limit.\n` : ''}${lines.join('\n')}`
}

/**
 * Read one response body as text for the model.
 * @param entry - network entry chosen by number.
 * @returns the clipped body, or an explanation when it cannot be read.
 */
export async function readBody(entry: NetworkEntry): Promise<string> {
  const response = entry.response
  if (entry.failure !== undefined) return `Request ${entry.method} ${entry.url} failed: ${entry.failure}`
  if (response === undefined) return `Request ${entry.method} ${entry.url} has no response body (still in flight or a navigation was cancelled).`
  const contentType = response.headers()['content-type']
  if (!isTextual(contentType)) {
    return `No text body: content-type is ${contentType ?? 'unknown'}. Use browser_screenshot or browser_eval for binary payloads.`
  }
  let body: Buffer
  try {
    body = await response.body()
  } catch (error) {
    return `The body is no longer available (${error instanceof Error ? error.message.split('\n')[0] : String(error)}). Read it right after the request, before navigating away.`
  }
  return clip(body.toString('utf8'), BODY_MAX)
}
