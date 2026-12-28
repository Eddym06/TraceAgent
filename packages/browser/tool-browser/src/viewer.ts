/**
 * The live view: HTTP routes on the app's own web server that serve the
 * viewer page, the rrweb player assets, and the event stream of one agent
 * session. The replayed page never runs code: rrweb rebuilds it inside an
 * iframe sandboxed with `allow-same-origin` only. The viewer itself gets a
 * locked-down CSP (no forms, popups, or navigation; connections to this origin).
 * @module @eddym06/traceagent-tool-browser/src/viewer
 */

import { timingSafeEqual } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { BrowserManager, UserInput } from './session.ts'
import { pickViewerLang, viewerPage } from './viewer-page.ts'
import type { BrowserStatus } from './contract.ts'
import { checkUrl } from './policy.ts'

/** URL prefix of every route this module owns. */
export const VIEWER_PREFIX = '/_ta/browser'

/** Request header that carries the live view's access token when one is configured. */
export const VIEWER_TOKEN_HEADER = 'x-ta-viewer-token'

/** Options for {@link createViewerHandler}. */
export interface ViewerOptions {
  /**
   * Secret every live-view request must carry in {@link VIEWER_TOKEN_HEADER}. The desktop app sets a
   * fresh one per launch and adds it when it forwards the app's own requests, so another program on
   * the machine cannot read or drive the agent's browser through the loopback port.
   */
  readonly token?: string
}

/** Asset names of the replay player's script and stylesheet under `<prefix>/assets/`. */
export const PLAYER_SCRIPT = 'replay-player.js'
/** File name of the replay player's style sheet. */
export const PLAYER_STYLE = 'replay-player.css'

let cachedPlayer: string | undefined
let cachedStyle: string | undefined

function distFile(name: string): string {
  const entry = createRequire(import.meta.url).resolve('rrweb')
  return readFileSync(join(dirname(entry), name), 'utf8')
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/**
 * A `Host` header that names an address rather than a domain, so DNS rebinding cannot reach this route.
 * @param host - Host header of the request.
 * @returns whether the header names an IP address or localhost.
 */
export function hostIsAddress(host: string | undefined): boolean {
  if (host === undefined) return false
  const name = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.split(':')[0] ?? ''
  return name === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(':')
}

/**
 * Whether a state-changing request comes from a page of this app rather than from another site.
 * @param req - incoming HTTP request.
 * @returns whether a state-changing request comes from a page of this app rather than from another site.
 */
export function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site']
  if (site !== undefined) return site === 'same-origin'
  const origin = req.headers.origin
  if (origin === undefined) return false
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

/**
 * Whether a request carries the configured live-view token.
 * @param req - the request.
 * @param token - the expected token; with none configured every request passes.
 * @returns true when no token is required or the header matches it.
 */
export function tokenMatches(req: IncomingMessage, token: string | undefined): boolean {
  if (token === undefined) return true
  const sent = req.headers[VIEWER_TOKEN_HEADER]
  if (typeof sent !== 'string') return false
  const expected = Buffer.from(token)
  const actual = Buffer.from(sent)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Read a small JSON request body; anything larger or malformed is no body. */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  let text = ''
  for await (const chunk of req) {
    text += String(chunk)
    if (text.length > 8192) return undefined
  }
  try {
    const value = JSON.parse(text) as unknown
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** A writer that answers a request with a JSON body and the given status. */
function replyJson(res: ServerResponse): (status: number, body: unknown) => void {
  return (status, body) => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(body))
  }
}

/**
 * Open an address in a session's browser on the user's behalf.
 * @param manager - the browser engine.
 * @param sessionId - the session whose browser navigates.
 * @param req - the request carrying `{ url }`.
 * @param res - answered with `{ ok }`, or `{ error }` and the reason's status.
 */
async function openForUser(manager: BrowserManager, sessionId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = replyJson(res)
  // Another site must not be able to steer the agent's browser through the user's session.
  if (!sameOrigin(req)) { reply(403, { error: 'cross-site request' }); return }
  const url = (await readJson(req))?.url
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) { reply(400, { error: 'an http(s) url is required' }); return }
  const blocked = checkUrl(url, manager.config)
  if (blocked !== undefined) { reply(400, { error: blocked }); return }
  try {
    const outcome = await manager.openForUser(sessionId, url)
    if (outcome === 'busy') reply(409, { error: 'the agent is using the browser' })
    else reply(200, { ok: true })
  } catch (error) {
    reply(502, { error: error instanceof Error ? error.message : String(error) })
  }
}

const finite = (value: unknown, limit: number): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit

/**
 * Check a request body from the viewer against {@link UserInput}; anything else is refused.
 * @param body - the parsed JSON.
 * @returns the input, or `undefined` when it is not one the viewer sends.
 */
