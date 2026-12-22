/**
 * Remote service behind the phone-control popup: pairs a device with its own
 * login token, keeps the roster, carries those phones through a public tunnel,
 * and revokes one device without touching the others. The token is the
 * device's credential: `/` exchanges it for a cookie whose payload names the
 * device, so deleting the record ends that phone's sessions at the next
 * request.
 * @module @eddym06/traceagent-host-remote-access
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { credentialKey } from '@eddym06/traceagent-credentials'
import type { CredentialProvider, CredentialRecord } from '@eddym06/traceagent-credentials'
import type {} from '@eddym06/traceagent-host-webserver'
import type {} from '@eddym06/traceagent-client-connection'
import type {} from '@eddym06/traceagent-subprocess'
import { TunnelProcess, resolveTunnelSpec, type TunnelConfig } from './tunnel.ts'
import { Tailnet, type PublishedPort, type TailnetOutcome } from './tailnet.ts'
import { resolveTailscaleSpec, type TailscaleConfig } from './tailscale.ts'
import type {
  RemoteAccessState, RemoteAccessStateInput, RemoteActionResult, RemoteDevice, RemoteDeviceInput,
  RemotePairingResult, RemotePairingInput, RemoteRefusal, RemoteRoute, RemoteTunnelState, TailnetActionInput,
} from './types.ts'

/** Plugin configuration. */
export interface RemoteAccessConfig {
  /**
   * Base URL a phone reaches this installation at (a tunnel or tailnet host).
   * Omission derives it from the web server's own bind and port.
   */
  publicUrl?: string
  /** Device label used when the caller names none. */
  defaultLabel?: string
  /** The public tunnel this installation can open on request. */
  tunnel?: TunnelConfig
  /** How this installation uses Tailscale. */
  tailscale?: TailscaleConfig
}

const DEVICE_RECORD = credentialKey('remote-access', 'devices')
const STORED_VERSION = 1
const PUBLISH_RECORD = credentialKey('remote-access', 'tailscale')
const TOKEN_BYTES = 32
const MAX_LABEL_LENGTH = 48
const FALLBACK_LABEL = 'Remote device'

/** One device as persisted, including the secret the cookie is bound to. */
interface StoredDevice extends RemoteDevice {
  readonly secret: string
}

interface StoredPayload {
  readonly version: typeof STORED_VERSION
  readonly devices: readonly StoredDevice[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanLabel(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const text = value.replaceAll(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH)
  return text === '' ? fallback : text
}

function parseStored(record: CredentialRecord | undefined): StoredDevice[] {
  if (record === undefined) return []
  if (record.kind !== 'grant' || !isRecord(record.payload) || record.payload.version !== STORED_VERSION) {
    throw new Error('remote-access: device record has an unsupported format')
  }
  const list = record.payload.devices
  if (!Array.isArray(list)) throw new Error('remote-access: device record has no device list')
  return list.map((entry: unknown) => {
    if (!isRecord(entry)
      || typeof entry.id !== 'string'
      || typeof entry.label !== 'string'
      || typeof entry.secret !== 'string'
      || !Number.isSafeInteger(entry.createdAt)) {
      throw new Error('remote-access: device record has an invalid entry')
    }
    return {
      id: entry.id,
      label: entry.label,
      createdAt: entry.createdAt as number,
      secret: entry.secret,
    }
  })
}

function parsePublished(record: CredentialRecord | undefined): PublishedPort | undefined {
  if (record === undefined) return undefined
  if (record.kind !== 'grant' || !isRecord(record.payload) || record.payload.version !== STORED_VERSION
    || !Number.isSafeInteger(record.payload.port)) {
    throw new Error('remote-access: publication record has an unsupported format')
  }
  return { port: record.payload.port as number }
}

const REFUSALS: Readonly<Record<RemoteRefusal, string>> = {
  'pending': 'Tailscale is waiting for your approval in the browser',
  'port-taken': 'another program already uses the Tailscale HTTPS address',
  'not-ready': 'Tailscale is not connected yet',
  'failed': 'Tailscale refused the change',
}

function refusal(outcome: Extract<TailnetOutcome, { ok: false }>): { ok: false; error: string; code: RemoteRefusal } {
  const error = outcome.code === 'failed' ? outcome.detail : REFUSALS[outcome.code]
  return { ok: false, error, code: outcome.code }
}

function publicDevice(device: StoredDevice): RemoteDevice {
  return { id: device.id, label: device.label, createdAt: device.createdAt }
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host.startsWith('127.')
}

/** First external IPv4 address, for a server bound to every interface. */
function lanAddress(): string | undefined {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address
    }
  }
  return undefined
}

