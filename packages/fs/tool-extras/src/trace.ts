/**
 * Runtime execution tracer for Node.js and Python programs.
 *
 * The tracer never runs anything itself: `trace_prepare` writes a small runner
 * and returns the instrumented command, which the model executes through its
 * normal shell tool so the sandbox and approval policy still apply. The runner
 * records which functions of the user's own code ran, how many times, in what
 * order (Python), and how the run ended; `trace_report` turns that JSON into a
 * short text the model can read instead of guessing from static code.
 * @module @eddym06/traceagent-tool-extras/trace
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NATIVE_RUNNER } from './native-trace.ts'

/** One function that ran. */
export interface TracedFunction {
  readonly file: string
  readonly name: string
  readonly line: number
  readonly calls: number
}

/** What a runner writes when the program ends. */
export interface TraceReport {
  readonly language: 'node' | 'python'
  readonly command: string
  readonly cwd: string
  readonly exitCode: number | null
  readonly durationMs: number
  readonly functions: readonly TracedFunction[]
  /** First calls in the order they happened (Python only). */
  readonly order?: readonly { readonly file: string; readonly name: string; readonly line: number }[]
  readonly error?: { readonly message: string; readonly stack: string }
}

/** Node preload: precise function coverage limited to the program's own files. */
export const NODE_RUNNER = String.raw`import inspector from 'node:inspector'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = process.env.TA_TRACE_OUT
const started = Date.now()
const session = new inspector.Session()
session.connect()
const post = (method, params) => { let result; session.post(method, params, (error, value) => { if (error) throw error; result = value }); return result }
post('Profiler.enable')
post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
let failure

process.on('uncaughtExceptionMonitor', (error) => { failure = { message: String(error && error.message || error), stack: String(error && error.stack || '') } })

process.on('exit', (code) => {
  const cwd = process.cwd().replaceAll('\\', '/')
  const functions = []
  const lineCache = new Map()
  const lineOf = (path, offset) => {
    let text = lineCache.get(path)
    if (text === undefined) { try { text = readFileSync(path, 'utf8') } catch { text = '' } lineCache.set(path, text) }
    let line = 1
    for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++
    return line
  }
  for (const script of post('Profiler.takePreciseCoverage').result) {
    if (!script.url.startsWith('file://') || script.url.includes('/node_modules/') || script.url.includes(String(out).replaceAll('\\', '/'))) continue
    let path
    try { path = fileURLToPath(script.url) } catch { continue }
    if (!path.replaceAll('\\', '/').startsWith(cwd)) continue
    if (path === fileURLToPath(import.meta.url)) continue
    for (const fn of script.functions) {
      const range = fn.ranges[0]
      if (range.count > 0 && fn.functionName !== '') functions.push({ file: path, name: fn.functionName, line: lineOf(path, range.startOffset), calls: range.count })
    }
  }
  functions.sort((a, b) => b.calls - a.calls)
  mkdirSync(dirname(out), { recursive: true })
  if (!existsSync(join(dirname(out), '.gitignore'))) writeFileSync(join(dirname(out), '.gitignore'), '*\n')
  writeFileSync(out, JSON.stringify({ language: 'node', command: process.argv.slice(1).join(' '), cwd: process.cwd(), exitCode: code, durationMs: Date.now() - started, functions, ...failure ? { error: failure } : {} }))
})
`

/** Python runner: `python runner.py <report.json> <script> [args...]`. */
export const PYTHON_RUNNER = String.raw`import json, os, runpy, sys, time, traceback

out, script, *args = sys.argv[1:]
cwd = os.getcwd()
here = os.path.abspath(__file__)
counts, order, seen = {}, [], set()
LIMIT = 400

def profile(frame, event, arg):
    if event != 'call':
        return
    code = frame.f_code
    path = code.co_filename
    if not path.startswith(cwd) or path == here or 'site-packages' in path or '<' in path:
        return
    key = (path, code.co_name, code.co_firstlineno)
    counts[key] = counts.get(key, 0) + 1
    if key not in seen and len(order) < LIMIT:
        seen.add(key)
        order.append({'file': path, 'name': code.co_name, 'line': code.co_firstlineno})

started = time.time()
error, exit_code = None, 0
sys.argv = [script, *args]
sys.path.insert(0, os.path.dirname(os.path.abspath(script)))
sys.setprofile(profile)
try:
    runpy.run_path(os.path.abspath(script), run_name='__main__')
except SystemExit as stop:
    exit_code = stop.code if isinstance(stop.code, int) else (0 if stop.code is None else 1)
except BaseException as failure:
    exit_code = 1
    error = {'message': repr(failure), 'stack': traceback.format_exc()}
finally:
    sys.setprofile(None)
    functions = sorted(({'file': k[0], 'name': k[1], 'line': k[2], 'calls': v} for k, v in counts.items()), key=lambda f: -f['calls'])
    report = {'language': 'python', 'command': ' '.join([script, *args]), 'cwd': cwd, 'exitCode': exit_code, 'durationMs': int((time.time() - started) * 1000), 'functions': functions, 'order': order}
    if error:
        report['error'] = error
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if not os.path.exists(os.path.join(os.path.dirname(out), '.gitignore')):
        with open(os.path.join(os.path.dirname(out), '.gitignore'), 'w') as ignore:
            ignore.write('*\n')
    with open(out, 'w', encoding='utf8') as handle:
        json.dump(report, handle)
sys.exit(exit_code)
`

/**
 * Split a command line into arguments, honouring single and double quotes.
 * @param command - command line to split.
 * @returns the arguments, with quotes removed.
 */
