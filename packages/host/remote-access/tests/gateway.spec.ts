import { networkInterfaces } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import type { CredentialProvider, CredentialRecord } from '@eddym06/traceagent-credentials'
import { apply } from '../src/index.ts'
import { RemoteAccessGateway, loadDevices } from '../src/gateway.ts'

vi.mock('node:os', () => ({
  hostname: () => 'workstation',
  networkInterfaces: vi.fn(() => ({
    empty: undefined,
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    eth0: [
      { address: 'fe80::1', family: 'IPv6', internal: false },
      { address: '192.168.1.20', family: 'IPv4', internal: false },
    ],
  })),
}))

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

interface BenchOptions {
  readonly host?: string
  readonly publicUrl?: string
  readonly defaultLabel?: string
  readonly record?: CredentialRecord
  readonly failWrites?: boolean
}

async function bench(options: BenchOptions = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  let stored = options.record
  const credentials = {
    readRecord: () => Promise.resolve(stored),
    modifyRecord: (_key: unknown, mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>) => {
      if (options.failWrites === true) return Promise.reject(new Error('write denied'))
      return mutate(stored).then((next) => {
        stored = next
        return next
      })
    },
  } as unknown as CredentialProvider
  const registered = new Map<string, string>()
  const connection = {
    registerDevice: vi.fn((id: string, token: string) => { registered.set(id, token) }),
    unregisterDevice: vi.fn((id: string) => { registered.delete(id) }),
  }
  ctx.provide('credentials', credentials)
  ctx.provide('webServer', { host: options.host ?? '127.0.0.1', port: 3080 })
  ctx.provide('connection', connection as never)
  apply(ctx, {
    ...(options.publicUrl === undefined ? {} : { publicUrl: options.publicUrl }),
    ...(options.defaultLabel === undefined ? {} : { defaultLabel: options.defaultLabel }),
  })
  const gateway = await vi.waitFor(() => {
    const service = ctx.get('remoteAccess') as RemoteAccessGateway | undefined
    if (service === undefined) throw new Error('the gateway is not provided yet')
    return service
  })
  return { gateway, registered, connection, stored: () => stored }
}

describe('loadDevices', () => {
  const stored = (payload: unknown): CredentialRecord => ({ kind: 'grant', payload } as CredentialRecord)

  it('reads an empty store as no devices', async () => {
    expect(await loadDevices({ readRecord: () => Promise.resolve(undefined) } as unknown as CredentialProvider))
      .toEqual([])
  })

  it('reads a valid roster', async () => {
    const devices = await loadDevices({
      readRecord: () => Promise.resolve(stored({
        version: 1,
        devices: [{ id: 'a', label: 'phone', createdAt: 1, secret: 'tok' }],
      })),
    } as unknown as CredentialProvider)
    expect(devices).toEqual([{ id: 'a', label: 'phone', createdAt: 1, secret: 'tok' }])
  })

  it.each([
    ['an unsupported kind', { kind: 'api-key', payload: {} }],
    ['an unsupported version', stored({ version: 2, devices: [] })],
    ['no device list', stored({ version: 1 })],
    ['an invalid entry', stored({ version: 1, devices: [{ id: 1 }] })],
  ])('refuses %s', async (_label, record) => {
    await expect(loadDevices({
      readRecord: () => Promise.resolve(record as CredentialRecord),
    } as unknown as CredentialProvider)).rejects.toThrow('remote-access')
  })
})