/**
 * Load the persisted roster; a corrupt record fails the plugin load loudly.
 * @param credentials - installation credential store.
 * @returns every paired device, oldest first.
 */
export async function loadDevices(credentials: CredentialProvider): Promise<StoredDevice[]> {
  return parseStored(await credentials.readRecord(DEVICE_RECORD))
}

/**
 * Load the recorded tailnet publication; a corrupt record fails the plugin load loudly.
 * @param credentials - installation credential store.
 * @returns the port this installation last published, if it did.
 */
export async function loadPublished(credentials: CredentialProvider): Promise<PublishedPort | undefined> {
  return parsePublished(await credentials.readRecord(PUBLISH_RECORD))
}

/** Remote-only service holding this installation's device roster. */
export class RemoteAccessGateway extends TypertRemoteService {
  static inject = ['credentials', 'webServer', 'connection']

  /** Runtime schema. */
  static Config = z.object({
    publicUrl: z.string(),
    defaultLabel: z.string(),
  }) as z<RemoteAccessConfig>

  private devices: StoredDevice[]

  /**
   * @param ctx - the providing plugin's context.
   * @param config - optional public URL and default label.
   * @param devices - roster read before the service was provided.
   * @param published - tailnet publication recorded by an earlier run.
   */
  constructor(
    ctx: Context, config: RemoteAccessConfig, devices: readonly StoredDevice[], published?: PublishedPort,
  ) {
    super(ctx, 'remoteAccess')
    this.config = config
    this.devices = [...devices]
    // Existing phones keep working across a restart: their tokens are live
    // from the first request rather than from the first popup open.
    for (const device of this.devices) ctx.connection.registerDevice(device.id, device.secret)
    // The subprocess provider terminates its managed ranges when it is
    // disposed; withdrawing the fence grant and the public address here means
    // no request is accepted for a tunnel that is already going away.
    ctx.effect(() => () => { void this.closeTunnel() }, 'remote-access: tunnel lifetime')
    this.published = published
    this.tailnet = new Tailnet({
      runtime: () => ctx.get('subprocess'),
      port: () => ctx.webServer.port,
      trust: authority => ctx.connection.trustAuthority(authority),
      published: () => this.published,
      remember: next => this.remember(next),
    }, resolveTailscaleSpec(config.tailscale ?? {}))
    ctx.effect(() => () => { void this.tailnet.dispose() }, 'remote-access: tailnet lifetime')
    // A published phone must be accepted from its first request after a
    // restart, before anyone opens the popup on the desktop.
    if (published !== undefined) {
      void this.tailnet.state().catch((error: unknown) => { ctx.logger.warn(error) })
    }
  }

  private readonly tailnet: Tailnet

  private published: PublishedPort | undefined

  private async remember(next: PublishedPort | undefined): Promise<void> {
    if (next?.port === this.published?.port) return
    this.published = next
    if (next === undefined) {
      await this.ctx.credentials.deleteRecord(PUBLISH_RECORD)
      return
    }
    const payload = { version: STORED_VERSION, port: next.port }
    await this.ctx.credentials.modifyRecord(PUBLISH_RECORD, () => Promise.resolve({ kind: 'grant', payload }))
  }

  private readonly config: RemoteAccessConfig

  private tunnel: TunnelProcess | undefined

  private tunnelState: RemoteTunnelState = { status: 'off' }

  /** Withdraws the Host/Origin grant for the running tunnel's hostname. */
  private tunnelGrant: (() => void) | undefined

  /** In-flight start, shared by callers that ask while one is running. */
  private tunnelStart: Promise<void> | undefined

  /** Bumped by every start and stop, so a start that loses a race closes what it opened. */
  private tunnelEpoch = 0

  /** Public origin while the tunnel is up, which is what a pairing link should use. */
  private get tunnelOrigin(): string | undefined {
    return this.tunnelState.status === 'on' ? this.tunnelState.url : undefined
  }

  /** Base URL a phone uses, and whether that reach is only this machine. */
  private reachability(): { base: string; reach: 'local' | 'network' } {
    const configured = (this.tunnelOrigin ?? this.config.publicUrl)?.trim().replace(/\/+$/u, '')
    if (configured !== undefined && configured !== '') {
      let loopback = false
      try {
        loopback = isLoopback(new URL(configured).hostname)
      } catch {
        loopback = false
      }
      return { base: configured, reach: loopback ? 'local' : 'network' }
    }
    const server = this.ctx.webServer
    const bound: string = server.host
    const open = bound === '0.0.0.0' || bound === '::'
    const host = open ? lanAddress() ?? '127.0.0.1' : bound
    const authority = host.includes(':') ? `[${host}]` : host
    return { base: `http://${authority}:${String(server.port)}`, reach: isLoopback(host) ? 'local' : 'network' }
  }

