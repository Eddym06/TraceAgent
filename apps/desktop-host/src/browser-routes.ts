/**
 * Forwarding of the agent browser's live-view routes from the desktop byte pipes
 * to the host's loopback web server, where `tool-browser` registers them.
 * @module @eddym06/traceagent-desktop-host/browser-routes
 */

/** Origin of every page Electron loads through its application protocol. */
const DESKTOP_APP_ORIGIN = 'traceagent-app://app'
/** URL prefix of the live-view routes `tool-browser` owns. */
const BROWSER_VIEWER_PREFIX = '/_ta/browser'
/** Header `tool-browser` checks for the per-launch live-view token. */
const VIEWER_TOKEN_HEADER = 'x-ta-viewer-token'
/** Headers that describe the original connection; `fetch` supplies its own. */
const CONNECTION_HEADERS = ['host', 'connection', 'content-length', 'accept-encoding'] as const

/**
 * Whether a request path belongs to the agent browser's live view.
 * @param pathname - URL pathname of the application request.
 * @returns true for the prefix itself and anything below it.
 */
export function isBrowserViewerPath(pathname: string): boolean {
  return pathname === BROWSER_VIEWER_PREFIX || pathname.startsWith(`${BROWSER_VIEWER_PREFIX}/`)
}

/**
 * Send one live-view request to the loopback web server and return its response.
 * The application's own origin is rewritten to the loopback origin so the
 * routes' same-origin check accepts it; any other origin is forwarded unchanged
 * and stays refused.
 * @param request - request received from the Electron application protocol.
 * @param port - listening port of the host's loopback web server.
 * @param token - per-launch live-view token; replaces any value the page sent.
 * @returns the web server's response with its body still streaming.
 */
export async function forwardBrowserViewer(request: Request, port: number, token: string): Promise<Response> {
  const source = new URL(request.url)
  const target = `http://127.0.0.1:${String(port)}`
  const headers = new Headers(request.headers)
  for (const name of CONNECTION_HEADERS) headers.delete(name)
  headers.set('accept-encoding', 'identity')
  headers.set(VIEWER_TOKEN_HEADER, token)
  const origin = headers.get('origin')
  const isAppUrl = `${source.protocol}//${source.host}` === DESKTOP_APP_ORIGIN
  if (
    origin === DESKTOP_APP_ORIGIN
    || (origin === null && headers.get('sec-fetch-site') === null && isAppUrl)
  ) {
    headers.set('origin', target)
  }
  const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer()
  return await fetch(`${target}${source.pathname}${source.search}`, {
    method: request.method,
    headers,
    body,
    redirect: 'manual',
    signal: request.signal,
  })
}
