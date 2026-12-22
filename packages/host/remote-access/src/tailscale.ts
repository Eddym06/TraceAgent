/**
 * The Tailscale CLI as this installation uses it: where the executable lives,
 * what its `--json` output says about this machine, and which `serve` entry
 * points at this server. Everything here is a read or one child process; the
 * lifetime of sign-ins and publications belongs to `tailnet.ts`.
 * @module @eddym06/traceagent-host-remote-access
 */

import { join } from 'node:path'
import z from '@eddym06/schemastery'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessHandle, SubprocessOutputReader, SubprocessRuntime } from '@eddym06/traceagent-subprocess'
import type { TailnetAccount, TailnetPhase, TailnetPhone } from './types.ts'

/** Largest `status --json` retained; a tailnet with many peers stays well below it. */
const MAX_OUTPUT_BYTES = 4_000_000

/** Deployment settings of the Tailscale integration, as they appear in cordis.yml. */
export interface TailscaleConfig {
  /** Executable: a bare PATH name or an absolute path. Default: `tailscale`, then the platform's install folders. */
  command?: string
  /** Tailnet HTTPS port the server is published on. Default: 443. */
  httpsPort?: number
  /** Deadline in milliseconds for one status or settings command. Default: 10000. */
  commandTimeoutMs?: number
  /** How long to wait for a sign-in or permission link before answering without it. Default: 15000. */
  urlTimeoutMs?: number
  /** How long a sign-in or permission request stays open for the person to finish. Default: 600000. */
  pendingTimeoutMs?: number
  /** Termination grace in milliseconds. Default: 2000. */
  graceMs?: number
  /** Pattern of the link the CLI prints when the person has to approve something in a browser. */
  authUrlPattern?: string
}

/** Schema for {@link TailscaleConfig}; the one place its defaults are written down. */
export const TailscaleConfigSchema: z<TailscaleConfig> = z.object({
  command: z.string(),
  httpsPort: z.natural().min(1).max(65_535).default(443),
  commandTimeoutMs: z.natural().min(1).default(10_000),
  urlTimeoutMs: z.natural().min(1).default(15_000),
  pendingTimeoutMs: z.natural().min(1).default(600_000),
  graceMs: z.natural().min(1).default(2_000),
  authUrlPattern: z.string().default(String.raw`https://[^\s"']+/(?:a|f|register)/[^\s"']+`),
})

/** {@link TailscaleConfig} with every default applied. */
export type TailscaleSpec = Required<Omit<TailscaleConfig, 'command' | 'authUrlPattern'>> & {
  readonly command: string | undefined
  readonly authUrl: RegExp
}

/**
 * Apply the defaults and refuse a pattern that does not compile.
 * @param config - the settings, possibly empty.
 * @returns the complete settings.
 * @throws when `authUrlPattern` is not a regular expression.
 */
export function resolveTailscaleSpec(config: TailscaleConfig): TailscaleSpec {
  const resolved = TailscaleConfigSchema(config) as Required<TailscaleConfig>
  let authUrl: RegExp
  try {
    authUrl = new RegExp(resolved.authUrlPattern, 'u')
  } catch {
    throw new Error(
      `remote-access: tailscale authUrlPattern ${JSON.stringify(resolved.authUrlPattern)} is not a valid regular expression`,
    )
  }
  return {
    command: config.command,
    httpsPort: resolved.httpsPort,
    commandTimeoutMs: resolved.commandTimeoutMs,
    urlTimeoutMs: resolved.urlTimeoutMs,
    pendingTimeoutMs: resolved.pendingTimeoutMs,
    graceMs: resolved.graceMs,
    authUrl,
  }
}

/**
 * Where to look for the CLI. A process started before Tailscale was installed
 * keeps its old PATH, so the installers' own folders are tried as well.
 * @param command - configured executable, which replaces the search.
 * @param platform - `process.platform` of this host.
 * @param env - process environment, for the Windows program folders.
 * @returns candidates in the order to try them.
 */