  /**
   * Resolve the address a phone should open: the running tunnel, else the
   * origin the caller is browsing through when it is a valid http(s) URL, else
   * the configured or bound one.
   * @param baseUrl - origin reported by the caller.
   * @returns the base URL and how far it reaches.
   */
  private baseFor(baseUrl: string | undefined): { base: string; reach: 'local' | 'network' } {
    const configured = this.reachability()
    // A running tunnel is the address a phone outside this network opens, so it
    // outranks the origin the desktop happens to browse through.
    if (this.tunnelOrigin !== undefined) return configured
    const candidate = baseUrl?.trim()
    if (candidate === undefined || candidate === '') return configured
    try {
      const url = new URL(candidate)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return configured
      // A loopback origin only says how the desktop reached this server. When a
      // public address is configured, that is the one a phone can open.
      if (isLoopback(url.hostname) && configured.reach === 'network') return configured
      return { base: url.origin, reach: isLoopback(url.hostname) ? 'local' : 'network' }
    } catch {
      // Not a URL: fall back to the configured address.
      return configured
    }
  }

  /** Persist the roster through the credential store's serialized write path. */
  private async write(devices: readonly StoredDevice[]): Promise<void> {
    const payload: StoredPayload = { version: STORED_VERSION, devices }
    await this.ctx.credentials.modifyRecord(DEVICE_RECORD, () => Promise.resolve({ kind: 'grant', payload }))
  }

  /**
   * Report this installation's reachable address, paired devices, and tunnel.
   * @param input - the origin the caller browses through, when known.
   * @returns the roster, the address a pairing link would use, and the tunnel state.
   */
  @Remote('getState')
  async getState(input: RemoteAccessStateInput): Promise<RemoteAccessState> {
    const tailnet = await this.tailnet.state()
    const { base, reach } = this.tunnelOrigin === undefined && tailnet.url !== undefined
      ? { base: tailnet.url, reach: 'network' as const }
      : this.baseFor(input.baseUrl)
    return {
      reach,
      baseUrl: base,
      devices: this.devices.map(publicDevice),
      tunnel: this.tunnelState,
      tunnelAvailable: this.ctx.get('subprocess') !== undefined,
      tailnet,
    }
  }

  /**
   * Change this machine's Tailscale setup.
   * @param input - the change, and the account for a switch.
   * @returns success, or why the change did not happen.
   */
  @Remote('tailnetAction')
  async tailnetAction(input: TailnetActionInput): Promise<RemoteActionResult> {
    const outcome = await this.change(input)
    return outcome.ok ? { ok: true } : refusal(outcome)
  }

  private async change(input: TailnetActionInput): Promise<TailnetOutcome> {
    switch (input.action) {
      case 'sign-in': return this.tailnet.signIn()
      case 'connect': return this.tailnet.connect()
      case 'sign-out': return this.tailnet.signOut()
      case 'switch': return this.tailnet.switchAccount(input.account ?? '')
      case 'publish': return this.tailnet.publish()
      case 'replace': return this.tailnet.publish(true)
      case 'cancel': await this.tailnet.cancel()
        return { ok: true }
    }
  }

  /**
   * Open the public tunnel unless it is already up. A failure is recorded in
   * {@link tunnelState} rather than thrown, so a pairing still hands out the
   * address this installation can be reached at.
   */
  private async openTunnel(): Promise<void> {
    if (this.tunnelState.status === 'on') return
    const pending = this.tunnelStart ?? this.launchTunnel()
    this.tunnelStart = pending
    try {
      await pending
    } finally {
      if (this.tunnelStart === pending) this.tunnelStart = undefined
    }
  }

  /**
   * Close the public tunnel: the process ends, its hostname leaves the fence,
   * and pairing links fall back to the configured or bound address.
   */
  private async closeTunnel(): Promise<void> {
    this.tunnelEpoch += 1
    const tunnel = this.tunnel
    this.tunnel = undefined
    this.tunnelStart = undefined
    this.withdrawTunnel()
    if (tunnel !== undefined) await tunnel.stop()
  }

