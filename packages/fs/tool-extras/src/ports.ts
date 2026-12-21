/**
 * The `ports` tool: a bounded view of local TCP listeners and free ports, process detail for
 * named ports, and release of a busy port. Commands run through `ctx.subprocess`; free-port
 * candidates are probed by binding the loopback interface. An agent's `action: "free"` call asks for
 * approval through `tools/pre-execute` before any process is stopped.
 * @module @eddym06/traceagent-tool-extras/ports
 */

import { createServer } from 'node:net'
import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { capture } from './capture.ts'
import { TEXT_OUTPUT } from './text-output.ts'

/** Listeners shown per call, and free candidates offered, when the caller names no limit. */
export const DEFAULT_PORT_LIMIT = 8
/** Largest `limit` one call accepts. */
export const MAX_PORT_LIMIT = 100
/** Most ports one call may inspect by name. */
export const MAX_NAMED_PORTS = 20
/** Most ports one `free` call may stop. */
export const MAX_FREED_PORTS = 5
/** First port offered as free when the caller names none. */
export const DEFAULT_FREE_FROM = 3000
const COMMAND_CHARS = 300
const SNAPSHOT_TIMEOUT_MS = 20_000
const DETAIL_TIMEOUT_MS = 20_000

/** One process listening on a port. */
export interface PortOwner {
  readonly pid: number
  readonly name: string
}

/** One TCP listener, merged across the interfaces the same process listens on. */
export interface Listener {
  readonly port: number
  readonly pid: number
  readonly name: string
  /** True when it is bound to any address other than loopback, so other machines may reach it. */
  readonly exposed: boolean
}

/** Detail of one process, as far as the platform reports it. */
export interface ProcessDetail {
  readonly pid: number
  readonly parentPid?: number
  readonly started?: string
  readonly command?: string
}

/** One listening endpoint as the platform command printed it. */
export interface RawListener {
  readonly port: number
  readonly pid: number
  readonly address: string
  readonly name?: string
}

const LOOPBACK = /^(127\.|\[?::1\]?$|localhost$)/

function splitEndpoint(endpoint: string): { address: string; port: number } | undefined {
  const cut = endpoint.lastIndexOf(':')
  const port = Number(endpoint.slice(cut + 1))
  if (cut < 0 || !Number.isInteger(port) || port < 1) return undefined
  return { address: endpoint.slice(0, cut), port }
}

/**
 * Read the TCP rows of one state from `netstat -ano -p tcp` output (Windows).
 * @param output - captured text.
 * @param state - `LISTENING` or `ESTABLISHED`.
 * @returns one row per matching socket.
 */
export function parseNetstatRows(output: string, state: string): RawListener[] {
  const rows: RawListener[] = []
  for (const line of output.split(/\r?\n/)) {
    const cells = line.trim().split(/\s+/)
    if (cells.length < 5 || cells[0]?.toUpperCase() !== 'TCP' || cells[3]?.toUpperCase() !== state) continue
    const local = splitEndpoint(cells[1] ?? '')
    const pid = Number(cells[4])
    if (local !== undefined && Number.isInteger(pid) && pid > 0) rows.push({ port: local.port, pid, address: local.address })
  }
  return rows
}

/**
 * Find who listens on a TCP port from `netstat -ano` output (Windows).
 * @param output - captured `netstat -ano -p tcp` text.
 * @param port - port to look for.
 * @returns the owning pids, without names.
 */
export function parseNetstat(output: string, port: number): number[] {
  return [...new Set(parseNetstatRows(output, 'LISTENING').filter(row => row.port === port).map(row => row.pid))]
}

/**
 * Read owners from `lsof -Fpc` output (POSIX).
 * @param output - captured `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fpc` text.
 * @returns owners with their command names.
 */
export function parseLsof(output: string): PortOwner[] {
  const owners: PortOwner[] = []
  let pid: number | undefined
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('c') && pid !== undefined && Number.isInteger(pid)) owners.push({ pid, name: line.slice(1) })
  }
  return owners
}