describe('RemoteAccessGateway', () => {
  it('publishes the three device methods', async () => {
    const { gateway } = await bench()
    expect(remoteMethods(gateway).map(entry => entry.method).sort())
      .toEqual(['getState', 'pairDevice', 'revokeDevice'])
  })

  it('reports the loopback address before anything is paired', async () => {
    const { gateway } = await bench()
    expect(await gateway.getState({})).toEqual({ reach: 'local', baseUrl: 'http://127.0.0.1:3080', devices: [] })
  })

  it('derives the LAN address when bound to every interface', async () => {
    const { gateway } = await bench({ host: '0.0.0.0' })
    expect(await gateway.getState({})).toMatchObject({ reach: 'network', baseUrl: 'http://192.168.1.20:3080' })
  })

  it('uses a configured public URL and classifies it', async () => {
    const network = await bench({ publicUrl: 'https://pc.tailnet.ts.net/' })
    expect(await network.gateway.getState({})).toMatchObject({
      reach: 'network', baseUrl: 'https://pc.tailnet.ts.net',
    })
    const local = await bench({ publicUrl: 'http://localhost:3080' })
    expect(await local.gateway.getState({})).toMatchObject({ reach: 'local' })
  })

  it('treats an unparsable public URL as remote', async () => {
    const { gateway } = await bench({ publicUrl: 'not a url' })
    expect(await gateway.getState({})).toMatchObject({ reach: 'network', baseUrl: 'not a url' })
  })

  it('pairs a device with its own token and registers it', async () => {
    const { gateway, registered, stored } = await bench({ defaultLabel: 'Remote device' })
    const result = await gateway.pairDevice({ label: '  My   phone  ' })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('pairing failed')
    expect(result.pairing.device.label).toBe('My phone')
    expect(result.pairing.url).toMatch(/^http:\/\/127\.0\.0\.1:3080\/\?token=[A-Za-z0-9_-]+$/u)
    const secret = new URL(result.pairing.url).searchParams.get('token') ?? ''
    expect(registered.get(result.pairing.device.id)).toBe(secret)
    expect((await gateway.getState({})).devices).toHaveLength(1)
    const saved = stored()
    expect(saved?.kind).toBe('grant')
    if (saved?.kind !== 'grant') throw new Error('the roster was not saved as a grant')
    expect(saved.payload).toMatchObject({ version: 1 })
  })

  it('falls back to the configured default label and then the built-in one', async () => {
    const configured = await bench({ defaultLabel: 'Fallback' })
    const first = await configured.gateway.pairDevice({})
    expect(first.ok && first.pairing.device.label).toBe('Fallback')

    const bare = await bench()
    const second = await bare.gateway.pairDevice({ label: '   ' })
    expect(second.ok && second.pairing.device.label).toBe('Remote device')
    const third = await bare.gateway.pairDevice({ label: 7 as unknown as string })
    expect(third.ok && third.pairing.device.label).toBe('Remote device')
  })

  it('reports a save failure without registering the device', async () => {
    const { gateway, registered } = await bench({ failWrites: true })
    expect(await gateway.pairDevice({ label: 'phone' }))
      .toEqual({ ok: false, error: 'the device record could not be saved' })
    expect(registered.size).toBe(0)
    expect((await gateway.getState({})).devices).toEqual([])
  })

  it('keeps persisted devices across a restart and revokes one by one', async () => {
    const record = {
      kind: 'grant',
      payload: { version: 1, devices: [{ id: 'kept', label: 'laptop', createdAt: 1, secret: 'tok' }] },
    } as CredentialRecord
    const { gateway, registered, connection } = await bench({ record })
    expect(registered.get('kept')).toBe('tok')
    expect((await gateway.getState({})).devices).toEqual([{ id: 'kept', label: 'laptop', createdAt: 1 }])

    expect(await gateway.revokeDevice({ id: 'kept' })).toEqual({ ok: true })
    expect(connection.unregisterDevice).toHaveBeenCalledWith('kept')
    expect((await gateway.getState({})).devices).toEqual([])
  })

  it('refuses an unknown device and keeps the roster on a save failure', async () => {
    const unknown = await bench()
    expect(await unknown.gateway.revokeDevice({ id: 'missing' }))
      .toEqual({ ok: false, error: 'unknown device' })

    const record = {
      kind: 'grant',
      payload: { version: 1, devices: [{ id: 'kept', label: 'laptop', createdAt: 1, secret: 'tok' }] },
    } as CredentialRecord
    const failing = await bench({ record, failWrites: true })
    expect(await failing.gateway.revokeDevice({ id: 'kept' }))
      .toEqual({ ok: false, error: 'the device record could not be saved' })
    expect((await failing.gateway.getState({})).devices).toHaveLength(1)
  })

  it('brackets an IPv6 bind authority', async () => {
    const { gateway } = await bench({ host: '::1' })
    expect(await gateway.getState({})).toMatchObject({ baseUrl: 'http://[::1]:3080', reach: 'local' })
  })

  it('falls back to loopback when no external IPv4 exists', async () => {
    vi.mocked(networkInterfaces).mockReturnValueOnce({
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    } as never)
    const { gateway } = await bench({ host: '0.0.0.0' })
    expect(await gateway.getState({})).toMatchObject({ reach: 'local', baseUrl: 'http://127.0.0.1:3080' })
  })

  it('uses the origin the caller browses through', async () => {
    const { gateway } = await bench()
    expect(await gateway.getState({ baseUrl: 'https://abc.trycloudflare.com/' }))
      .toMatchObject({ reach: 'network', baseUrl: 'https://abc.trycloudflare.com' })
    expect(await gateway.getState({ baseUrl: 'http://localhost:4000' }))
      .toMatchObject({ reach: 'local', baseUrl: 'http://localhost:4000' })
    // A loopback caller origin yields to a configured public address, which is
    // the one a phone can open.
    const tunnelled = await bench({ publicUrl: 'https://abc.trycloudflare.com' })
    expect(await tunnelled.gateway.getState({ baseUrl: 'http://127.0.0.1:3080' }))
      .toMatchObject({ reach: 'network', baseUrl: 'https://abc.trycloudflare.com' })
    // An unusable origin falls back to the configured or bound address.
    expect(await gateway.getState({ baseUrl: 'not a url' }))
      .toMatchObject({ baseUrl: 'http://127.0.0.1:3080' })
    expect(await gateway.getState({ baseUrl: 'file:///tmp/x' }))
      .toMatchObject({ baseUrl: 'http://127.0.0.1:3080' })
    expect(await gateway.getState({ baseUrl: '   ' }))
      .toMatchObject({ baseUrl: 'http://127.0.0.1:3080' })
  })

  it('builds the pairing link on the caller origin', async () => {
    const { gateway } = await bench()
    const result = await gateway.pairDevice({ label: 'phone', baseUrl: 'https://abc.trycloudflare.com' })
    if (!result.ok) throw new Error('pairing failed')
    expect(result.pairing.url).toMatch(/^https:\/\/abc\.trycloudflare\.com\/\?token=/u)
  })

  it('defaults its configuration when mounted without one', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('credentials', {
      readRecord: () => Promise.resolve(undefined),
    } as unknown as CredentialProvider)
    ctx.provide('webServer', { host: '127.0.0.1', port: 3080 })
    ctx.provide('connection', { registerDevice: vi.fn(), unregisterDevice: vi.fn() } as never)
    apply(ctx)
    const gateway = await vi.waitFor(() => {
      const service = ctx.get('remoteAccess') as RemoteAccessGateway | undefined
      if (service === undefined) throw new Error('the gateway is not provided yet')
      return service
    })
    expect(await gateway.getState({})).toMatchObject({ reach: 'local', devices: [] })
  })

  it('logs a corrupt roster instead of providing the gateway', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('credentials', {
      readRecord: () => Promise.resolve({ kind: 'grant', payload: { version: 9 } }),
    } as unknown as CredentialProvider)
    ctx.provide('webServer', { host: '127.0.0.1', port: 3080 })
    ctx.provide('connection', { registerDevice: vi.fn(), unregisterDevice: vi.fn() } as never)
    const logged = vi.spyOn(ctx.logger, 'error')
    apply(ctx)
    await vi.waitFor(() => { expect(logged).toHaveBeenCalled() })
    expect(ctx.get('remoteAccess')).toBeUndefined()
  })
})