  /** Start one tunnel and publish it once it names its origin. */
  private async launchTunnel(): Promise<void> {
    const subprocess = this.ctx.get('subprocess')
    if (subprocess === undefined) {
      this.tunnelState = { status: 'error', error: 'this build has no subprocess provider, so it cannot open a tunnel' }
      return
    }
    const epoch = (this.tunnelEpoch += 1)
    this.tunnelState = { status: 'starting' }
    try {
      const tunnel = await TunnelProcess.start(
        subprocess,
        resolveTunnelSpec(this.config.tunnel ?? {}, this.ctx.webServer.port),
      )
      // A stop arrived while the child was starting: close it rather than
      // leaving a public path the roster no longer needs.
      if (epoch !== this.tunnelEpoch) {
        await tunnel.stop()
        return
      }
      this.tunnel = tunnel
      this.tunnelGrant = this.ctx.connection.trustAuthority(new URL(tunnel.origin).host)
      this.tunnelState = { status: 'on', url: tunnel.origin }
      this.watchTunnel(tunnel)
    } catch (error) {
      this.tunnelState = {
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /** Report a tunnel that dies on its own, so the popup stops claiming it is up. */
  private watchTunnel(tunnel: TunnelProcess): void {
    void tunnel.exited.then(() => {
      if (this.tunnel !== tunnel) return
      this.tunnel = undefined
      this.withdrawTunnel()
      const detail = tunnel.log
      this.tunnelState = {
        status: 'error',
        error: detail === '' ? 'the tunnel process stopped' : `the tunnel process stopped: ${detail}`,
      }
    })
  }

  /** Drop the public address and the fence grant of a tunnel that is gone. */
  private withdrawTunnel(): void {
    this.tunnelGrant?.()
    this.tunnelGrant = undefined
    this.tunnelState = { status: 'off' }
  }

  /**
   * Resolve the address a new link names. The tailnet route publishes this
   * server first; the tunnel route opens the public tunnel; the direct route
   * uses the configured public address or the caller's own origin.
   * @param via - the route the person chose.
   * @param baseUrl - origin the caller browses through.
   * @returns the base URL for the link, or why there is none.
   */
  private async linkBase(
    via: RemoteRoute, baseUrl: string | undefined,
  ): Promise<{ ok: true; base: string } | { ok: false; error: string; code: RemoteRefusal }> {
    switch (via) {
      case 'direct':
        return { ok: true, base: this.baseFor(baseUrl).base }
      case 'tunnel': {
        await this.openTunnel()
        const origin = this.tunnelOrigin
        if (origin !== undefined) return { ok: true, base: origin }
        return { ok: false, error: this.tunnelState.error ?? 'the tunnel did not start', code: 'failed' }
      }
      case 'tailscale': {
        const outcome = await this.tailnet.publish()
        if (!outcome.ok) return refusal(outcome)
        const url = await this.tailnet.address()
        return url === undefined ? refusal({ ok: false, code: 'not-ready' }) : { ok: true, base: url }
      }
    }
  }

  /**
   * Create one device with its own token and return the link to open on it.
   * Creating the link is what publishes or opens the address the phone reaches.
   * @param input - the route, and an optional reader-facing label.
   * @returns the pairing, or the reason it could not be created.
   */
  @Remote('pairDevice')
  async pairDevice(input: RemotePairingInput): Promise<RemotePairingResult> {
    const address = await this.linkBase(input.via, input.baseUrl)
    if (!address.ok) return address
    const previous = this.devices
    const device: StoredDevice = {
      id: randomUUID(),
      label: cleanLabel(input.label, this.config.defaultLabel ?? FALLBACK_LABEL),
      createdAt: Date.now(),
      secret: randomBytes(TOKEN_BYTES).toString('base64url'),
    }
    const next = [...previous, device]
    try {
      await this.write(next)
    } catch {
      return { ok: false, error: 'the device record could not be saved' }
    }
    this.devices = next
    this.ctx.connection.registerDevice(device.id, device.secret)
    const url = new URL(address.base)
    url.pathname = '/'
    url.search = ''
    url.hash = ''
    url.searchParams.set('token', device.secret)
    return { ok: true, pairing: { device: publicDevice(device), url: url.href } }
  }

  /**
   * Revoke one device: its token stops authenticating at the next request. The
   * tunnel and the tailnet address exist for the phones that use them, so the
   * last revocation closes both.
   * @param input - the device to remove.
   * @returns whether it was removed.
   */
  @Remote('revokeDevice')
  async revokeDevice(input: RemoteDeviceInput): Promise<RemoteActionResult> {
    const previous = this.devices
    const next = previous.filter(device => device.id !== input.id)
    if (next.length === previous.length) return { ok: false, error: 'unknown device' }
    try {
      await this.write(next)
    } catch {
      return { ok: false, error: 'the device record could not be saved' }
    }
    this.devices = next
    this.ctx.connection.unregisterDevice(input.id)
    if (next.length === 0) {
      await this.closeTunnel()
      if (this.published !== undefined) await this.tailnet.unpublish()
    }
    return { ok: true }
  }
}
