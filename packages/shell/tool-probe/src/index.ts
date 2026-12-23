/**
 * `probe` tool: try a snippet in a Node, TypeScript, or Python process that stays alive for the
 * session, so variables, imports, and loaded data are kept between calls. Compiled languages are
 * built from a temporary folder and run once through the session's shell tool. The interpreters run
 * under the session's sandbox mode, in its workspace, and are closed when the session ends, after a
 * stretch without calls, on `reset`, or when the access mode changes. A snippet that outlives its
 * time limit keeps running, and a call with `wait` collects it.
 * @module @eddym06/traceagent-tool-probe
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent } from '@eddym06/traceagent-agent'
import type { SandboxExecutionPolicy } from '@eddym06/traceagent-sandbox'
import type {} from '@eddym06/traceagent-sandbox-policy'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessHandle } from '@eddym06/traceagent-subprocess'
import type {} from '@eddym06/traceagent-system-prompt'
import { pickShell, runNestedShell } from '@eddym06/traceagent-tool-run-chain'
import type { NestedShellValue, ShellKind } from '@eddym06/traceagent-tool-run-chain'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { compiledScript, compileFailure } from './compiled.ts'
import type { CompiledLanguage } from './compiled.ts'
import { NODE_DRIVER, PYTHON_DRIVER } from './drivers.ts'
import { cutMiddle, ProbeProcess } from './process.ts'
import type { ProbeOutcome } from './process.ts'

export { compiledScript, compileFailure, COMPILE_FAILED } from './compiled.ts'
export type { CompiledLanguage } from './compiled.ts'
export { NODE_DRIVER, PYTHON_DRIVER } from './drivers.ts'
export { cutMiddle, describeExit, ProbeProcess } from './process.ts'
export type { ProbeAnswer, ProbeOutcome } from './process.ts'

export const name = 'tool-probe'
export const inject = ['tools', 'systemPrompt', 'subprocess', 'sandboxPolicy']

/** The languages kept in a live process. */
export const LIVE_LANGUAGES = ['node', 'typescript', 'python'] as const
/** A language kept in a live process. */
export type LiveLanguage = typeof LIVE_LANGUAGES[number]
/** The languages built and run once. */
export const COMPILED_LANGUAGES = ['c', 'cpp', 'go', 'rust', 'java'] as const
/** A language built and run once. */
export type CompiledLanguageName = typeof COMPILED_LANGUAGES[number]
/** Any language `probe` takes. */
export type ProbeLanguage = LiveLanguage | CompiledLanguageName

/**
 * The Python interpreter's usual name on a platform.
 * @param platform - the platform, as `process.platform` names it.
 * @returns `python` on Windows, `python3` elsewhere.
 */
export function defaultPython(platform: string): string {
  return platform === 'win32' ? 'python' : 'python3'
}

const DEFAULT_COMPILED: Record<CompiledLanguageName, CompiledLanguage> = {
  c: { file: 'main.c', compile: 'cc -O0 -o {bin} {src}', run: '{bin}' },
  cpp: { file: 'main.cpp', compile: 'c++ -std=c++17 -O0 -o {bin} {src}', run: '{bin}' },
  go: { file: 'main.go', compile: 'go build -o {bin} {src}', run: '{bin}' },
  rust: { file: 'main.rs', compile: 'rustc -o {bin} {src}', run: '{bin}' },
  java: { file: 'Main.java', compile: 'javac -d {dir} {src}', run: 'java -cp {dir} Main' },
}

/** Configuration for `probe`. */
export interface Config {
  /** The Node executable for `node` and `typescript`. */
  node?: string
  /** The Python executable; `python` on Windows and `python3` elsewhere by default. */
  python?: string
  /** How long one call waits by default, in milliseconds. */
  timeoutMs?: number
  /** Largest `timeoutMs` a call may ask for. */
  maxTimeoutMs?: number
  /** A live process with no call for this long is closed, in milliseconds. */
  idleMs?: number
  /** Most characters shown per output stream; the middle of a longer one is cut. */
  maxOutputChars?: number
  /** The shell tool that builds and runs compiled languages; `auto` takes `bash` when registered, otherwise `pwsh`. */
  shell?: 'auto' | ShellKind
  /** How each compiled language is built and run, field by field over the defaults; placeholders `{src}`, `{bin}`, `{dir}`. */
  compiled?: Partial<Record<CompiledLanguageName, Partial<CompiledLanguage>>>
}