/**
 * Read listeners from `lsof -nP -iTCP -sTCP:LISTEN -Fpcn` output (POSIX).
 * @param output - captured text; a `p` line starts a process, a `c` line names its command, an `n` line gives an endpoint.
 * @returns one row per endpoint.
 */
export function parseLsofListeners(output: string): RawListener[] {
  const rows: RawListener[] = []
  let pid: number | undefined
  let name = 'unknown'
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1))
      name = 'unknown'
    } else if (line.startsWith('c')) {
      name = line.slice(1)
    } else if (line.startsWith('n') && pid !== undefined && Number.isInteger(pid)) {
      const local = splitEndpoint(line.slice(1))
      if (local !== undefined) rows.push({ port: local.port, pid, address: local.address, name })
    }
  }
  return rows
}

/**
 * Count open connections per local port from `lsof -Fn` output of established sockets (POSIX).
 * @param output - captured `lsof -nP -iTCP -sTCP:ESTABLISHED -Fn` text; endpoints look like `local->remote`.
 * @returns connection counts keyed by local port.
 */
export function parseLsofEstablished(output: string): Map<number, number> {
  const counts = new Map<number, number>()
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith('n')) continue
    const local = splitEndpoint(line.slice(1).split('->')[0] ?? '')
    if (local !== undefined) counts.set(local.port, (counts.get(local.port) ?? 0) + 1)
  }
  return counts
}

/**
 * Map pids to image names from `tasklist /FO CSV /NH` output (Windows).
 * @param output - captured text, one quoted CSV row per process.
 * @returns names keyed by pid.
 */
export function parseTasklist(output: string): Map<number, string> {
  const names = new Map<number, string>()
  for (const line of output.split(/\r?\n/)) {
    const match = /^"([^"]+)","(\d+)"/.exec(line.trim())
    if (match !== null) names.set(Number(match[2]), match[1] as string)
  }
  return names
}

/**
 * Read process detail from `ps -o pid=,ppid=,lstart=,args=` output (POSIX).
 * @param output - captured text, one process per line.
 * @returns detail keyed by pid.
 */
export function parsePs(output: string): Map<number, ProcessDetail> {
  const details = new Map<number, ProcessDetail>()
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(line)
    if (match !== null) {
      details.set(Number(match[1]), {
        pid: Number(match[1]),
        parentPid: Number(match[2]),
        started: match[3] as string,
        command: match[4] as string,
      })
    }
  }
  return details
}

/**
 * Read process detail from the compact JSON a `Get-CimInstance Win32_Process` query prints (Windows).
 * @param output - a JSON object or array with `ProcessId`, `ParentProcessId`, `Started`, and `CommandLine`.
 * @returns detail keyed by pid; empty when the text is not that JSON.
 */
export function parseCimProcesses(output: string): Map<number, ProcessDetail> {
  const details = new Map<number, ProcessDetail>()
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    // The query printed nothing or an error text, so there is no detail to report.
    return details
  }
  for (const row of Array.isArray(parsed) ? parsed : [parsed]) {
    const entry = (row ?? {}) as Record<string, unknown>
    if (typeof entry.ProcessId !== 'number') continue
    details.set(entry.ProcessId, {
      pid: entry.ProcessId,
      ...typeof entry.ParentProcessId === 'number' ? { parentPid: entry.ParentProcessId } : {},
      ...typeof entry.Started === 'string' ? { started: entry.Started } : {},
      ...typeof entry.CommandLine === 'string' && entry.CommandLine !== '' ? { command: entry.CommandLine } : {},
    })
  }
  return details
}

/**
 * Merge raw rows into one listener per port and process, sorted by port.
 * @param rows - endpoints as printed by the platform command.
 * @param names - image names by pid, for rows that carry none.
 * @returns the merged listeners.
 */
