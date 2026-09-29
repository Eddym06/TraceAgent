import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import InterAgentLinkGateway, { JOIN_ROUTE } from '../src/index.ts'

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  vi.unstubAllGlobals()
})

async function harness(config: { publicUrl?: string; label?: string } = {}, host = '127.0.0.1') {
  const ctx = new Context()
  contexts.push(ctx)
  let handler: Handler | undefined
  const disposed = vi.fn()
  ctx.provide('webServer', {
    host,
    port: 3080,
    register(route: { path: string; handler: Handler }) {
      handler = route.handler
      return disposed
    },
  })
  await ctx.plugin(InterAgentLinkGateway, config)
  const gateway = ctx.get('interAgentLink') as InterAgentLinkGateway
  const call = async (method: string, path: string, body?: unknown) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path })
    const res = {
      statusCode: 0,
      body: '',
      setHeader() {},
      end(text?: string) { this.body = text ?? '' },
    }
    await handler?.(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    return { status: res.statusCode, json: res.body === '' ? undefined : JSON.parse(res.body) as Record<string, unknown> }
  }
  return { gateway, call, disposed, ctx }
}

async function tokenOf(gateway: InterAgentLinkGateway): Promise<string> {
  const link = (await gateway.getState()).link ?? ''
  return new URL(link).pathname.split('/').at(-1) ?? ''
}

describe('InterAgentLinkGateway', () => {
  it('publishes the four link methods', async () => {
    const { gateway } = await harness()
    expect(remoteMethods(gateway).map(entry => entry.method).sort()).toEqual(['closeLink', 'getState', 'joinLink', 'openLink'])
  })

  it('is off until a link is opened, then hosts a local-only link on loopback', async () => {
    const { gateway } = await harness({ label: 'workstation' })
    expect(await gateway.getState()).toEqual({ phase: 'off', members: [] })
    expect(await gateway.openLink()).toEqual({ ok: true })
    const state = await gateway.getState()
    expect(state.phase).toBe('hosting')
    expect(state.reach).toBe('local')
    expect(state.link).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:3080${JOIN_ROUTE}/[A-Za-z0-9_-]{32}$`))
    expect(state.members).toMatchObject([{ label: 'workstation', role: 'leader', self: true, joinOrdinal: 0 }])
    expect((await gateway.getState()).link).toBe(state.link)
  })

  it('uses the configured public URL and reports it as network reachable', async () => {
    const { gateway } = await harness({ publicUrl: 'https://tunnel.example.com/base/' })
    await gateway.openLink()
    const state = await gateway.getState()
    expect(state.reach).toBe('network')
    expect(state.link?.startsWith('https://tunnel.example.com/base/interagent/join/')).toBe(true)
  })

  it('accepts a join with the token, orders followers after the leader, and refuses a wrong token', async () => {
    const { gateway, call } = await harness()
    await gateway.openLink()
    const token = await tokenOf(gateway)
    expect((await call('POST', `${JOIN_ROUTE}/wrong-token-wrong-token`, { platformId: 'guest-platform-1' })).status).toBe(404)
    expect((await call('POST', `${JOIN_ROUTE}/${token}`, {})).status).toBe(400)
    expect((await call('POST', `${JOIN_ROUTE}/${token}`, { platformId: 'guest-platform-1', label: 'laptop' })).status).toBe(200)
    await call('POST', `${JOIN_ROUTE}/${token}`, { platformId: 'guest-platform-1', label: 'laptop' })
    const members = (await gateway.getState()).members
    expect(members.map(member => member.role)).toEqual(['leader', 'follower'])
    expect(members[1]?.label).toBe('laptop')
    expect((await call('GET', `${JOIN_ROUTE}/${token}`)).json).toMatchObject({ members: [{ joinOrdinal: 0 }, { joinOrdinal: 1 }] })
  })

  it('stops accepting joins once the link is closed', async () => {
    const { gateway, call } = await harness()
    await gateway.openLink()
    const token = await tokenOf(gateway)
    await gateway.closeLink()
    expect((await call('POST', `${JOIN_ROUTE}/${token}`, { platformId: 'guest-platform-1' })).status).toBe(404)
    expect((await gateway.getState()).phase).toBe('off')
  })

  it('joins another platform through its invitation and leaves it', async () => {
    const { gateway } = await harness()
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const sent = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { platformId: string }
      return new Response(JSON.stringify({
        members: [
          { platformId: 'host-platform-0', label: 'server', joinOrdinal: 0 },
          { platformId: sent.platformId, label: 'me', joinOrdinal: 1 },
        ],
      }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const link = 'http://192.168.1.20:3080/interagent/join/abcdefghijklmnopqrstuvwx'
    expect(await gateway.joinLink({ link })).toEqual({ ok: true })
    expect(fetchMock.mock.calls[0]?.[0]).toBe(link)
    const state = await gateway.getState()
    expect(state).toMatchObject({ phase: 'joined', role: 'follower' })
    expect(state.members.map(member => member.role)).toEqual(['leader', 'follower'])
    expect((await gateway.openLink()).ok).toBe(false)
    await gateway.closeLink()
    expect((await gateway.getState()).phase).toBe('off')
  })

  it('reports why a join failed', async () => {
    const { gateway } = await harness()
    expect((await gateway.joinLink({ link: 'nonsense' })).error).toContain('not an InterAgent')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    expect((await gateway.joinLink({ link: 'http://h:1/interagent/join/abcdefghijklmnopqrstuvwx' })).error).toContain('closed')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down') }))
    expect((await gateway.joinLink({ link: 'http://h:1/interagent/join/abcdefghijklmnopqrstuvwx' })).error).toContain('could not be reached')
  })

  it('unregisters its route on disposal', async () => {
    const { ctx, disposed } = await harness()
    await ctx.fiber.dispose()
    expect(disposed).toHaveBeenCalledOnce()
  })
})