const compiledSchema = z.object({ file: z.string(), compile: z.string(), run: z.string() })

export const Config: z<Config> = z.object({
  node: z.string().default('node'),
  python: z.string().default(defaultPython(process.platform)),
  timeoutMs: z.natural().min(1).default(30_000),
  maxTimeoutMs: z.natural().min(1).default(600_000),
  idleMs: z.natural().min(1).default(15 * 60_000),
  maxOutputChars: z.natural().min(100).default(12_000),
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  compiled: z.object(Object.fromEntries(COMPILED_LANGUAGES.map(lang => [lang, compiledSchema]))).default({}),
})

/** The arguments the model passes. */
export interface ProbeArgs {
  readonly language?: ProbeLanguage
  readonly code?: string
  /** Close the language's live process first, or every live process when no language is given. */
  readonly reset?: boolean
  /** Wait for the snippet still running in the language's live process, instead of running code. */
  readonly wait?: boolean
  readonly timeoutMs?: number
}

/** The result value. */
export interface ProbeValue {
  readonly status: 'ok' | 'error' | 'running' | 'timeout' | 'exited' | 'compile-failed' | 'reset'
  readonly text: string
}

/**
 * Check the arguments before anything runs.
 * @param args - the call's arguments.
 * @param maxTimeoutMs - the largest timeout allowed.
 * @throws Error naming the first problem.
 */
export function validateProbeArgs(args: ProbeArgs, maxTimeoutMs: number): void {
  const languages: readonly string[] = [...LIVE_LANGUAGES, ...COMPILED_LANGUAGES]
  if (args.language !== undefined && !languages.includes(args.language)) {
    throw new Error(`language must be one of ${languages.join(', ')}.`)
  }
  if (args.wait === true) {
    if (args.language === undefined || !(LIVE_LANGUAGES as readonly string[]).includes(args.language)) {
      throw new Error(`wait needs a language with a live process: ${LIVE_LANGUAGES.join(', ')}.`)
    }
    if (args.code !== undefined || args.reset === true) throw new Error('wait takes no code and no reset.')
  } else if (args.reset !== true && (args.language === undefined || args.code === undefined)) {
    throw new Error('probe needs language and code, wait: true, or reset: true.')
  }
  if (args.code !== undefined && args.language === undefined) throw new Error('code needs a language.')
  if (args.timeoutMs !== undefined && (!Number.isInteger(args.timeoutMs) || args.timeoutMs < 1 || args.timeoutMs > maxTimeoutMs)) {
    throw new Error(`timeoutMs must be a whole number from 1 to ${String(maxTimeoutMs)}.`)
  }
}

function isLive(language: ProbeLanguage): language is LiveLanguage {
  return (LIVE_LANGUAGES as readonly string[]).includes(language)
}

/** The process a live language runs in: TypeScript shares Node's. */
function engineOf(language: LiveLanguage): 'node' | 'python' {
  return language === 'python' ? 'python' : 'node'
}

function block(label: string, text: string): string {
  const trimmed = text.replace(/\n+$/, '')
  if (trimmed.length === 0) return ''
  return trimmed.includes('\n') ? `${label}:\n${trimmed}` : `${label}: ${trimmed}`
}

/**
 * Write the model-facing text of a live call.
 * @param head - the first line.
 * @param outcome - how the call ended.
 * @param maxChars - the most characters shown per stream.
 * @param timeoutMs - how long the call waited, for the still-running line.
 * @returns the status and text.
 */