export function mergeListeners(rows: readonly RawListener[], names: ReadonlyMap<number, string>): Listener[] {
  const merged = new Map<string, Listener>()
  for (const row of rows) {
    const key = `${String(row.port)}:${String(row.pid)}`
    const known = merged.get(key)
    merged.set(key, {
      port: row.port,
      pid: row.pid,
      name: row.name ?? names.get(row.pid) ?? 'unknown',
      exposed: !LOOPBACK.test(row.address) || (known?.exposed ?? false),
    })
  }
  return [...merged.values()].sort((a, b) => a.port - b.port || a.pid - b.pid)
}

async function snapshot(ctx: Context, exec: ToolExecution): Promise<{ listeners: Listener[]; connections: ReadonlyMap<number, number> }> {
  if (process.platform === 'win32') {
    const [netstat, tasks] = await Promise.all([
      capture(ctx, exec, ['netstat', '-ano', '-p', 'tcp'], SNAPSHOT_TIMEOUT_MS),
      capture(ctx, exec, ['tasklist', '/FO', 'CSV', '/NH'], SNAPSHOT_TIMEOUT_MS),
    ])
    const connections = new Map<number, number>()
    for (const row of parseNetstatRows(netstat.stdout, 'ESTABLISHED')) connections.set(row.port, (connections.get(row.port) ?? 0) + 1)
    return { listeners: mergeListeners(parseNetstatRows(netstat.stdout, 'LISTENING'), parseTasklist(tasks.stdout)), connections }
  }
  const [listening, established] = await Promise.all([
    capture(ctx, exec, ['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], SNAPSHOT_TIMEOUT_MS),
    capture(ctx, exec, ['lsof', '-nP', '-iTCP', '-sTCP:ESTABLISHED', '-Fn'], SNAPSHOT_TIMEOUT_MS),
  ])
  return {
    listeners: mergeListeners(parseLsofListeners(listening.stdout), new Map()),
    connections: parseLsofEstablished(established.stdout),
  }
}

async function processDetails(ctx: Context, exec: ToolExecution, pids: readonly number[]): Promise<Map<number, ProcessDetail>> {
  if (pids.length === 0) return new Map()
  if (process.platform === 'win32') {
    const filter = pids.map(pid => `ProcessId=${String(pid)}`).join(' or ')
    const query = `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,@{n='Started';e={$_.CreationDate.ToString('s')}},CommandLine | ConvertTo-Json -Compress`
    const result = await capture(ctx, exec, ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', query], DETAIL_TIMEOUT_MS)
    return parseCimProcesses(result.stdout)
  }
  const result = await capture(ctx, exec, ['ps', '-o', 'pid=,ppid=,lstart=,args=', '-p', pids.join(',')], DETAIL_TIMEOUT_MS)
  return parsePs(result.stdout)
}

/**
 * Whether a TCP port can be bound on the loopback interface right now.
 * @param port - port to probe.
 * @returns true when the bind succeeded.
 */
export function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => { resolve(false) })
    probe.listen(port, '127.0.0.1', () => { probe.close(() => { resolve(true) }) })
  })
}

/**
 * Collect free ports at or above `from`, in ascending order.
 * @param from - first port to consider.
 * @param count - how many free ports to return at most.
 * @param taken - ports known to be listening, skipped without probing.
 * @returns the free ports found before the scan budget or the port range ran out.
 */
export async function findFreePorts(from: number, count: number, taken: ReadonlySet<number>): Promise<number[]> {
  const free: number[] = []
  const last = Math.min(65535, from + count * 20 + taken.size)
  for (let port = from; port <= last && free.length < count; port += 1) {
    if (!taken.has(port) && await canBind(port)) free.push(port)
  }
  return free
}

