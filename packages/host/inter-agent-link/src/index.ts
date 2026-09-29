/**
 * Remote service behind the InterAgent popup: generates the private link other
 * agent platforms join with, accepts their handshake on a web route, and
 * reports who is in the link. Leadership follows join order: the platform that
 * opened the link leads until it closes it.
 * @module @eddym06/traceagent-host-inter-agent-link
 */

import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { hostname, networkInterfaces } from 'node:os'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import type {} from '@eddym06/traceagent-host-webserver'
import type {
  InterAgentActionResult, InterAgentJoinInput, InterAgentLinkMember, InterAgentLinkState,
} from './types.ts'

export type * from './types.ts'

/** Plugin configuration. */
export interface Config {
  /**
   * Base URL other platforms reach this one at (for example a tunnel or a
   * public address). Omission derives it from the web server's own address.
   */
  publicUrl?: string
  /** Label shown to the other platforms; defaults to this machine's host name. */
  label?: string
}

/** Route prefix of the handshake; the invitation token is the next path segment. */
export const JOIN_ROUTE = '/interagent/join'
const MAX_BODY_BYTES = 8 * 1024
const HANDSHAKE_TIMEOUT_MS = 8000
const MAX_LABEL_LENGTH = 48

/** A platform in the host's roster. */
interface RosterEntry {
  platformId: string
  label: string
  joinOrdinal: number
}

/** Wire form of the roster the handshake returns. */
interface HandshakeReply {
  members: RosterEntry[]
}

/** What a joined platform remembers about the platform it joined. */
interface JoinedLink {
  base: string
  token: string
  members: RosterEntry[]
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host.startsWith('127.')
}

