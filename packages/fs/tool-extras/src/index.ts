/**
 * Model-facing extras: read office and binary documents as Markdown through
 * the `markitdown` command, and inspect or free a busy local TCP port.
 * Every command runs through `ctx.subprocess`, so cancellation and
 * environment scrubbing follow the harness.
 * @module @eddym06/traceagent-tool-extras
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-fs'
import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { prepareTrace, readTrace } from './trace.ts'
import { dshHomePath } from '@eddym06/traceagent-home-paths'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessSpawnSpec } from '@eddym06/traceagent-subprocess'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-extras'

/** Services required by this plugin. */
export const inject = ['tools', 'subprocess', 'fs']

/** Characters of converted Markdown returned when the caller names no limit. */
export const DEFAULT_MAX_CHARS = 60_000
/** Time allowed for one conversion. */
const CONVERT_TIMEOUT_MS = 120_000
const STDOUT_MAX_BYTES = 8_000_000
const STDERR_MAX_BYTES = 64_000

/** One process listening on a port. */
export interface PortOwner {
  readonly pid: number
  readonly name: string
}

/** Result of a captured command. */
interface Captured {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** The executable could not be started (not installed or not on PATH). */
  readonly missing: boolean
}

async function capture(ctx: Context, exec: ToolExecution, argv: string[], timeoutMs: number, cwd?: string): Promise<Captured> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  const onAbort = (): void => { controller.abort() }
  exec.signal.addEventListener('abort', onAbort, { once: true })
  try {
    const spec: SubprocessSpawnSpec = {
      argv,
      cwd: cwd ?? process.cwd(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: STDOUT_MAX_BYTES }, stderr: { maxBytes: STDERR_MAX_BYTES } },
      graceMs: 2000,
      ...hostBinaryContainment(),
      signal: controller.signal,
    }
    const handle = ctx.subprocess.spawn(spec)
    const outcome = await handle.done
    return {
      exitCode: outcome.exitCode,
      stdout: handle.collected.stdout?.readFrom(0).text ?? '',
      stderr: handle.collected.stderr?.readFrom(0).text ?? '',
      missing: false,
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    if (/ENOENT|not found|not an executable|cannot find|could not be (found|resolved)|spawn/i.test(message) && !exec.signal.aborted) {
      return { exitCode: null, stdout: '', stderr: message, missing: true }
    }
    throw error
  } finally {
    clearTimeout(timer)
    exec.signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Find who listens on a TCP port from `netstat -ano` output (Windows).
 * @param output - captured `netstat -ano -p tcp` text.
 * @param port - port to look for.
 * @returns the owning pids, without names.
 */
export function parseNetstat(output: string, port: number): number[] {
  const pids = new Set<number>()
  for (const line of output.split(/\r?\n/)) {
    const cells = line.trim().split(/\s+/)
    if (cells.length < 5 || cells[0]?.toUpperCase() !== 'TCP' || cells[3]?.toUpperCase() !== 'LISTENING') continue
    const local = cells[1] ?? ''
    if (local.slice(local.lastIndexOf(':') + 1) !== String(port)) continue
    const pid = Number(cells[4])
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return [...pids]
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

async function processName(ctx: Context, exec: ToolExecution, pid: number): Promise<string> {
  const result = await capture(ctx, exec, ['tasklist', '/FI', `PID eq ${String(pid)}`, '/FO', 'CSV', '/NH'], 15_000)
  const first = result.stdout.trim().split(/\r?\n/)[0] ?? ''
  const match = /^"([^"]+)"/.exec(first)
  return match?.[1] ?? 'unknown'
}

/** List the processes listening on a TCP port. */
export async function portOwners(ctx: Context, exec: ToolExecution, port: number): Promise<PortOwner[]> {
  if (process.platform === 'win32') {
    const result = await capture(ctx, exec, ['netstat', '-ano', '-p', 'tcp'], 20_000)
    const pids = parseNetstat(result.stdout, port)
    return await Promise.all(pids.map(async pid => ({ pid, name: await processName(ctx, exec, pid) })))
  }
  const result = await capture(ctx, exec, ['lsof', '-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-Fpc'], 20_000)
  return parseLsof(result.stdout)
}

function assertPort(port: unknown): number {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port must be an integer from 1 to 65535')
  return port
}

/**
 * The markitdown executable the installer placed in the harness home, when there is one.
 * @returns its absolute path, or undefined.
 */
export function localMarkitdown(): string | undefined {
  const dir = dshHomePath('tools', 'venv', process.platform === 'win32' ? 'Scripts' : 'bin')
  const path = join(dir, process.platform === 'win32' ? 'markitdown.exe' : 'markitdown')
  return existsSync(path) ? path : undefined
}

/**
 * Convert a document with markitdown, falling back to `python -m markitdown`.
 * @param ctx - plugin context.
 * @param exec - tool execution.
 * @param file - absolute path of the document.
 * @returns the Markdown text.
 */
export async function convertDocument(ctx: Context, exec: ToolExecution, file: string): Promise<string> {
  // The installer puts markitdown in a private virtual environment under the
  // harness home; prefer it, then fall back to whatever is on PATH.
  const local = localMarkitdown()
  let result = await capture(ctx, exec, [local ?? 'markitdown', file], CONVERT_TIMEOUT_MS)
  if (result.missing && local !== undefined) result = await capture(ctx, exec, ['markitdown', file], CONVERT_TIMEOUT_MS)
  if (result.missing) result = await capture(ctx, exec, [process.platform === 'win32' ? 'python' : 'python3', '-m', 'markitdown', file], CONVERT_TIMEOUT_MS)
  if (result.missing || (result.exitCode !== 0 && /No module named markitdown/i.test(result.stderr))) {
    throw new Error('markitdown is not installed. Install it with: pip install "markitdown[all]"  (see https://github.com/microsoft/markitdown), then try again.')
  }
  if (result.exitCode !== 0) throw new Error(`markitdown failed (exit ${String(result.exitCode)}): ${result.stderr.trim().slice(0, 600)}`)
  return result.stdout
}

/** Register the tools. */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'read_document',
    description: 'Read a PDF, Word, Excel, PowerPoint, HTML, CSV, JSON, image (text and metadata), audio (transcript) or ZIP file as Markdown using markitdown. Use it for files the plain read tool cannot show as text. Output is capped; pass a higher max_chars for a longer document.',
    parameters: {
      path: { type: 'string', required: true, description: 'File to convert, relative to the workspace or absolute.' },
      max_chars: { type: 'number', description: `Most characters to return. Defaults to ${String(DEFAULT_MAX_CHARS)}.` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { path: { type: 'string', required: true }, chars: { type: 'number', required: true }, truncated: { type: 'boolean', required: true }, markdown: { type: 'string', required: true } },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.markdown}${value.truncated ? `\n\n[... truncated at ${String(value.markdown.length)} of ${String(value.chars)} characters; pass a larger max_chars for more ...]` : ''}`,
      }],
    },
    async execute(args: { path: string; max_chars?: number }, exec) {
      const cwd = exec.agent?.session.header.cwd
      const root = await ctx.fs.resolve(cwd === undefined || cwd.length === 0 ? '.' : cwd, { signal: exec.signal })
      const target = await ctx.fs.resolve(args.path, { cwd: ctx.fs.processPath(root), signal: exec.signal })
      if (!ctx.fs.contains(root, target)) throw new Error(`read_document: path is outside the workspace: ${target.displayPath}`)
      const info = await ctx.fs.stat(target, exec.signal)
      if (info?.type !== 'file') throw new Error(`read_document: not a file: ${target.displayPath}`)
      const markdown = await convertDocument(ctx, exec, ctx.fs.processPath(target))
      const limit = Math.max(1000, Math.floor(args.max_chars ?? DEFAULT_MAX_CHARS))
      return { path: target.displayPath, chars: markdown.length, truncated: markdown.length > limit, markdown: markdown.slice(0, limit) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'port_status',
    description: 'Show which process, if any, is listening on a local TCP port. Use it when a dev server fails with EADDRINUSE or "port already in use".',
    parameters: { port: { type: 'number', required: true, description: 'TCP port, 1 to 65535.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args: { port: number }, exec) {
      const port = assertPort(args.port)
      const owners = await portOwners(ctx, exec, port)
      return { text: owners.length === 0 ? `Port ${String(port)} is free.` : `Port ${String(port)} is in use by: ${owners.map(owner => `${owner.name} (pid ${String(owner.pid)})`).join(', ')}` }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'port_free',
    description: 'Stop the process listening on a local TCP port so a server can start there. It only acts on a process that is really listening on that port, never on this harness, and reports what it stopped. Prefer changing the port when the owner is something the user runs deliberately.',
    parameters: { port: { type: 'number', required: true, description: 'TCP port, 1 to 65535.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args: { port: number }, exec) {
      const port = assertPort(args.port)
      const owners = await portOwners(ctx, exec, port)
      if (owners.length === 0) return { text: `Port ${String(port)} is already free.` }
      const protectedPids = new Set([process.pid, process.ppid])
      const stopped: string[] = []
      const refused: string[] = []
      for (const owner of owners) {
        if (protectedPids.has(owner.pid)) { refused.push(`${owner.name} (pid ${String(owner.pid)}) is the harness or its parent`); continue }
        try {
          process.kill(owner.pid)
          stopped.push(`${owner.name} (pid ${String(owner.pid)})`)
        } catch (error: unknown) {
          refused.push(`${owner.name} (pid ${String(owner.pid)}): ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return { text: [stopped.length > 0 ? `Stopped ${stopped.join(', ')}.` : '', refused.length > 0 ? `Not stopped: ${refused.join('; ')}.` : ''].filter(Boolean).join(' ') }
    },
  }))

  /** Where the traced program writes its report; only computed here, the program creates it. */
  const reportDir = async (exec: ToolExecution): Promise<string> => {
    const cwd = exec.agent?.session.header.cwd
    const root = await ctx.fs.resolve(cwd === undefined || cwd.length === 0 ? '.' : cwd, { signal: exec.signal })
    return join(ctx.fs.processPath(root), '.ta', 'trace')
  }

  ctx.tools.register(defineTool({
    name: 'trace_prepare',
    description: 'Prepare a runtime trace of a Node.js or Python program. It returns an instrumented command that you then run yourself with the shell tool from the workspace directory (so the normal sandbox and approvals apply); afterwards call trace_report with the returned id. Use it when you need to see what code really ran — which functions, how often, in what order, and how it ended — instead of guessing from the source. Supports `node <script> [args]` and `python <script.py> [args]`.',
    parameters: { command: { type: 'string', required: true, description: 'The program own command line, for example "node app.js --port 3000" or "python main.py".' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args: { command: string }, exec) {
      const prepared = prepareTrace(args.command, dshHomePath('tools', 'trace'), await reportDir(exec))
      return { text: `Run this with the shell tool from the workspace directory:\n\n${prepared.command}\n\nThen call trace_report with id "${prepared.id}". Only functions in your own files are traced.${prepared.language === 'node' ? ' Node reports call counts, not call order.' : ''}` }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'trace_report',
    description: 'Read the report of a trace you prepared with trace_prepare and ran: exit code, error and stack if it failed, the first calls in order (Python), and the most called functions.',
    parameters: {
      id: { type: 'string', required: true, description: 'The id returned by trace_prepare.' },
      top: { type: 'number', description: 'How many functions to list. Defaults to 25.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args: { id: string; top?: number }, exec) {
      if (!/^[a-z0-9]+$/i.test(args.id)) throw new Error('invalid trace id')
      const dir = await reportDir(exec)
      const path = resolve(dir, `${args.id}.json`)
      if (!path.startsWith(dir + sep)) throw new Error('invalid trace id')
      if (!existsSync(path)) throw new Error(`no report for trace ${args.id} yet: run the command from trace_prepare first (the program must run to its end)`)
      return { text: readTrace(path, args.top === undefined ? undefined : Math.max(1, Math.floor(args.top))) }
    },
  }))
}