export function formatOutcome(head: string, outcome: ProbeOutcome, maxChars: number, timeoutMs: number): ProbeValue {
  const out = outcome.kind === 'answered' ? outcome.answer.stdout : outcome.stdout
  const err = outcome.kind === 'answered' ? outcome.answer.stderr : outcome.stderr
  const parts = [head, block('stdout', cutMiddle(out, maxChars)), block('stderr', cutMiddle(err, maxChars))]
  let status: ProbeValue['status'] = 'ok'
  if (outcome.kind === 'answered') {
    if (outcome.answer.value !== undefined) parts.push(block('value', cutMiddle(outcome.answer.value, maxChars)))
    if (outcome.answer.error !== undefined) {
      status = 'error'
      parts.push(block('error', cutMiddle(outcome.answer.error, maxChars)))
    }
  } else if (outcome.kind === 'running') {
    status = 'running'
    parts.push(`Still running after ${String(timeoutMs)} ms. The process keeps its state: call probe with this language and wait: true for the result, or reset: true to stop it.`)
  } else {
    status = 'exited'
    parts.push(`The process ${outcome.exit}: its state is gone; the next call starts a new one.`)
  }
  const shown = parts.filter(part => part.length > 0)
  if (shown.length === 1) shown.push('(no output)')
  return { status, text: shown.join('\n') }
}

const SECTION = `## probe\n${[
  '`probe` runs a snippet of `node`, `typescript`, or `python` in a process that stays alive for this session, so variables, imports, and loaded data are kept between calls; the last expression\'s value is shown.',
  'Use it to check how a library or API behaves, try a regex or a parser on real input, or explore data, instead of writing a scratch file and running it with the shell.',
  'In Node and TypeScript, a top-level `const` or `let` cannot be declared twice: assign again or use `var`; load packages with `require` or `await import()`, and declarations in code that uses top-level `await` stay local.',
  '`c`, `cpp`, `go`, `rust`, and `java` (a `public class Main`) are built in a temporary folder and run once through the shell tool.',
  'The processes run in the workspace under the same access mode as the shell, and close when the session ends, after a long idle time, or with `reset: true`.',
  'A snippet that takes longer than the call waits keeps running: collect it with `wait: true` rather than running it again.',
  'Keep servers, long jobs, and changes to project files on the shell tool.',
].join(' ')}`