export function parseUserInput(body: Record<string, unknown> | undefined): UserInput | undefined {
  if (body === undefined) return undefined
  const { kind } = body
  if (kind === 'click' && finite(body.x, 20_000) && finite(body.y, 20_000)) {
    const button = body.button === 'right' || body.button === 'middle' ? body.button : 'left'
    const clicks = body.clicks === 2 ? 2 : 1
    return { kind, x: body.x, y: body.y, button, clicks }
  }
  if (kind === 'scroll' && finite(body.x, 20_000) && finite(body.y, 20_000) && finite(body.dx, 20_000) && finite(body.dy, 20_000)) {
    return { kind, x: body.x, y: body.y, dx: body.dx, dy: body.dy }
  }
  if (kind === 'type' && typeof body.text === 'string' && body.text.length > 0 && body.text.length <= 2000) return { kind, text: body.text }
  if (kind === 'press' && typeof body.key === 'string' && /^(?:(?:Control|Alt|Meta|Shift)\+)*[A-Za-z0-9]{1,20}$/u.test(body.key)) return { kind, key: body.key }
  return undefined
}

/**
 * Pass what the user did in the viewer to the session's browser, or take/return the browser for them.
 * @param manager - the browser engine.
 * @param sessionId - the session whose browser is driven.
 * @param what - `'input'` for one click/scroll/typing/key, `'control'` for `{ on }`.
 * @param req - the request.
 * @param res - answered with `{ ok }`, or `{ error }` and the reason's status.
 */
async function driveForUser(manager: BrowserManager, sessionId: string, what: 'input' | 'control', req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = replyJson(res)
  // Another site must not be able to drive the agent's browser through the user's session.
  if (!sameOrigin(req)) { reply(403, { error: 'cross-site request' }); return }
  const body = await readJson(req)
  if (what === 'control') {
    if (typeof body?.on !== 'boolean') { reply(400, { error: '{ on: boolean } is required' }); return }
    if (manager.setUserControl(sessionId, body.on)) reply(200, { ok: true })
    else reply(404, { error: 'no browser is open for this session' })
    return
  }
  const input = parseUserInput(body)
  if (input === undefined) { reply(400, { error: 'not an input the viewer sends' }); return }
  await replyWithOutcome(reply, () => manager.userInput(sessionId, input))
}

/**
 * Run a user action against the session's browser and map its outcome to an HTTP reply.
 * @param reply - JSON reply writer for the current response.
 * @param act - The browser action; resolves to `'none'`, `'busy'`, or another success value.
 */
async function replyWithOutcome(reply: ReturnType<typeof replyJson>, act: () => Promise<'none' | 'busy' | 'done'>): Promise<void> {
  try {
    const outcome = await act()
    if (outcome === 'none') reply(404, { error: 'no browser is open for this session' })
    else if (outcome === 'busy') reply(409, { error: 'the agent is using the browser' })
    else reply(200, { ok: true })
  } catch (error) {
    reply(502, { error: error instanceof Error ? error.message : String(error) })
  }
}

async function navForUser(manager: BrowserManager, sessionId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = replyJson(res)
  if (!sameOrigin(req)) { reply(403, { error: 'cross-site request' }); return }
  const action = (await readJson(req))?.action
  if (action !== 'back' && action !== 'forward' && action !== 'reload') {
    reply(400, { error: 'action must be back, forward, or reload' })
    return
  }
  await replyWithOutcome(reply, () => manager.navigateAction(sessionId, action))
}

async function soundForUser(manager: BrowserManager, sessionId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = replyJson(res)
  if (!sameOrigin(req)) { reply(403, { error: 'cross-site request' }); return }
  const muted = (await readJson(req))?.muted
  if (typeof muted !== 'boolean') {
    reply(400, { error: '{ muted: boolean } is required' })
    return
  }
  await replyWithOutcome(reply, () => manager.setMuted(sessionId, muted))
}

