import { afterEach, describe, expect, it } from 'vitest'
import { createWebConnectionRpc, type RpcFetch } from '../src/client/rpc.ts'

const globals = globalThis as { traceagentDesktop?: unknown }

afterEach(() => { delete globals.traceagentDesktop })

/** A transport whose calls stay open until their signal aborts. */
function hangingTransport(): { send: RpcFetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = []
  const send: RpcFetch = (input, init) => {
    calls.push({ url: input.pathname, init })
    if (input.pathname === '/_ta/cancel') return Promise.resolve(new Response(null, { status: 204 }))
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) }, { once: true })
    })
  }
  return { send, calls }
}

describe('aborting a unary call', () => {
  it('names the call to the desktop application and tells it when the page gives up', async () => {
    globals.traceagentDesktop = { protocolVersion: 1 }
    const { send, calls } = hangingTransport()
    const abort = new AbortController()
    const call = createWebConnectionRpc(send).call('/api', 'directoryPicker/pick', {}, abort.signal)
    abort.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    const [first, cancel] = calls
    const rpcId = (first?.init.headers as Record<string, string>)['x-ta-rpc-id']
    expect(rpcId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(cancel?.url).toBe('/_ta/cancel')
    expect(cancel?.init.body).toBe(rpcId)
    expect(JSON.parse(first?.init.body as string)).toMatchObject({ rpcId })
  })

  it('sends nothing extra outside the desktop application', async () => {
    const { send, calls } = hangingTransport()
    const abort = new AbortController()
    const call = createWebConnectionRpc(send).call('/api', 'directoryPicker/pick', {}, abort.signal)
    abort.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls.map(entry => entry.url)).toEqual(['/api/directoryPicker/pick'])
    expect(calls[0]?.init.headers).toEqual({ 'content-type': 'application/json' })
  })

  it('does not cancel a call that already finished', async () => {
    globals.traceagentDesktop = { protocolVersion: 1 }
    const calls: string[] = []
    const send: RpcFetch = (input, init) => {
      calls.push(input.pathname)
      const { rpcId } = JSON.parse(init.body as string) as { rpcId: string }
      return Promise.resolve(Response.json({ type: 'server-response', rpcId, result: { ok: true, value: 1 } }))
    }
    const abort = new AbortController()
    await createWebConnectionRpc(send).call('/api', 'directoryPicker/pick', {}, abort.signal)
    abort.abort()
    expect(calls).toEqual(['/api/directoryPicker/pick'])
  })
})
