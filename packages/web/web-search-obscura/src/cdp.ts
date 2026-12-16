/**
 * A deliberately tiny Chrome DevTools Protocol client for one Obscura connection: open a
 * page target, navigate, wait for load, evaluate one expression, close. It uses Node's
 * built-in `WebSocket` (undici), which accepts request headers, so the per-process bearer
 * token is sent in `Authorization` and never appears in a URL.
 * @module @eddym06/traceagent-web-search-obscura/cdp
 */

import { WebError } from '@eddym06/traceagent-web'

/** How to reach one running Obscura. */
export interface ObscuraEndpoint {
  /** Loopback host the server bound. */
  readonly host: string
  readonly port: number
  /** Bearer token the server was started with. */
  readonly token: string
}

/** What one page visit returns. */
export interface PageVisit {
  /** `location.href` after load (post-redirect). */
  readonly url: string
  /** HTTP status of the main document response, 0 when unknown. */
  readonly status: number
  /** Value of the evaluated expression, always a string. */
  readonly value: string
}

interface CdpMessage {
  id?: number
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
  sessionId?: string
}

/** Options for {@link visitPage}. */
export interface VisitOptions {
  /** JavaScript expression evaluated in the page after load; must produce a string. */
  readonly expression: string
  /** Time allowed for connect + navigate + load + evaluate. */
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

/**
 * Open a fresh page, load `url`, evaluate `expression`, and always close the page and
 * connection. One connection per visit keeps pages isolated (Obscura runs each CDP
 * connection on its own thread with its own V8 isolates).
 * @param endpoint - the loopback server and its token.
 * @param url - the page to load.
 * @param options - expression, timeout, cancellation.
 * @returns the final URL, main-document status, and the evaluated string.
 * @throws {@link WebError} `WEB_PROVIDER_ERROR` on transport/navigation failure, `WEB_TIMEOUT` on timeout, `WEB_ABORTED` on cancellation.
 */
export async function visitPage(endpoint: ObscuraEndpoint, url: string, options: VisitOptions): Promise<PageVisit> {
  if (options.signal?.aborted === true) throw new WebError('web request aborted', 'WEB_ABORTED')
  const socket = new WebSocket(`ws://${endpoint.host}:${String(endpoint.port)}/devtools/browser`, {
    headers: { Authorization: `Bearer ${endpoint.token}` },
  } as unknown as string[])
  let nextId = 0
  const pending = new Map<number, { resolve: (m: CdpMessage) => void; reject: (e: Error) => void }>()
  const listeners = new Set<(m: CdpMessage) => void>()
  let finish: ((error: WebError) => void) | undefined

  const fail = (error: WebError): void => {
    for (const entry of pending.values()) entry.reject(error)
    pending.clear()
    finish?.(error)
  }
  socket.addEventListener('message', (event: MessageEvent) => {
    let message: CdpMessage
    try {
      message = JSON.parse(String(event.data)) as CdpMessage
    } catch {
      return
    }
    if (message.id !== undefined && pending.has(message.id)) {
      const entry = pending.get(message.id)
      pending.delete(message.id)
      entry?.resolve(message)
    } else {
      for (const listener of listeners) listener(message)
    }
  })
  socket.addEventListener('close', () => { fail(new WebError('Obscura closed the connection', 'WEB_PROVIDER_ERROR')) })
  socket.addEventListener('error', () => { fail(new WebError('could not talk to the local Obscura server', 'WEB_PROVIDER_ERROR')) })

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<CdpMessage> =>
    new Promise((resolve, reject) => {
      nextId += 1
      pending.set(nextId, { resolve, reject })
      socket.send(JSON.stringify({ id: nextId, method, params, ...sessionId === undefined ? {} : { sessionId } }))
    })
  const call = async (method: string, params: Record<string, unknown>, sessionId?: string): Promise<Record<string, unknown>> => {
    const reply = await send(method, params, sessionId)
    if (reply.error !== undefined) {
      throw new WebError(`Obscura ${method} failed: ${reply.error.message ?? 'unknown error'}`, 'WEB_PROVIDER_ERROR')
    }
    return reply.result ?? {}
  }

  const body = async (): Promise<PageVisit> => {
    await new Promise<void>((resolve, reject) => {
      if (socket.readyState === WebSocket.OPEN) { resolve(); return }
      socket.addEventListener('open', () => { resolve() }, { once: true })
      socket.addEventListener('error', () => { reject(new WebError('could not connect to the local Obscura server', 'WEB_PROVIDER_ERROR')) }, { once: true })
    })
    const created = await call('Target.createTarget', { url: 'about:blank' })
    const targetId = String(created.targetId)
    try {
      const attached = await call('Target.attachToTarget', { targetId, flatten: true })
      const sessionId = String(attached.sessionId)
      let status = 0
      let loaded: () => void = () => undefined
      const loadedPromise = new Promise<void>((resolve) => { loaded = resolve })
      const listener = (message: CdpMessage): void => {
        if (message.sessionId !== sessionId) return
        if (message.method === 'Page.loadEventFired') loaded()
        if (message.method === 'Network.responseReceived' && status === 0) {
          const params = message.params as { type?: string; response?: { status?: number } } | undefined
          if (params?.type === 'Document' && typeof params.response?.status === 'number') status = params.response.status
        }
      }
      listeners.add(listener)
      const navigated = await call('Page.navigate', { url }, sessionId)
      if (typeof navigated.errorText === 'string' && navigated.errorText.length > 0) {
        throw new WebError(`Obscura could not load the page: ${navigated.errorText}`, 'WEB_PROVIDER_ERROR')
      }
      await loadedPromise
      const evaluated = await call('Runtime.evaluate', { expression: options.expression, returnByValue: true }, sessionId)
      const exception = evaluated.exceptionDetails as { text?: string } | undefined
      if (exception !== undefined) throw new WebError(`page script failed: ${exception.text ?? 'exception'}`, 'WEB_PROVIDER_ERROR')
      const value = (evaluated.result as { value?: unknown } | undefined)?.value
      const here = await call('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, sessionId)
      return {
        url: typeof (here.result as { value?: unknown } | undefined)?.value === 'string'
          ? (here.result as { value: string }).value
          : url,
        status,
        value: typeof value === 'string' ? value : '',
      }
    } finally {
      // Best effort: the socket is closed right after, which also ends the target.
      void send('Target.closeTarget', { targetId }).catch(() => undefined)
    }
  }

  let timer: NodeJS.Timeout | undefined
  let onAbort: (() => void) | undefined
  const guard = new Promise<never>((_, reject) => {
    finish = reject
    timer = setTimeout(() => { reject(new WebError(`Obscura did not finish within ${String(options.timeoutMs)} ms`, 'WEB_TIMEOUT')) }, options.timeoutMs)
    onAbort = () => { reject(new WebError('web request aborted', 'WEB_ABORTED')) }
    options.signal?.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([body(), guard])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onAbort !== undefined) options.signal?.removeEventListener('abort', onAbort)
    guard.catch(() => undefined)
    try { socket.close() } catch { /* already closed */ }
  }
}

/**
 * Probe `/json/version` with the bearer token; true when the server answers 200.
 * @param endpoint - DevTools endpoint to probe.
 * @param timeoutMs - longest time to wait, in milliseconds.
 * @returns resolves `true` when the endpoint answers.
 */
export async function probe(endpoint: ObscuraEndpoint, timeoutMs = 2000): Promise<boolean> {
  try {
    const response = await fetch(`http://${endpoint.host}:${String(endpoint.port)}/json/version`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
    await response.arrayBuffer()
    return response.ok
  } catch {
    return false
  }
}