function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer from ${String(min)} to ${String(max)}`)
  }
  return value
}

function namedPorts(value: unknown, max: number): number[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('name the ports to act on with `ports`')
  if (value.length > max) throw new Error(`name at most ${String(max)} ports per call`)
  return [...new Set(value.map(port => integer(port, 'port', 1, 65535)))]
}

function describeOwner(listener: Listener): string {
  return `${listener.name} (pid ${String(listener.pid)})${listener.exposed ? ' [all interfaces]' : ' [local only]'}`
}

function describeNamed(
  port: number,
  owners: readonly Listener[],
  connections: ReadonlyMap<number, number>,
  details: ReadonlyMap<number, ProcessDetail>,
): string {
  if (owners.length === 0) return `Port ${String(port)}: free.`
  const open = connections.get(port) ?? 0
  const lines = [`Port ${String(port)}: in use, ${String(open)} open connection${open === 1 ? '' : 's'}.`]
  for (const owner of owners) {
    const detail = details.get(owner.pid)
    const facts = [
      describeOwner(owner),
      detail?.parentPid === undefined ? '' : `parent pid ${String(detail.parentPid)}`,
      detail?.started === undefined ? '' : `started ${detail.started}`,
    ].filter(fact => fact !== '')
    lines.push(`  ${facts.join(', ')}`)
    if (detail?.command !== undefined) {
      const command = detail.command.length > COMMAND_CHARS ? `${detail.command.slice(0, COMMAND_CHARS)}…` : detail.command
      lines.push(`  command: ${command}`)
    }
  }
  return lines.join('\n')
}

function stopOwners(port: number, owners: readonly Listener[]): string {
  if (owners.length === 0) return `Port ${String(port)} is already free.`
  const protectedPids = new Set([process.pid, process.ppid])
  const stopped: string[] = []
  const refused: string[] = []
  for (const owner of owners) {
    if (protectedPids.has(owner.pid)) {
      refused.push(`${owner.name} (pid ${String(owner.pid)}) is the harness or its parent`)
      continue
    }
    try {
      process.kill(owner.pid)
      stopped.push(`${owner.name} (pid ${String(owner.pid)})`)
    } catch (error: unknown) {
      refused.push(`${owner.name} (pid ${String(owner.pid)}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const outcome = [stopped.length > 0 ? `stopped ${stopped.join(', ')}` : '', refused.length > 0 ? `not stopped: ${refused.join('; ')}` : ''].filter(Boolean).join('; ')
  return `Port ${String(port)}: ${outcome}.`
}

function summarize(listeners: readonly Listener[], free: readonly number[], from: number, limit: number, offset: number): string {
  const shown = listeners.slice(offset, offset + limit)
  const end = offset + shown.length
  const header = shown.length === 0
    ? `Listening ports: ${String(listeners.length)}.`
    : `Listening ports: ${String(listeners.length)}, showing ${String(offset + 1)}-${String(end)}${end < listeners.length ? ` (offset ${String(end)} for more)` : ''}:`
  const lines = [header, ...shown.map(listener => `  ${String(listener.port)}  ${describeOwner(listener)}`)]
  lines.push(free.length === 0
    ? `No free port found from ${String(from)}.`
    : `Free from ${String(from)}: ${free.join(', ')}${free.length === limit ? ' (pass a higher from or limit for more)' : ''}`)
  return lines.join('\n')
}

/** The verdict for one `ports` call: run it, or ask first. */
export type PortsDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'ask'; readonly reason: string }

/**
 * Review one `ports` call before it runs.
 * @param args - the call's arguments as the model sent them.
 * @returns `ask` with the reason the user reads for `action: "free"`; `allow` for every read-only call.
 */
export function reviewPortsCall(args: Readonly<Record<string, unknown>>): PortsDecision {
  if (args.action !== 'free') return { kind: 'allow' }
  const named = Array.isArray(args.ports) ? args.ports.filter((port): port is number => typeof port === 'number') : []
  // Calls naming no valid port are refused by the tool itself, before any process is stopped.
  if (named.length === 0) return { kind: 'allow' }
  const list = [...new Set(named)].map(String).join(', ')
  return { kind: 'ask', reason: `Stop the process listening on port${named.length === 1 ? '' : 's'} ${list}` }
}

