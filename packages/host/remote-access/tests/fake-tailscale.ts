/**
 * A stand-in for the `tailscale` CLI behind the subprocess provider. Its JSON
 * and messages follow what CLI 1.106.4 printed on Windows.
 */
import { PassThrough } from 'node:stream'
import { vi } from 'vitest'
import type { SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec } from '@eddym06/traceagent-subprocess'

export const DNS = 'studio.tail0000.ts.net'
export const DOWN = 'failed to connect to local tailscaled process; is the Tailscale service running?\n'
export const HTTPS_PAGE = 'https://login.tailscale.com/f/serve?node=nZpjog1iyz11CNTRL'
export const LOGIN_PAGE = 'https://login.tailscale.com/a/1a2b3c4d5e6f'

/** One waiting command (`login`, `up`, or a `serve` that needs approval). */
export interface FakeWaiting {
  readonly args: string
  readonly stdout: PassThrough
  readonly stderr: PassThrough
  finish: (code: number) => void
  fail: (error: Error) => void
  readonly terminated: () => boolean
}

/** The machine the fake CLI describes; a test changes it between calls. */
export interface FakeMachine {
  installed: boolean
  daemon: boolean
  state: string
  magicDns: boolean
  certs: boolean
  authUrl: string
  /** Proxy target of port 443, or undefined when nothing is served. */
  served: string | undefined
  funnel: boolean
  accounts: { id: string; account: string; tailnet: string; selected: boolean; nickname?: string }[]
  peers: Record<string, unknown>[]
  /** Overrides for one command line: its exit code and output. */
  replies: Map<string, { code: number | null; stdout?: string; stderr?: string } | Error>
  /** How a waiting command behaves as soon as it is spawned. */
  onWaiting: (child: FakeWaiting) => void
}

export function status(machine: FakeMachine): string {
  return JSON.stringify({
    Version: '1.106.4',
    BackendState: machine.state,
    AuthURL: machine.authUrl,
    Self: { DNSName: `${DNS}.`, HostName: 'Studio', OS: 'windows', UserID: 7 },
    CurrentTailnet: { Name: 'ana@example.com', MagicDNSSuffix: 'tail0000.ts.net', MagicDNSEnabled: machine.magicDns },
    CertDomains: machine.certs ? [DNS] : null,
    User: { 7: { LoginName: 'ana@example.com', DisplayName: 'Ana' } },
    Peer: Object.fromEntries(machine.peers.map((peer, index) => [`nodekey:${String(index)}`, peer])),
  })
}

function serveJson(machine: FakeMachine): string {
  if (machine.served === undefined) return '{}'
  return JSON.stringify({
    TCP: { 443: { HTTPS: true } },
    Web: { [`${DNS}:443`]: { Handlers: { '/': { Proxy: machine.served } } } },
    ...machine.funnel ? { AllowFunnel: { [`${DNS}:443`]: true } } : {},
  })
}

export function fakeTailscale(overrides: Partial<FakeMachine> = {}) {
  const machine: FakeMachine = {
    installed: true,
    daemon: true,
    state: 'Running',
    magicDns: true,
    certs: true,
    authUrl: '',
    served: undefined,
    funnel: false,
    accounts: [{ id: 'fd0a', account: 'ana@example.com', tailnet: 'ana@example.com', selected: true }],
    peers: [],
    replies: new Map(),
    onWaiting: () => {},
    ...overrides,
  }
  const calls: string[] = []
  const waiting: FakeWaiting[] = []
  const answer = (args: string): { code: number | null; stdout?: string; stderr?: string } => {
    const override = machine.replies.get(args)
    if (override instanceof Error) throw override
    if (override !== undefined) return override
    if (!machine.daemon) return { code: 1, stderr: DOWN }
    if (args === 'status --json') return { code: 0, stdout: status(machine) }
    if (args === 'switch --list --json') return { code: 0, stdout: JSON.stringify(machine.accounts) }
    if (args === 'serve status --json') return { code: 0, stdout: serveJson(machine) }
    if (args === 'serve --https=443 off') machine.served = undefined
    if (args === 'logout') machine.state = 'NeedsLogin'
    if (args.startsWith('switch ')) {
      for (const account of machine.accounts) account.selected = args === `switch ${account.id}`
      machine.state = 'Running'
    }
    return { code: 0 }
  }
  const handle = (spec: SubprocessSpawnSpec): SubprocessHandle => {
    const args = spec.argv.slice(1).join(' ')
    calls.push(args)
    const interactive = spec.stdio.stdout === 'pipe'
    let settle: (outcome: SubprocessOutcome) => void = () => {}
    let break_: (error: Error) => void = () => {}
    const done = new Promise<SubprocessOutcome>((resolve, reject) => {
      settle = resolve
      break_ = reject
    })
    let terminated = false
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const collected: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' }
    const terminate = (): void => {
      terminated = true
      settle({ exitCode: null, signal: 'SIGTERM' })
    }
    if (interactive) {
      const child: FakeWaiting = {
        args,
        stdout,
        stderr,
        finish: (code) => { settle({ exitCode: code, signal: null }) },
        fail: (error) => { break_(error) },
        terminated: () => terminated,
      }
      waiting.push(child)
      // A `serve` on a tailnet with HTTPS applies at once, as the real CLI does.
      if (args.startsWith('serve --bg') && machine.certs) {
        machine.served = args.split(' ').at(-1)
        settle({ exitCode: 0, signal: null })
      } else queueMicrotask(() => { machine.onWaiting(child) })
    } else {
      queueMicrotask(() => {
        try {
          const reply = answer(args)
          if (args.startsWith('serve --bg') && reply.code === 0) machine.served = args.split(' ').at(-1)
          collected.stdout = reply.stdout ?? ''
          collected.stderr = reply.stderr ?? ''
          settle({ exitCode: reply.code, signal: null })
        } catch (error) {
          break_(error as Error)
        }
      })
    }
    const reader = (stream: 'stdout' | 'stderr') => ({
      readFrom: () => ({ text: collected[stream], nextOffset: 0, lossy: false }),
    })
    return {
      stdin: undefined,
      stdout: interactive ? stdout : undefined,
      stderr: interactive ? stderr : undefined,
      collected: interactive ? {} : { stdout: reader('stdout'), stderr: reader('stderr') },
      done,
      terminate,
      waitForExit: () => Promise.resolve(true),
    }
  }
  const runtime = {
    resolveExecutable: vi.fn((program: string) => (machine.installed
      ? Promise.resolve(`/usr/bin/${program}`)
      : Promise.reject(new Error('not found')))),
    spawn: vi.fn(handle),
  }
  return { runtime, machine, calls, waiting }
}
