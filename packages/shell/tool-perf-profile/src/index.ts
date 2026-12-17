/**
 * Model-facing `perf_profile`: runs a command with the Node.js CPU profiler or Python's `cProfile`
 * turned on for every process of that runtime it starts, and returns a short table of the functions
 * that took the most time. The whole run is one nested call of the deployment's `bash` or `pwsh`
 * tool, under the same sandbox and approvals as any command.
 * @module @eddym06/traceagent-tool-perf-profile
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { pickShell, runNestedShell } from '@eddym06/traceagent-tool-run-chain'
import type { NestedShellValue } from '@eddym06/traceagent-tool-run-chain'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-system-prompt'
import { bashScript, pwshScript } from './script.ts'
import type { Runtime, ShellKind } from './script.ts'

export { NODE_SUMMARY, PYTHON_SITE, PYTHON_SUMMARY } from './helpers.ts'
export { bashScript, pwshScript, quote } from './script.ts'
export type { ProfilePlan, Runtime, ShellKind } from './script.ts'

export const name = 'tool-perf-profile'
export const inject = ['tools', 'systemPrompt']

/**
 * The Python executable a platform calls by default.
 * @param platform - a `process.platform` value.
 * @returns `python` on Windows, `python3` elsewhere.
 */
export function defaultPython(platform: string): string {
  return platform === 'win32' ? 'python' : 'python3'
}

/** Configuration for `perf_profile`. */
export interface Config {
  /** The shell tool the run goes through; `auto` takes `bash` when it is registered, otherwise `pwsh`. */
  shell?: 'auto' | ShellKind
  /** The Node executable that reads Node profiles. */
  node?: string
  /** The Python executable that reads Python profiles; `python` on Windows and `python3` elsewhere by default. */
  python?: string
  /**
   * Time limit for a run that sets none, in milliseconds. Keep it at or under the shell tool's
   * move-to-background wait so the result comes back in the same call.
   */
  timeoutMs?: number
  /** The longest time limit a call may ask for, in milliseconds. */
  maxTimeoutMs?: number
  /** Rows shown when a call sets none. */
  top?: number
  /** Most lines of the command's output in the result. */
  outputLines?: number
}

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  node: z.string().default('node'),
  python: z.string().default(defaultPython(process.platform)),
  timeoutMs: z.natural().min(1).default(120_000),
  maxTimeoutMs: z.natural().min(1).default(1_800_000),
  top: z.natural().min(1).max(100).default(15),
  outputLines: z.natural().min(1).default(20),
})

/** The arguments the model passes. */
export interface PerfProfileArgs {
  readonly command: string
  readonly runtime?: Runtime
  readonly sort?: 'self' | 'total'
  readonly top?: number
  readonly filter?: string
  readonly workdir?: string
  readonly timeoutMs?: number
}

/** One function in the summary: name, file, line (0 when unknown), calls (`null` for Node), self ms, total ms. */
export type SummaryRow = readonly [string, string, number, number | null, number, number]

/** What the summary program prints. */
export interface ProfileSummary {
  readonly processes: number
  readonly wallMs: number
  readonly sampledMs: number
  readonly rows: readonly SummaryRow[]
}

/** What the script printed, read back. */
export interface ProfileRun {
  /** The command's exit code. */
  readonly exitCode: number
  /** The profiles' summary, when the summary program printed one. */
  readonly summary?: ProfileSummary
  /** What the summary program printed instead, when it failed. */
  readonly summaryError?: string
  /** How many lines the command printed. */
  readonly outputCount: number
  /** The end of the command's output. */
  readonly output: readonly string[]
}

/** The result value. */
export interface PerfProfileValue {
  /** `ok` with profiles, `no-profile` when the command ran but none was written, `failed` when the run did not finish. */
  readonly status: 'ok' | 'no-profile' | 'failed'
  /** The command's exit code, when it ran. */
  readonly exitCode?: number
  /** The model-facing text. */
  readonly text: string
}

