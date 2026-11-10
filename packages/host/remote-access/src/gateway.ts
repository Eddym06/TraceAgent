/**
 * Remote service behind the phone-control popup: pairs a device with its own
 * login token, keeps the roster, and revokes one device without touching the
 * others. The token is the device's credential: `/` exchanges it for a cookie
 * whose payload names the device, so deleting the record ends that phone's
 * sessions at the next request.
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
import type {
  RemoteAccessState, RemoteAccessStateInput, RemoteActionResult, RemoteDevice, RemoteDeviceInput,
  RemotePairingResult, RemotePairingInput,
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
}

const DEVICE_RECORD = credentialKey('remote-access', 'devices')
const STORED_VERSION = 1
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
   */
  constructor(ctx: Context, config: RemoteAccessConfig, devices: readonly StoredDevice[]) {
    super(ctx, 'remoteAccess')
    this.config = config
    this.devices = [...devices]
    // Existing phones keep working across a restart: their tokens are live
    // from the first request rather than from the first popup open.
    for (const device of this.devices) ctx.connection.registerDevice(device.id, device.secret)
  }

  private readonly config: RemoteAccessConfig

  /** Base URL a phone uses, and whether that reach is only this machine. */
  private reachability(): { base: string; reach: 'local' | 'network' } {
    const configured = this.config.publicUrl?.trim().replace(/\/+$/u, '')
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
   * Resolve the address a phone should open: the origin the caller is browsing
   * through when it is a valid http(s) URL, else the configured or bound one.
   * @param baseUrl - origin reported by the caller.
   * @returns the base URL and how far it reaches.
   */
  private baseFor(baseUrl: string | undefined): { base: string; reach: 'local' | 'network' } {
    const configured = this.reachability()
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
   * Report this installation's reachable address and paired devices.
   * @param input - the origin the caller browses through, when known.
   * @returns the roster and the address a pairing link would use.
   */
  @Remote('getState')
  getState(input: RemoteAccessStateInput): Promise<RemoteAccessState> {
    const { base, reach } = this.baseFor(input.baseUrl)
    return Promise.resolve({ reach, baseUrl: base, devices: this.devices.map(publicDevice) })
  }

  /**
   * Create one device with its own token and return the link to open on it.
   * @param input - optional reader-facing label.
   * @returns the pairing, or the reason it could not be created.
   */
  @Remote('pairDevice')
  async pairDevice(input: RemotePairingInput): Promise<RemotePairingResult> {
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
    const url = new URL(this.baseFor(input.baseUrl).base)
    url.pathname = '/'
    url.search = ''
    url.hash = ''
    url.searchParams.set('token', device.secret)
    return { ok: true, pairing: { device: publicDevice(device), url: url.href } }
  }

  /**
   * Revoke one device: its token stops authenticating at the next request.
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
    return { ok: true }
  }
}