export function tailscaleCandidates(
  command: string | undefined, platform: NodeJS.Platform, env: NodeJS.ProcessEnv,
): string[] {
  if (command !== undefined) return [command]
  if (platform === 'win32') {
    return ['tailscale', join(env.ProgramFiles ?? String.raw`C:\Program Files`, 'Tailscale', 'tailscale.exe')]
  }
  if (platform === 'darwin') {
    return ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']
  }
  return ['tailscale', '/usr/bin/tailscale', '/usr/local/bin/tailscale']
}

/** Exit facts and output of one finished command. */
export interface TailscaleRun {
  /** Exit code; null when the command was terminated. */
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

/**
 * Run one command to completion under a deadline.
 * @param runtime - subprocess provider that owns the child.
 * @param executable - resolved CLI path.
 * @param args - CLI arguments.
 * @param spec - deadlines and grace.
 * @returns the exit code and both streams.
 */
export async function runTailscale(
  runtime: SubprocessRuntime, executable: string, args: readonly string[], spec: TailscaleSpec,
): Promise<TailscaleRun> {
  const handle = runtime.spawn({
    argv: [executable, ...args],
    cwd: process.cwd(),
    stdio: { stdin: 'ignore', stdout: { maxBytes: MAX_OUTPUT_BYTES }, stderr: { maxBytes: MAX_OUTPUT_BYTES } },
    graceMs: spec.graceMs,
    signal: AbortSignal.timeout(spec.commandTimeoutMs),
    ...hostBinaryContainment(),
  })
  const outcome = await handle.done
  return { code: outcome.exitCode, stdout: readAll(handle, 'stdout'), stderr: readAll(handle, 'stderr') }
}

function readAll(handle: SubprocessHandle, stream: 'stdout' | 'stderr'): string {
  // Both streams were spawned in collect mode.
  return (handle.collected[stream] as SubprocessOutputReader).readFrom(0).text
}

/**
 * Last non-empty line of CLI output, which is what a failure reports.
 * @param text - the collected streams.
 * @returns the line, or an empty string.
 */
export function lastLine(text: string): string {
  return text.split(/\r?\n/u).map(line => line.trim()).filter(line => line !== '').at(-1) ?? ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Parse one command's JSON output.
 * @param output - stdout of a `--json` command.
 * @returns the value, or undefined when it is not JSON.
 */
export function parseJson(output: string): unknown {
  try {
    return JSON.parse(output) as unknown
  } catch {
    // A CLI that printed a warning instead of JSON has no facts to report.
    return undefined
  }
}

/** What `status --json` says about this machine. */
export interface TailnetFacts {
  /** `ready` means connected and able to publish; publication is judged separately. */
  readonly phase: Extract<TailnetPhase, 'not-running' | 'needs-login' | 'needs-approval' | 'stopped' | 'starting' | 'dns-off' | 'ready'>
  /** MagicDNS name without the trailing dot; empty until connected. */
  readonly dnsName: string
  readonly login: string
  readonly tailnet: string
  /** Whether the tailnet issues HTTPS certificates for this machine. */
  readonly httpsReady: boolean
  /** Sign-in link the daemon is waiting on, when it holds one. */
  readonly authUrl: string
  /** Phones in this tailnet. */
  readonly phones: readonly TailnetPhone[]
}

const PHASE_BY_STATE: Readonly<Record<string, TailnetFacts['phase']>> = {
  NeedsLogin: 'needs-login',
  NeedsMachineAuth: 'needs-approval',
  Stopped: 'stopped',
  // The Windows service without its app: nothing is loaded until the app opens.
  NoState: 'not-running',
  Starting: 'starting',
  Running: 'ready',
}

/**
 * Read the fields of `tailscale status --json` this installation acts on.
 * @param value - parsed JSON.
 * @returns the facts, or undefined when the output has no known backend state.
 */
export function readStatus(value: unknown): TailnetFacts | undefined {
  const status = record(value)
  const phase = PHASE_BY_STATE[text(status.BackendState)]
  if (phase === undefined) return undefined
  const self = record(status.Self)
  const tailnet = record(status.CurrentTailnet)
  const user = record(record(status.User)[String(self.UserID)])
  const dnsName = text(self.DNSName).replace(/\.$/u, '')
  const phones = Object.values(record(status.Peer)).map(record)
    .filter(peer => peer.OS === 'android' || peer.OS === 'iOS')
    .map((peer): TailnetPhone => ({
      name: text(peer.HostName) === 'localhost' ? text(peer.DNSName).replace(/\..*$/u, '') : text(peer.HostName),
      os: peer.OS === 'iOS' ? 'ios' : 'android',
      online: peer.Online === true,
    }))
  const named = phase !== 'ready' || (tailnet.MagicDNSEnabled === true && dnsName !== '')
  return {
    phase: named ? phase : 'dns-off',
    dnsName,
    login: text(user.LoginName),
    tailnet: text(tailnet.Name),
    httpsReady: Array.isArray(status.CertDomains) && status.CertDomains.length > 0,
    authUrl: text(status.AuthURL),
    phones,
  }
}

/**
 * Read `tailscale switch --list --json`: every account signed in on this machine.
 * @param value - parsed JSON.
 * @returns the accounts, empty when the output is not the expected list.
 */
export function readAccounts(value: unknown): TailnetAccount[] {
  if (!Array.isArray(value)) return []
  return value.map(record).filter(entry => text(entry.id) !== '').map(entry => ({
    id: text(entry.id),
    account: text(entry.account) === '' ? text(entry.nickname) : text(entry.account),
    tailnet: text(entry.tailnet),
    current: entry.selected === true,
  }))
}

/** What occupies the tailnet HTTPS port this installation publishes on. */
export type ServeEntry =
  /** Nothing is configured there. */
  | { readonly kind: 'free' }
  /** A private proxy to a port on this machine's loopback. */
  | { readonly kind: 'loopback'; readonly port: number }
  /** Anything else: another program's configuration, or a public (Funnel) one. */
  | { readonly kind: 'other' }

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/**
 * Read `tailscale serve status --json` for one tailnet address.
 * @param value - parsed JSON; `{}` when nothing is configured.
 * @param dnsName - this machine's MagicDNS name.
 * @param httpsPort - tailnet port in question.
 * @returns what the port serves.
 */
export function readServe(value: unknown, dnsName: string, httpsPort: number): ServeEntry {
  const config = record(value)
  const key = `${dnsName}:${String(httpsPort)}`
  const tcp = record(config.TCP)[String(httpsPort)]
  const web = record(config.Web)[key]
  if (tcp === undefined && web === undefined) return { kind: 'free' }
  if (record(config.AllowFunnel)[key] === true) return { kind: 'other' }
  const handlers = record(record(web).Handlers)
  const proxy = text(record(handlers['/']).Proxy)
  if (Object.keys(handlers).length !== 1 || proxy === '') return { kind: 'other' }
  try {
    const target = new URL(proxy.includes('://') ? proxy : `http://${proxy}`)
    if (!LOOPBACK.has(target.hostname) || target.port === '') return { kind: 'other' }
    return { kind: 'loopback', port: Number(target.port) }
  } catch {
    // An unparsable target is not one this installation wrote.
    return { kind: 'other' }
  }
}

/**
 * Whether a failed command failed because the Tailscale service is not running.
 * @param output - stderr and stdout of the command.
 * @returns true for the CLI's "cannot reach the daemon" messages.
 */
export function isDaemonDown(output: string): boolean {
  return /failed to connect to local tailscale|doesn't appear to be running|is the Tailscale service running/iu.test(output)
}