const PYTHON_COMMAND = /(?:^|[\s;&|(/\\])(?:python[\d.]*|py|pytest|uv|poetry|pipenv|hatch|tox|nox)(?:\.exe)?(?=\s|$)/

/**
 * The profiler a command most likely needs when the call names none.
 * @param command - the command.
 * @returns `python` when it starts Python or a Python tool, otherwise `node`.
 */
export function detectRuntime(command: string): Runtime {
  return PYTHON_COMMAND.test(command) ? 'python' : 'node'
}

/**
 * Check the arguments before anything runs.
 * @param args - the call arguments.
 * @param maxTimeoutMs - the longest time limit allowed.
 * @throws Error naming the first problem.
 */
export function validatePerfArgs(args: PerfProfileArgs, maxTimeoutMs: number): void {
  if (typeof args.command !== 'string' || args.command.trim().length === 0) throw new Error('command must be a non-empty command')
  if (args.runtime !== undefined && !['node', 'python'].includes(args.runtime)) throw new Error('runtime must be node or python')
  if (args.sort !== undefined && !['self', 'total'].includes(args.sort)) throw new Error('sort must be self or total')
  if (args.top !== undefined && (!Number.isInteger(args.top) || args.top < 1 || args.top > 100)) throw new Error('top must be a whole number from 1 to 100')
  const timeout = args.timeoutMs
  if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0 || timeout > maxTimeoutMs)) {
    throw new Error(`timeoutMs must be a positive number up to ${String(maxTimeoutMs)}`)
  }
}

function isSummary(value: unknown): value is ProfileSummary {
  const summary = value as Partial<ProfileSummary> | null
  return typeof summary?.processes === 'number' && typeof summary.wallMs === 'number' && typeof summary.sampledMs === 'number' && Array.isArray(summary.rows)
}

/**
 * Read the lines the script printed.
 * @param stdout - the shell call's standard output.
 * @param marker - the word that starts each of the script's own lines.
 * @returns the run, the reason it could not run, or `undefined` when the script stopped before the command ended.
 */
export function parseRun(stdout: string, marker: string): ProfileRun | { readonly error: string } | undefined {
  let exitCode: number | undefined
  let section: 'none' | 'summary' | 'output' = 'none'
  let outputCount = 0
  const summaryLines: string[] = []
  const output: string[] = []
  for (const line of stdout.replace(/\r?\n$/, '').split(/\r?\n/)) {
    if (line.startsWith(`${marker} `)) {
      const rest = line.slice(marker.length + 1)
      if (rest.startsWith('error ')) return { error: rest.slice('error '.length) }
      if (rest.startsWith('exit ')) exitCode = Number(rest.slice('exit '.length))
      else if (rest === 'summary') section = 'summary'
      else if (rest.startsWith('output ')) {
        section = 'output'
        outputCount = Number(rest.slice('output '.length))
      }
      continue
    }
    if (section === 'summary') summaryLines.push(line)
    else if (section === 'output') output.push(line)
  }
  if (exitCode === undefined || section !== 'output') return undefined
  const printed = summaryLines.join('\n').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(printed)
  } catch {
    parsed = undefined
  }
  return {
    exitCode,
    ...isSummary(parsed) ? { summary: parsed } : { summaryError: printed.length > 0 ? printed : '(it printed nothing)' },
    outputCount,
    output,
  }
}

/** The most characters kept of one line of the command's output. */
const LINE = 400

function ms(value: number): string {
  return value >= 100 ? Math.round(value).toLocaleString('en-US') : value.toFixed(1)
}

function share(value: number, of: number): string {
  return of > 0 ? `${(value / of * 100).toFixed(1)}%` : '-'
}

function cell(text: string): string {
  return text.replaceAll('|', '\\|')
}

function outputBlock(run: ProfileRun): string {
  if (run.outputCount === 0) return 'The command printed nothing.'
  const shown = run.output.map(line => line.length > LINE ? `${line.slice(0, LINE)}…` : line)
  const lines = (count: number): string => `${String(count)} line${count === 1 ? '' : 's'}`
  const label = run.output.length < run.outputCount ? `last ${String(run.output.length)} of ${lines(run.outputCount)}` : lines(run.outputCount)
  return `Command output (${label}):\n~~~text\n${shown.join('\n')}\n~~~`
}