export function splitCommand(command: string): string[] {
  const parts: string[] = []
  let current = ''
  let quote: string | undefined
  let started = false
  for (const character of command.trim()) {
    if (quote !== undefined) {
      if (character === quote) quote = undefined
      else current += character
    } else if (character === '"' || character === '\'') {
      quote = character
      started = true
    } else if (/\s/.test(character)) {
      if (started || current !== '') parts.push(current)
      current = ''
      started = false
    } else {
      current += character
    }
  }
  if (quote !== undefined) throw new Error('unbalanced quote in command')
  if (started || current !== '') parts.push(current)
  return parts
}

const shellQuote = (value: string): string => (/^[\w./:\\@%+=,-]+$/.test(value) ? value : `"${value.replaceAll('"', '\\"')}"`)

/** What `prepareTrace` returns. */
export interface PreparedTrace {
  readonly id: string
  /** `native` runs the command under `strace`; its report is the raw log, read by `trace_report`. */
  readonly language: 'node' | 'python' | 'native'
  readonly report: string
  /** The command to run through the shell tool, from the workspace directory. */
  readonly command: string
}

/**
 * Write the runner for the program's language and build the instrumented command. `node` and
 * `python` get function-level runners; any other program is traced natively under `strace`.
 * @param command - the program's own command line, for example `node app.js --flag` or `./server --port 8080`.
 * @param traceRoot - directory holding the runners (harness data, never the workspace).
 * @param reportDir - directory the program writes its report into; the program creates it, so the sandbox decides whether that is allowed.
 * @param id - id of the trace run; defaults to a time-based id.
 * @returns the id, report path and command to run.
 */
export function prepareTrace(command: string, traceRoot: string, reportDir: string = traceRoot, id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`): PreparedTrace {
  const [program, ...rest] = splitCommand(command)
  if (program === undefined) throw new Error('command is empty')
  const base = (program.replaceAll('\\', '/').split('/').pop() ?? program).toLowerCase().replace(/\.exe$/, '')
  mkdirSync(traceRoot, { recursive: true })
  const report = join(reportDir, `${id}.json`)
  if (base === 'node' || base === 'nodejs') {
    const runner = join(traceRoot, 'node-runner.mjs')
    writeFileSync(runner, NODE_RUNNER)
    // A per-trace preload fixes the report path, so the command needs no shell-specific
    // environment syntax and works the same in bash and PowerShell.
    const preload = join(traceRoot, `${id}.mjs`)
    const toUrl = (path: string): string => `file:///${path.replaceAll('\\', '/')}`.replace('file:////', 'file:///')
    writeFileSync(preload, `process.env.TA_TRACE_OUT = ${JSON.stringify(report)}\nawait import(${JSON.stringify(toUrl(runner))})\n`)
    return { id, language: 'node', report, command: [program, '--import', toUrl(preload), ...rest].map(shellQuote).join(' ') }
  }
  if (base === 'python' || base === 'python3' || base === 'py') {
    const runner = join(traceRoot, 'python-runner.py')
    writeFileSync(runner, PYTHON_RUNNER)
    const script = rest.filter(argument => !argument.startsWith('-'))[0]
    if (script === undefined || rest[0] !== script) throw new Error('trace_prepare supports `python <script.py> [args]`; run modules or -c code with a small wrapper script')
    return { id, language: 'python', report, command: [program, runner, report, ...rest].map(shellQuote).join(' ') }
  }
  const runner = join(traceRoot, 'native-runner.sh')
  writeFileSync(runner, NATIVE_RUNNER)
  const log = join(reportDir, `${id}.strace`)
  return { id, language: 'native', report: log, command: ['sh', runner, log, program, ...rest].map(shellQuote).join(' ') }
}

const shortPath = (file: string, cwd: string): string => {
  const normalized = file.replaceAll('\\', '/')
  const base = cwd.replaceAll('\\', '/').replace(/\/$/, '')
  return normalized.startsWith(`${base}/`) ? normalized.slice(base.length + 1) : normalized
}

/**
 * Turn a trace report into readable text.
 * @param report - the parsed report.
 * @param top - most functions to list.
 * @returns a compact text summary.
 */
export function renderTrace(report: TraceReport, top = 25): string {
  const lines = [
    `${report.language} run of "${report.command}" finished with exit code ${String(report.exitCode)} in ${String(report.durationMs)} ms.`,
    `${String(report.functions.length)} function(s) of your own code ran.`,
  ]
  if (report.error !== undefined) lines.push('', `It ended with an error: ${report.error.message}`, report.error.stack.split('\n').slice(0, 12).join('\n'))
  if (report.order !== undefined && report.order.length > 0) {
    lines.push('', 'First calls, in order:')
    report.order.slice(0, top).forEach((call, index) => lines.push(`${String(index + 1).padStart(3)}. ${call.name}  ${shortPath(call.file, report.cwd)}:${String(call.line)}`))
    if (report.order.length > top) lines.push(`     ... ${String(report.order.length - top)} more distinct functions`)
  }
  lines.push('', 'Most called:')
  for (const fn of report.functions.slice(0, top)) lines.push(`${String(fn.calls).padStart(7)}×  ${fn.name}  ${shortPath(fn.file, report.cwd)}:${String(fn.line)}`)
  if (report.language === 'node') lines.push('', 'Note: for Node the report has call counts, not call order.')
  return lines.join('\n')
}

/**
 * Read and render a report file.
 * @param path - path to work on.
 * @param top - how many entries to include.
 * @returns the rendered report.
 */
export function readTrace(path: string, top?: number): string {
  return renderTrace(JSON.parse(readFileSync(path, 'utf8')) as TraceReport, top)
}