async function inspectForUser(manager: BrowserManager, sessionId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = replyJson(res)
  if (!sameOrigin(req)) { reply(403, { error: 'cross-site request' }); return }
  const body = await readJson(req)
  if (body === undefined || !finite(body.x, 20_000) || !finite(body.y, 20_000)) {
    reply(400, { error: 'finite x and y coordinates are required' })
    return
  }
  try {
    const outcome = await manager.inspectAt(sessionId, body.x, body.y)
    if (outcome === 'none') reply(404, { error: 'no browser is open for this session' })
    else if (outcome === 'busy') reply(409, { error: 'the agent is using the browser' })
    else reply(200, outcome)
  } catch (error) {
    reply(502, { error: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * Build the route handler for {@link VIEWER_PREFIX}.
 * @param manager - the browser engine whose sessions are shown.
 * @param options - optional access token every request must carry.
 * @returns a handler for the web server's prefix route.
 */
export function createViewerHandler(
  manager: BrowserManager,
  options: ViewerOptions = {},
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const empty: BrowserStatus = {
    open: false, activeTabId: undefined, tabs: [], actions: [],
    viewport: { width: manager.config.viewport?.width ?? 1280, height: manager.config.viewport?.height ?? 800 },
  }

  return async (req, res) => {
    if (!hostIsAddress(req.headers.host)) { res.statusCode = 421; res.end('misdirected request'); return }
    if (!tokenMatches(req, options.token)) { res.statusCode = 401; res.end('unauthorized'); return }
    const url = new URL(String(req.url), 'http://localhost')
    const rest = url.pathname.slice(VIEWER_PREFIX.length).replace(/^\/+/, '').split('/')
    if (req.method === 'POST' && rest[0] === 's' && rest[1] !== undefined && rest[2] === 'open') {
      await openForUser(manager, decodeURIComponent(rest[1]), req, res)
      return
    }
    if (req.method === 'POST' && rest[0] === 's' && rest[1] !== undefined && (rest[2] === 'input' || rest[2] === 'control')) {
      await driveForUser(manager, decodeURIComponent(rest[1]), rest[2], req, res)
      return
    }
    if (req.method === 'POST' && rest[0] === 's' && rest[1] !== undefined && rest[2] === 'nav') {
      await navForUser(manager, decodeURIComponent(rest[1]), req, res)
      return
    }
    if (req.method === 'POST' && rest[0] === 's' && rest[1] !== undefined && rest[2] === 'sound') {
      await soundForUser(manager, decodeURIComponent(rest[1]), req, res)
      return
    }
    if (req.method === 'POST' && rest[0] === 's' && rest[1] !== undefined && rest[2] === 'inspect') {
      await inspectForUser(manager, decodeURIComponent(rest[1]), req, res)
      return
    }
    if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('allow', 'GET'); res.end(); return }

    // The player is served under a neutral name: privacy block lists (EasyPrivacy's `/rrweb.js` rule,
    // which Ghostery and others apply) drop a request for the library's own file name, and the viewer
    // then shows nothing.
    // Which browser the agent drives, for the Settings page. Nothing here depends on a session.
    if (rest[0] === 'open') { replyJson(res)(200, { sessions: [...manager.sessions.keys()] }); return }
    if (rest[0] === 'engine') { replyJson(res)(200, manager.engine() ?? null); return }
    if (rest[0] === 'assets' && rest[1] === PLAYER_SCRIPT) {
      cachedPlayer ??= distFile('rrweb.umd.min.cjs')
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.setHeader('cache-control', 'public, max-age=3600')
      res.end(cachedPlayer)
      return
    }
    if (rest[0] === 'assets' && rest[1] === PLAYER_STYLE) {
      cachedStyle ??= distFile('style.min.css')
      res.setHeader('content-type', 'text/css; charset=utf-8')
      res.setHeader('cache-control', 'public, max-age=3600')
      res.end(cachedStyle)
      return
    }
    if (rest[0] !== 's' || rest[1] === undefined || rest[2] === undefined) { json(res, 404, { error: 'not found' }); return }

    const sessionId = decodeURIComponent(rest[1])
    const action = rest[2]
    const session = manager.peek(sessionId)
    // A closed browser still has something to show: its last page and the way there.
    const ended = session === undefined ? manager.ended(sessionId) : undefined

    if (action === 'viewer') {
      res.statusCode = 200
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.setHeader('content-security-policy', [
        'sandbox allow-scripts allow-same-origin',
        "default-src 'none'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' *",
        'img-src * data: blob:',
        'font-src * data:',
        'media-src * data: blob:',
        "connect-src 'self'",
        'frame-src about: data: blob:',
        "frame-ancestors 'self'",
      ].join('; '))
      res.end(viewerPage({
        base: `${VIEWER_PREFIX}/s/${encodeURIComponent(sessionId)}`,
        assets: `${VIEWER_PREFIX}/assets`,
        playerScript: PLAYER_SCRIPT,
        playerStyle: PLAYER_STYLE,
        lang: pickViewerLang(url.searchParams.get('lang'), req.headers['accept-language']),
        theme: url.searchParams.get('theme') === 'light' ? 'light' : url.searchParams.get('theme') === 'dark' ? 'dark' : 'auto',
      }))
      return
    }
    if (action === 'status') { json(res, 200, session?.status() ?? ended?.status ?? empty); return }
    if (action !== 'events' && action !== 'history') { json(res, 404, { error: 'not found' }); return }
    const tabId = url.searchParams.get('tab') ?? ''
    const log = session !== undefined
      ? (tabId === '' ? session.active : session.tabs.get(tabId))?.log
      : ended?.logs.get(tabId === '' ? ended.status.activeTabId ?? '' : tabId)
    const nothing = { tabId, events: [], next: 0, reset: false }
    if (action === 'history') { json(res, 200, log?.history() ?? nothing); return }
    const since = Math.max(0, Number(url.searchParams.get('since') ?? '0') || 0)
    const wait = Math.min(28_000, Math.max(0, Number(url.searchParams.get('wait') ?? '0') || 0))
    const controller = new AbortController()
    res.on('close', () => { controller.abort() })
    if (log === undefined) {
      // No browser yet is an ordinary state, not an error. Hold the request
      // briefly so the viewer's poll does not spin; its status poll notices
      // the browser opening and restarts the stream.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(wait, 1500))
        controller.signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
      json(res, 200, nothing)
      return
    }
    json(res, 200, await log.pull(since, wait, controller.signal))
  }
}