const NO_PROFILE: Record<Runtime, string> = {
  node: 'No Node.js process wrote a profile. The command may not run Node (pass runtime: "python" for Python), may set NODE_OPTIONS itself, or its processes were stopped before they could exit normally.',
  python: 'No Python process wrote a profile. The command may not run Python (pass runtime: "node" for Node.js), may run it with -I, -E, or -S, which skip PYTHONPATH or the start-up file, or its processes ended through os._exit or a signal.',
}

/**
 * Write the model-facing text of a finished run.
 * @param run - what the script printed.
 * @param options - the runtime, the sort column, and the filter of the call.
 * @returns the result value.
 */
export function formatRun(run: ProfileRun, options: { runtime: Runtime; sort: 'self' | 'total'; filter?: string | undefined }): PerfProfileValue {
  const exited = `the command exited with code ${String(run.exitCode)}`
  const label = options.runtime === 'node' ? 'Node.js' : 'Python'
  if (run.summary === undefined) {
    return {
      status: 'failed',
      exitCode: run.exitCode,
      text: `perf_profile (${options.runtime}): ${exited}, but its profiles could not be read:\n${run.summaryError ?? ''}\n\n${outputBlock(run)}`,
    }
  }
  const summary = run.summary
  if (summary.processes === 0) {
    return { status: 'no-profile', exitCode: run.exitCode, text: `perf_profile (${options.runtime}): ${exited}. ${NO_PROFILE[options.runtime]}\n\n${outputBlock(run)}` }
  }
  const processes = `${String(summary.processes)} ${label} process${summary.processes === 1 ? '' : 'es'}`
  const measured = options.runtime === 'node' ? 'of CPU samples' : 'in profiled functions'
  const parts = [`perf_profile (${options.runtime}): ${processes} profiled, ${ms(summary.sampledMs)} ms ${measured} over ${ms(summary.wallMs)} ms; ${exited}.`]
  if (summary.rows.length === 0) {
    parts.push(options.filter === undefined ? 'No function took measurable time.' : `No function or file matches "${options.filter}".`)
  } else {
    parts.push(options.sort === 'self'
      ? 'Functions by self time (time in the function\'s own code; total adds what it calls):'
      : 'Functions by total time (the function and what it calls; self is its own code):')
    const python = options.runtime === 'python'
    parts.push(python
      ? '| self ms | self % | total ms | total % | calls | function | where |\n|---:|---:|---:|---:|---:|---|---|'
      : '| self ms | self % | total ms | total % | function | where |\n|---:|---:|---:|---:|---|---|')
    parts.push(summary.rows.map(([fn, where, line, calls, self, total]) => {
      const place = where.length === 0 ? '(native)' : line > 0 ? `${where}:${String(line)}` : where
      const counts = python ? ` ${String(calls ?? 0)} |` : ''
      return `| ${ms(self)} | ${share(self, summary.sampledMs)} | ${ms(total)} | ${share(total, summary.sampledMs)} |${counts} ${cell(fn)} | ${cell(place)} |`
    }).join('\n'))
  }
  return { status: 'ok', exitCode: run.exitCode, text: `${parts.join('\n')}\n\n${outputBlock(run)}` }
}

/**
 * Read the nested shell call's result.
 * @param result - the nested call's result.
 * @param marker - the word that starts each of the script's own lines.
 * @param options - the runtime, the sort column, and the filter of the call.
 * @returns the result value.
 */