/**
 * Turn an agent's allowed `ports` call that frees ports into an approval question. Agent-less calls
 * are not reviewed, because no session routes their question to a user; whether the question reaches
 * the user follows the session's approval policy and permission preset.
 * @param ctx - plugin context.
 */
function registerPortsReview(ctx: Context): void {
  ctx.on('tools/pre-execute', async (exec, next) => {
    const verdict = await next()
    if (verdict.kind !== 'allow' || exec.name !== 'ports' || exec.agent === undefined) return verdict
    const review = reviewPortsCall(exec.arguments as Readonly<Record<string, unknown>>)
    return review.kind === 'ask' ? review : verdict
  })
}

/**
 * Register the `ports` tool and the approval review for its `free` action.
 * @param ctx - plugin context carrying `ctx.tools` and `ctx.subprocess`.
 */
export function registerPortsTool(ctx: Context): void {
  registerPortsReview(ctx)
  ctx.tools.register(defineTool({
    name: 'ports',
    description: 'Inspect local TCP ports. With no arguments it lists a few listening ports (port, process, pid, whether other machines can reach it) and the first free ports from `from`; pass `limit`, `offset`, or a higher `from` for more. Pass `ports` to investigate specific ports: free or busy, the owning process, its command line, parent pid, start time, and open connections. Use it when a dev server fails with EADDRINUSE or "port already in use". `action: "free"` stops the process listening on the named ports so a server can start there; it asks the user first and never acts on this harness; prefer another port when the owner is something the user runs deliberately.',
    parameters: {
      action: { type: 'string', enum: ['status', 'free'], description: 'status (default) only reads; free stops the listeners of the named `ports`.' },
      ports: { type: 'array', items: { type: 'number' }, description: `Ports to investigate or free, 1 to 65535. At most ${String(MAX_NAMED_PORTS)} for status and ${String(MAX_FREED_PORTS)} for free.` },
      from: { type: 'number', description: `First port to consider when listing free ports. Defaults to ${String(DEFAULT_FREE_FROM)}.` },
      limit: { type: 'number', description: `Most listeners and free ports to show. Defaults to ${String(DEFAULT_PORT_LIMIT)}, at most ${String(MAX_PORT_LIMIT)}.` },
      offset: { type: 'number', description: 'Listeners to skip, for the next page of the listening list.' },
    },
    output: TEXT_OUTPUT,
    async execute(args: { action?: 'status' | 'free'; ports?: number[]; from?: number; limit?: number; offset?: number }, exec) {
      const { listeners, connections } = await snapshot(ctx, exec)
      if (args.action === 'free') {
        const wanted = namedPorts(args.ports, MAX_FREED_PORTS)
        return { text: wanted.map(port => stopOwners(port, listeners.filter(listener => listener.port === port))).join('\n') }
      }
      if (args.ports !== undefined) {
        const wanted = namedPorts(args.ports, MAX_NAMED_PORTS)
        const owners = wanted.flatMap(port => listeners.filter(listener => listener.port === port))
        const details = await processDetails(ctx, exec, [...new Set(owners.map(owner => owner.pid))])
        return { text: wanted.map(port => describeNamed(port, owners.filter(owner => owner.port === port), connections, details)).join('\n') }
      }
      const limit = args.limit === undefined ? DEFAULT_PORT_LIMIT : integer(args.limit, 'limit', 1, MAX_PORT_LIMIT)
      const offset = args.offset === undefined ? 0 : integer(args.offset, 'offset', 0, Number.MAX_SAFE_INTEGER)
      const from = args.from === undefined ? DEFAULT_FREE_FROM : integer(args.from, 'from', 1, 65535)
      const free = await findFreePorts(from, limit, new Set(listeners.map(listener => listener.port)))
      return { text: summarize(listeners, free, from, limit, offset) }
    },
  }))
}