/** Register `probe`. */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>
  const compiled = Object.fromEntries(COMPILED_LANGUAGES.map(lang => [lang, { ...DEFAULT_COMPILED[lang], ...settings.compiled[lang] }])) as
    Record<CompiledLanguageName, CompiledLanguage>
  const live = new WeakMap<Agent, Map<'node' | 'python', ProbeProcess>>()
  const notes = new WeakMap<Agent, Map<'node' | 'python', string>>()
  const timers = new Map<ProbeProcess, ReturnType<typeof setTimeout>>()
  const queues = new WeakMap<Agent, Promise<unknown>>()
  const watched = new WeakSet<Agent>()

  ctx.systemPrompt.section({ name: 'tool:probe', order: ctx.systemPrompt.getSectionOrder('TOOL_PROBE'), text: SECTION })

  const close = (owner: Agent, engine: 'node' | 'python', reason: string): boolean => {
    const proc = live.get(owner)?.get(engine)
    if (proc === undefined) return false
    live.get(owner)?.delete(engine)
    clearTimeout(timers.get(proc))
    timers.delete(proc)
    proc.close()
    let ownerNotes = notes.get(owner)
    if (ownerNotes === undefined) notes.set(owner, ownerNotes = new Map<'node' | 'python', string>())
    ownerNotes.set(engine, reason)
    return true
  }

  ctx.effect(() => () => {
    for (const [proc, timer] of timers) {
      clearTimeout(timer)
      proc.close()
    }
    timers.clear()
  }, 'tool-probe process cleanup')

  const start = (owner: Agent, engine: 'node' | 'python', policy: SandboxExecutionPolicy): ProbeProcess => {
    const { mode, workspaceRoot } = policy
    const argv = engine === 'node'
      ? [settings.node, '--disable-warning=ExperimentalWarning', '-e', NODE_DRIVER]
      : [settings.python, '-u', '-c', PYTHON_DRIVER]
    let confined = argv
    if (mode !== 'danger-full-access') {
      const sandbox = ctx.get('sandbox')
      if (sandbox === undefined) throw new Error(`probe: sandbox mode "${mode}" needs a sandbox provider.`)
      confined = sandbox.confine(argv, { ...policy, mode }).argv
    }
    let handle: SubprocessHandle
    try {
      handle = ctx.subprocess.spawn({
        argv: confined,
        cwd: workspaceRoot,
        stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
        graceMs: 2000,
        env: { PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', NO_COLOR: '1' },
        ...hostBinaryContainment(),
      })
    } catch (error) {
      const executable = engine === 'node' ? settings.node : settings.python
      throw new Error(`probe could not start ${executable}: ${String(error)}`, { cause: error })
    }
    const proc = new ProbeProcess(handle, mode, settings.maxOutputChars * 4)
    let procs = live.get(owner)
    if (procs === undefined) live.set(owner, procs = new Map<'node' | 'python', ProbeProcess>())
    procs.set(engine, proc)
    if (!watched.has(owner)) {
      watched.add(owner)
      owner.ctx.effect(() => () => {
        close(owner, 'node', 'the session ended')
        close(owner, 'python', 'the session ended')
      }, 'tool-probe session cleanup')
    }
    return proc
  }

  const runLive = async (
    owner: Agent, language: LiveLanguage, code: string, timeoutMs: number, exec: ToolExecution,
  ): Promise<ProbeValue> => {
    const engine = engineOf(language)
    const policy = ctx.sandboxPolicy.resolve({ session: owner.session })
    let proc = live.get(owner)?.get(engine)
    if (proc !== undefined && proc.runningSince !== undefined && proc.mode === policy.mode) {
      return { status: 'running', text: `${language}: an earlier snippet is still running, so this one did not run. Call probe with wait: true for its result, or reset: true to stop it.` }
    }
    if (proc !== undefined && (proc.exited || proc.mode !== policy.mode)) {
      close(owner, engine, proc.exited ? 'the process had ended' : `the access mode changed to ${policy.mode}`)
      proc = undefined
    }
    let fresh = ''
    if (proc === undefined) {
      const why = notes.get(owner)?.get(engine)
      notes.get(owner)?.delete(engine)
      fresh = why === undefined ? '' : `; new process, earlier state is gone (${why})`
      proc = start(owner, engine, policy)
    }
    const running = proc
    return await follow(owner, language, running, async () => await running.run(code, language === 'typescript', timeoutMs, exec.signal), timeoutMs, fresh)
  }

  /** Wait again for the snippet a live process is still running. */
  const waitLive = async (owner: Agent, language: LiveLanguage, timeoutMs: number, exec: ToolExecution): Promise<ProbeValue> => {
    const engine = engineOf(language)
    const proc = live.get(owner)?.get(engine)
    if (proc?.runningSince === undefined) {
      const why = notes.get(owner)?.get(engine)
      return { status: 'ok', text: `${language}: nothing is running${why === undefined ? '' : `; the process was closed (${why})`}.` }
    }
    return await follow(owner, language, proc, async () => await proc.collect(timeoutMs, exec.signal), timeoutMs, '')
  }

  /** Run or resume one snippet, then keep or close its process by how that ended. */
  const follow = async (
    owner: Agent, language: LiveLanguage, proc: ProbeProcess, step: () => Promise<ProbeOutcome>, timeoutMs: number, fresh: string,
  ): Promise<ProbeValue> => {
    const engine = engineOf(language)
    clearTimeout(timers.get(proc))
    const began = proc.runningSince ?? Date.now()
    let outcome: ProbeOutcome
    try {
      outcome = await step()
    } catch (error) {
      close(owner, engine, 'the last call was cancelled')
      throw error
    }
    const head = `${language}, call ${String(proc.calls)}, ${String(Date.now() - began)} ms${fresh}`
    if (outcome.kind === 'exited') {
      close(owner, engine, `the process ${outcome.exit}`)
      notes.get(owner)?.delete(engine)
    } else {
      // A snippet nobody collects is stopped with its idle process.
      timers.set(proc, setTimeout(() => { close(owner, engine, `no call for ${String(settings.idleMs)} ms`) }, settings.idleMs).unref())
    }
    return formatOutcome(head, outcome, settings.maxOutputChars, timeoutMs)
  }

  const runCompiled = async (language: CompiledLanguageName, code: string, timeoutMs: number, exec: ToolExecution): Promise<ProbeValue> => {
    const shell = pickShell(ctx, exec, settings.shell)
    const began = Date.now()
    const result = await runNestedShell(ctx, exec, shell, 'probe', {
      command: compiledScript(shell, compiled[language], code),
      description: `build and run a ${language} snippet`,
      timeoutMs,
    })
    if (result.isError) throw new Error(`probe could not run the ${language} snippet: ${result.error.message}`)
    const value = result.value as unknown as NestedShellValue
    if (value.kind === 'background') throw new Error(`The ${language} snippet moved to the background as job ${value.jobId}; give it a shorter task.`)
    const head = `${language}, built and run once, ${String(Date.now() - began)} ms`
    const failed = compileFailure(value.stderr.text)
    if (failed !== undefined) {
      return { status: 'compile-failed', text: `${head}\nThe build failed:\n${cutMiddle(failed, settings.maxOutputChars)}` }
    }
    const spill = [value.stdout.spillPath, value.stderr.spillPath].filter(path => path !== undefined)
    const parts = [
      head,
      block('stdout', cutMiddle(value.stdout.text, settings.maxOutputChars)),
      block('stderr', cutMiddle(value.stderr.text, settings.maxOutputChars)),
      spill.length > 0 ? `The whole output is in ${spill.join(' and ')}.` : '',
      value.timedOut ? `Timed out after ${String(timeoutMs)} ms.` : value.exitCode === 0 ? '' : `Exit code ${String(value.exitCode)}.`,
    ].filter(part => part.length > 0)
    if (parts.length === 1) parts.push('(no output)')
    return { status: value.timedOut ? 'timeout' : value.exitCode === 0 ? 'ok' : 'error', text: parts.join('\n') }
  }

  ctx.tools.register(defineTool({
    name: 'probe',
    description: 'Run a snippet of Node, TypeScript, or Python in a process that keeps its variables and imports between calls, and see its output and last value; C, C++, Go, Rust, and Java are built and run once.',
    parameters: {
      language: { type: 'string', enum: [...LIVE_LANGUAGES, ...COMPILED_LANGUAGES], description: 'node, typescript, and python keep a live process; c, cpp, go, rust, and java are built and run once.' },
      code: { type: 'string', description: 'The code to run. In a live process the value of the last expression is shown.' },
      reset: { type: 'boolean', description: 'Close the language\'s live process first (every one when no language is given), so the code starts clean.' },
      wait: { type: 'boolean', description: 'Wait for the snippet still running in the language\'s live process and show its result; send no code.' },
      timeoutMs: { type: 'integer', description: 'How long this call waits, in milliseconds. A live snippet that takes longer keeps running; a compiled one is stopped.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, enum: ['ok', 'error', 'running', 'timeout', 'exited', 'compile-failed', 'reset'] },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { language, code, reset, wait } = args as ProbeArgs
      const first = code?.split('\n').find(line => line.trim().length > 0)?.trim()
      const what = first === undefined ? (reset === true ? 'reset' : wait === true ? 'wait' : '') : first.length > 60 ? `${first.slice(0, 59)}…` : first
      return { card: 'generic', title: `probe${language === undefined ? '' : ` ${language}`}${what === '' ? '' : `: ${what}`}`, kind: 'execute' }
    },
    async execute(args: ProbeArgs, exec): Promise<ProbeValue> {
      validateProbeArgs(args, settings.maxTimeoutMs)
      const owner = exec.agent
      if (owner === undefined) throw new Error('probe needs an agent session.')
      const timeoutMs = args.timeoutMs ?? settings.timeoutMs
      const prior = queues.get(owner) ?? Promise.resolve()
      const run = prior.then(async () => {
        const closed: string[] = []
        if (args.reset === true) {
          const engines = args.language === undefined ? ['node', 'python'] as const : isLive(args.language) ? [engineOf(args.language)] : []
          for (const engine of engines) {
            if (close(owner, engine, 'reset')) closed.push(engine)
            notes.get(owner)?.delete(engine)
          }
        }
        if (args.wait === true) return await waitLive(owner, args.language as LiveLanguage, timeoutMs, exec)
        if (args.code === undefined || args.language === undefined) {
          return { status: 'reset', text: closed.length === 0 ? 'No live probe process to close.' : `Closed: ${closed.join(', ')}.` } satisfies ProbeValue
        }
        const value = isLive(args.language)
          ? await runLive(owner, args.language, args.code, timeoutMs, exec)
          : await runCompiled(args.language, args.code, timeoutMs, exec)
        return closed.length === 0 ? value : { ...value, text: `Closed ${closed.join(', ')} first.\n${value.text}` }
      })
      queues.set(owner, run.catch(() => undefined))
      return await run
    },
  }))
}