/** First external IPv4 address of this machine, for a server bound to every interface. */
function lanAddress(): string | undefined {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address
    }
  }
  return undefined
}

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function cleanLabel(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const text = value.replaceAll(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH)
  return text === '' ? fallback : text
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** Collect a bounded request body as UTF-8 text; null past the ceiling. */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Split an invitation into the platform's base URL and its token, or undefined when it is not one. */
function parseInvitation(link: string): { base: string; token: string } | undefined {
  let url: URL
  try {
    url = new URL(link.trim())
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  const match = new RegExp(`^(.*)${JOIN_ROUTE}/([A-Za-z0-9_-]{16,})$`).exec(url.pathname)
  if (match === null) return undefined
  return { base: `${url.origin}${match[1] ?? ''}`, token: match[2] ?? '' }
}

function roleOf(entry: RosterEntry, roster: readonly RosterEntry[]): 'leader' | 'follower' {
  const lowest = Math.min(...roster.map(member => member.joinOrdinal))
  return entry.joinOrdinal === lowest ? 'leader' : 'follower'
}

/** Remote-only service holding this platform's side of the agent link. */
export class InterAgentLinkGateway extends TypertRemoteService {
  static inject = ['webServer']

  /** Runtime schema. */
  static Config = z.object({
    publicUrl: z.string(),
    label: z.string(),
  }) as z<Config>

  private readonly config: Config
  private readonly platformId = randomUUID()
  private token: string | undefined
  private hosted: RosterEntry[] = []
  private joined: JoinedLink | undefined

  /**
   * @param ctx - the providing plugin's context.
   * @param config - optional public URL and label.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'interAgentLink')
    this.config = config
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: JOIN_ROUTE,
      handler: (req, res) => this.handle(req, res),
    }), `inter-agent-link: ${JOIN_ROUTE}`)
  }

  private get label(): string {
    return cleanLabel(this.config.label, hostname())
  }

  /** Base URL other platforms use to reach this one, and whether that is only this machine. */
  private reachability(): { base: string; reach: 'local' | 'network' } {
    const configured = this.config.publicUrl?.trim().replace(/\/+$/, '')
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
    return { base: `http://${host.includes(':') ? `[${host}]` : host}:${server.port}`, reach: isLoopback(host) ? 'local' : 'network' }
  }

  /** Answer one request on the join route; the token in the path is the only credential. */
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const pathname = new URL(String(req.url), 'http://localhost').pathname
    const presented = pathname.slice(JOIN_ROUTE.length).replace(/^\//, '')
    if (this.token === undefined || presented === '' || !sameToken(presented, this.token)) {
      sendJson(res, 404, { ok: false, error: 'invitation is not open' })
      return
    }
    if (req.method === 'GET') {
      sendJson(res, 200, { members: this.hosted } satisfies HandshakeReply)
      return
    }
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, POST')
      res.end()
      return
    }
    const text = await readBody(req)
    let body: unknown
    try {
      body = text === null ? undefined : JSON.parse(text)
    } catch {
      body = undefined
    }
    const fields = typeof body === 'object' && body !== null ? body as Record<string, unknown> : undefined
    const platformId = fields?.['platformId']
    if (typeof platformId !== 'string' || platformId.length < 8 || platformId.length > 64) {
      sendJson(res, 400, { ok: false, error: 'platformId is required' })
      return
    }
    if (platformId !== this.platformId && !this.hosted.some(member => member.platformId === platformId)) {
      const ordinal = Math.max(...this.hosted.map(member => member.joinOrdinal)) + 1
      this.hosted.push({ platformId, label: cleanLabel(fields?.['label'], 'agent'), joinOrdinal: ordinal })
    }
    sendJson(res, 200, { members: this.hosted } satisfies HandshakeReply)
  }

  /** Refresh a joined platform's roster from the platform it joined; an unreachable host keeps the last roster. */
  private async refreshJoined(link: JoinedLink): Promise<void> {
    try {
      const response = await fetch(`${link.base}${JOIN_ROUTE}/${link.token}`, { signal: AbortSignal.timeout(3000) })
      if (!response.ok) return
      const reply = await response.json() as Partial<HandshakeReply>
      if (Array.isArray(reply.members)) link.members = reply.members
    } catch {
      // The host may be offline; the last roster stays on screen.
    }
  }

  private members(roster: readonly RosterEntry[], selfId: string): InterAgentLinkMember[] {
    return roster.map(entry => ({
      platformId: entry.platformId,
      label: entry.label,
      joinOrdinal: entry.joinOrdinal,
      role: roleOf(entry, roster),
      self: entry.platformId === selfId,
    }))
  }

  /**
   * Report this platform's side of the link.
   * @returns the phase, the invitation while hosting, and the roster.
   */
  @Remote('getState')
  async getState(): Promise<InterAgentLinkState> {
    if (this.token !== undefined) {
      const { base, reach } = this.reachability()
      const members = this.members(this.hosted, this.platformId)
      return {
        phase: 'hosting',
        link: `${base}${JOIN_ROUTE}/${this.token}`,
        reach,
        role: 'leader',
        members,
      }
    }
    if (this.joined !== undefined) {
      await this.refreshJoined(this.joined)
      const members = this.members(this.joined.members, this.platformId)
      return { phase: 'joined', role: members.find(member => member.self)?.role ?? 'follower', members }
    }
    return { phase: 'off', members: [] }
  }

  /**
   * Generate the private invitation and start accepting joins. Calling it while
   * already hosting returns the same invitation.
   * @returns whether the link is open, or why it could not be.
   */
  @Remote('openLink')
  openLink(): Promise<InterAgentActionResult> {
    if (this.joined !== undefined) return Promise.resolve({ ok: false, error: 'leave the link you joined before hosting one' })
    if (this.token === undefined) {
      this.token = randomBytes(24).toString('base64url')
      this.hosted = [{ platformId: this.platformId, label: this.label, joinOrdinal: 0 }]
    }
    return Promise.resolve({ ok: true })
  }

  /**
   * Close the invitation, or leave the link this platform joined.
   * @returns always ok; closing an idle link changes nothing.
   */
  @Remote('closeLink')
  closeLink(): Promise<InterAgentActionResult> {
    this.token = undefined
    this.hosted = []
    this.joined = undefined
    return Promise.resolve({ ok: true })
  }

  /**
   * Join the link another platform opened.
   * @param input - the invitation text.
   * @returns whether the join succeeded, or why it did not.
   */
  @Remote('joinLink')
  async joinLink(input: InterAgentJoinInput): Promise<InterAgentActionResult> {
    if (this.token !== undefined || this.joined !== undefined) return { ok: false, error: 'close the current link before joining another' }
    const invitation = parseInvitation(input.link)
    if (invitation === undefined) return { ok: false, error: 'this is not an InterAgent invitation link' }
    try {
      const response = await fetch(`${invitation.base}${JOIN_ROUTE}/${invitation.token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ platformId: this.platformId, label: this.label }),
        signal: AbortSignal.timeout(HANDSHAKE_TIMEOUT_MS),
      })
      if (response.status === 404) return { ok: false, error: 'the invitation is closed or does not exist' }
      if (!response.ok) return { ok: false, error: `the other platform refused the join (${response.status})` }
      const reply = await response.json() as Partial<HandshakeReply>
      const members = Array.isArray(reply.members) ? reply.members : []
      if (!members.some(member => member.platformId === this.platformId)) return { ok: false, error: 'the other platform did not confirm the join' }
      this.joined = { base: invitation.base, token: invitation.token, members }
      return { ok: true }
    } catch {
      return { ok: false, error: 'the other platform could not be reached' }
    }
  }
}

export default InterAgentLinkGateway