export function readRun(
  result: ToolExecutionResult,
  marker: string,
  options: { runtime: Runtime; sort: 'self' | 'total'; filter?: string | undefined },
): PerfProfileValue {
  if (result.isError) return { status: 'failed', text: `perf_profile did not run: ${result.error.message}` }
  const value = result.value as unknown as NestedShellValue
  if (value.kind === 'background') {
    return {
      status: 'failed',
      text: `perf_profile moved to the background as job ${value.jobId}. Read it with job_output when it ends: the JSON line after "${marker} summary" lists the functions; pass a shorter command or a longer timeoutMs next time.`,
    }
  }
  const run = value.timedOut ? undefined : parseRun(value.stdout.text, marker)
  if (run !== undefined && 'error' in run) return { status: 'failed', text: `perf_profile could not run: ${run.error}.` }
  if (run === undefined) {
    const reason = value.timedOut ? 'it timed out; pass a longer timeoutMs or a shorter command' : `the shell exited ${String(value.exitCode)}`
    const printed = [value.stdout.text, value.stderr.text].map(text => text.trim()).filter(text => text.length > 0).join('\n')
    const spill = value.stdout.spillPath === undefined ? '' : `\nFull output: ${value.stdout.spillPath}`
    return { status: 'failed', text: `perf_profile did not finish: ${reason}.${printed.length > 0 ? `\n${printed.split('\n').slice(-40).join('\n')}` : ''}${spill}` }
  }
  return formatRun(run, options)
}

const SECTION = `## perf_profile\n${[
  'When something is slow, measure before you change code: perf_profile runs a command with the Node.js CPU profiler or Python\'s cProfile turned on',
  'for every process of that runtime it starts (a script, a test runner, a CLI), and returns the functions that took the most time with their file and line.',
  'Self time is the function\'s own code; total time adds what it calls. Profile a short, representative command, such as one benchmark or one slow test,',
  'and run it again after a change to compare.',
].join(' ')}`

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:perf_profile',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PERF_PROFILE'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'perf_profile',
    description: 'Run a command with the Node.js CPU profiler or Python cProfile turned on, and return a short table of the functions that took the most time, with file and line.',
    parameters: {
      command: { type: 'string', required: true, description: 'The command to profile, such as `node bench.js` or `pytest tests/test_parse.py -k slow`. Every Node or Python process it starts is profiled.' },
      runtime: { type: 'string', enum: ['node', 'python'], description: 'Which profiler to turn on. Default: python when the command starts Python or a Python tool, node otherwise.' },
      sort: { type: 'string', enum: ['self', 'total'], description: 'self (default) ranks by time in the function\'s own code; total adds what it calls.' },
      top: { type: 'number', description: 'How many functions to list, 1 to 100.' },
      filter: { type: 'string', description: 'Lists only functions whose name or file contains this text, such as `src/` to leave out libraries.' },
      workdir: { type: 'string', description: 'The folder to run in; relative to the workspace.' },
      timeoutMs: { type: 'number', description: 'Time limit for the run in milliseconds.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, enum: ['ok', 'no-profile', 'failed'] },
          exitCode: { type: 'number' },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { command, runtime } = args as PerfProfileArgs
      return {
        card: 'generic',
        title: `perf_profile: ${runtime ?? detectRuntime(command)}`,
        kind: 'execute',
        content: [{ type: 'text', text: `\`\`\`console\n${command}\n\`\`\`` }],
      }
    },
    async execute(args: PerfProfileArgs, exec) {
      validatePerfArgs(args, settings.maxTimeoutMs)
      const shell = pickShell(ctx, exec, settings.shell)
      const runtime = args.runtime ?? detectRuntime(args.command)
      const sort = args.sort ?? 'self'
      const marker = `@@TA-PERF-${randomBytes(6).toString('hex')}@@`
      const plan = {
        command: args.command,
        runtime,
        executable: runtime === 'node' ? settings.node : settings.python,
        top: args.top ?? settings.top,
        sort,
        outputLines: settings.outputLines,
        marker,
        ...args.filter === undefined ? {} : { filter: args.filter },
      }
      const result = await runNestedShell(ctx, exec, shell, 'perf-profile', {
        command: shell === 'bash' ? bashScript(plan) : pwshScript(plan),
        description: `profile ${args.command} with the ${runtime === 'node' ? 'Node.js' : 'Python'} profiler`,
        timeoutMs: args.timeoutMs ?? settings.timeoutMs,
        workdir: args.workdir,
      })
      return readRun(result, marker, { runtime, sort, filter: args.filter })
    },
  }))
}
