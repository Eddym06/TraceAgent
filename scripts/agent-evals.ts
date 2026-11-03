/**
 * Agent evaluation bench: run the headless TraceAgent profile on the fixture tasks in
 * `.agents/evals/agent/tasks`, judge each result with the task's own verification
 * commands, and summarize how the agent worked from its session log (steps, tool use,
 * planning, edit style, verification, tokens). It exists so a prompt or loop change is
 * measured instead of guessed: run a label before and after, then `--compare` the files.
 *
 * Real-model runs need the user's provider credentials, like `pnpm traceagent --profile
 * headless`. Run it under Node 24 (`import.meta.main` scripts are skipped on Node 22.17),
 * with the CLI built (`apps/cli/lib/bin.js`).
 *
 *   tsx scripts/agent-evals.ts --list
 *   tsx scripts/agent-evals.ts --selfcheck
 *   tsx scripts/agent-evals.ts --label baseline --repeat 3 [--task id,id] [--persona-file f.txt] [--patch overlay.yml]
 *   tsx scripts/agent-evals.ts --compare a.json b.json
 */

import { spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TASKS_ROOT = join(REPOSITORY_ROOT, '.agents', 'evals', 'agent', 'tasks')
const DEFAULT_CLI = join(REPOSITORY_ROOT, 'apps', 'cli', 'lib', 'bin.js')
const DEFAULT_OUT = join(REPOSITORY_ROOT, '.artifacts', 'agent-evals')
const DEFAULT_TIMEOUT_SECONDS = 600
const FIXTURE_SUFFIX = '.fixture'
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const MUTATING_TOOLS: ReadonlySet<string> = new Set(['write', 'edit', 'replace_lines', 'delete', 'multi_file_edit', 'ast_replace'])
const TARGETED_EDIT_TOOLS: ReadonlySet<string> = new Set(['edit', 'replace_lines', 'multi_file_edit', 'ast_replace'])
const SHELL_TOOLS: ReadonlySet<string> = new Set(['bash', 'pwsh'])
const VERIFICATION_COMMAND = /\b(test|tests|check|lint|typecheck|tsc|build|pytest|vitest|jest|mocha|verify|cargo|go\s+test)\b/i

/** One fixture task as declared in its `task.json`. */
export interface TaskSpec {
  id: string
  title: string
  /** Task text given verbatim to the agent. */
  prompt: string
  /** Commands run in the workspace afterwards; every one must exit 0. */
  verify: string[][]
  /**
   * What the final answer must contain: case-insensitive patterns it must all match, and a workspace
   * file whose trimmed text it must include, for a value the task's own program wrote during the run.
   */
  answer?: { mustMatch?: string[]; mustContainFile?: string }
  /** Workspace-relative files that must stay byte-identical to the fixture. */
  unchanged?: string[]
  /** Special tools the task needs and the headless profile does not mount; see {@link SPECIAL_TOOL_OVERLAYS}. */
  requires?: SpecialTool[]
}

/** Tool groups a task can require beyond the headless profile's base set. */
export type SpecialTool = 'browser'

/**
 * `--patch` overlays that mount a special tool group in the headless profile, keyed by the name
 * a task lists in `requires`.
 */
export const SPECIAL_TOOL_OVERLAYS: Readonly<Record<SpecialTool, string>> = {
  browser: [
    '- insert:',
    '    - id: browser',
    "      name: '@eddym06/traceagent-tool-browser/service'",
    '      config:',
    '        headless: true',
    '        paceMs: 0',
    '        recordToDisk: false',
    '    - id: tool-browser',
    "      name: '@eddym06/traceagent-tool-browser'",
    '',
  ].join('\n'),
}

/** A task plus the directory holding its `workspace/` and optional `solution/`. */
export interface Task extends TaskSpec {
  dir: string
}

/** One decoded session-log row; `data` is present on event rows. */
export interface LogEvent {
  type: string
  time?: number
  data?: Record<string, unknown>
}

/** How the agent worked in one run, derived from its session log. */
export interface Metrics {
  steps: number
  toolCalls: number
  byTool: Record<string, number>
  /** Most tool calls the model issued in one assistant message. */
  maxParallel: number
  /** Whether `todo_write` was used. */
  planned: boolean
  /** Calls to `edit`, `replace_lines`, `multi_file_edit` and `ast_replace`. */
  targetedEdits: number
  /** `write` calls onto a path the run had already read: a whole-file rewrite of an existing file. */
  wholeFileWrites: number
  /** Whether a files changed; false when the run only read. */
  changedFiles: boolean
  /** Whether a check-like shell command ran after the last change; meaningful only when `changedFiles`. */
  verifiedAfterChange: boolean
  /** Reminders injected by the verify-before-finish gate. */
  reminders: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  /** Wall-clock seconds between the first and last logged event. */
  seconds: number
}

/** The outcome of one task run. */
export interface RunResult {
  task: string
  repeat: number
  passed: boolean
  /** The agent never ran (see {@link isInfrastructureError}); such a run is left out of every rate. */
  error: boolean
  failures: string[]
  exitCode: number | null
  timedOut: boolean
  answer: string
  metrics: Metrics | null
}

/**
 * Whether a run never reached the agent: the CLI exited non-zero, did not time out and wrote
 * no session log, as when the CLI is missing, mid-rebuild or cannot reach its credentials.
 * @param run - what the process did.
 * @returns true when the run says nothing about the agent.
 */
export function isInfrastructureError(run: { timedOut: boolean; exitCode: number | null; hasLog: boolean }): boolean {
  return !run.timedOut && run.exitCode !== 0 && !run.hasLog
}

/** A whole bench file as written to disk. */
export interface BenchFile {
  label: string
  startedAt: string
  cli: string
  personaFile: string | null
  patches: string[]
  /** Whether tasks that list `requires` had those tool groups mounted; false is the control group. */
  specialTools: boolean
  runs: RunResult[]
}

/**
 * Load the fixture tasks.
 * @param root - directory containing one directory per task.
 * @param only - task ids to keep; every task when empty.
 * @returns tasks sorted by id.
 */
export function loadTasks(root: string, only: readonly string[] = []): Task[] {
  const tasks = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map((entry) => {
      const dir = join(root, entry.name)
      const spec = JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')) as TaskSpec
      if (spec.id !== entry.name) throw new Error(`agent-evals: task.json id "${spec.id}" does not match directory "${entry.name}"`)
      return { ...spec, dir }
    })
    .filter(task => only.length === 0 || only.includes(task.id))
    .sort((a, b) => a.id.localeCompare(b.id))
  const unknown = only.filter(id => !tasks.some(task => task.id === id))
  if (unknown.length > 0) throw new Error(`agent-evals: unknown task ${unknown.join(', ')}`)
  return tasks
}

/**
 * Copy a fixture tree, dropping the `.fixture` suffix that keeps README and manifest files
 * from being read as repository documents or packages.
 * @param from - source directory.
 * @param to - destination directory; created.
 */
export function copyFixtureTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name)
    if (entry.isDirectory()) {
      copyFixtureTree(source, join(to, entry.name))
    } else {
      const name = entry.name.endsWith(FIXTURE_SUFFIX) ? entry.name.slice(0, -FIXTURE_SUFFIX.length) : entry.name
      copyFileSync(source, join(to, name))
    }
  }
}

/**
 * Run a task's verification commands in a workspace.
 * @param task - task whose `verify` list runs.
 * @param workspace - directory the commands run in.
 * @returns the first failing command with its exit code, or an empty list when all pass.
 */
export function runVerification(task: TaskSpec, workspace: string): string[] {
  const failures: string[] = []
  for (const argv of task.verify) {
    const [program, ...args] = argv as [string, ...string[]]
    const result = spawnSync(program === 'node' ? process.execPath : program, args, { cwd: workspace, encoding: 'utf8', timeout: 120_000 })
    if (result.status !== 0) failures.push(`verify \`${argv.join(' ')}\` exited ${result.status ?? result.error?.message ?? 'without a status'}`)
  }
  return failures
}

/**
 * Judge a finished run against its task.
 * @param task - the task that ran.
 * @param workspace - the run's working directory after the agent finished.
 * @param answer - the agent's final text answer.
 * @returns human-readable failures; empty when the run passed.
 */
export function judge(task: Task, workspace: string, answer: string): string[] {
  const failures = runVerification(task, workspace)
  for (const pattern of task.answer?.mustMatch ?? []) {
    if (!new RegExp(pattern, 'i').test(answer)) failures.push(`answer does not match /${pattern}/`)
  }
  const issued = task.answer?.mustContainFile
  if (issued !== undefined) {
    const file = join(workspace, issued)
    const expected = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
    if (expected === '') failures.push(`${issued} was not written, so there is no value for the answer to contain`)
    else if (!answer.includes(expected)) failures.push(`answer does not contain the value in ${issued}`)
  }
  for (const path of task.unchanged ?? []) {
    const original = join(task.dir, 'workspace', path)
    const source = existsSync(original) ? original : `${original}${FIXTURE_SUFFIX}`
    const current = join(workspace, path)
    if (!existsSync(current) || !readFileSync(current).equals(readFileSync(source))) failures.push(`${path} changed but must stay unchanged`)
  }
  return failures
}

/**
 * Check that fixtures are valid: the initial workspace fails its verification (except a
 * read-only task, judged by answer and unchanged files) and the reference solution passes.
 * @param task - the task to check.
 * @param scratch - empty directory to work in.
 * @returns problems found; empty when the fixture is sound.
 */
export function selfCheck(task: Task, scratch: string): string[] {
  const problems: string[] = []
  const initial = join(scratch, 'initial')
  copyFixtureTree(join(task.dir, 'workspace'), initial)
  const solutionDir = join(task.dir, 'solution')
  const readOnly = !existsSync(solutionDir)
  const initialFailures = runVerification(task, initial)
  if (readOnly) {
    if (initialFailures.length > 0) problems.push(`read-only task fails its own verification: ${initialFailures.join('; ')}`)
    return problems
  }
  if (initialFailures.length === 0) problems.push('verification already passes before the agent runs')
  const solved = join(scratch, 'solved')
  copyFixtureTree(join(task.dir, 'workspace'), solved)
  copyFixtureTree(solutionDir, solved)
  // A task whose answer must carry a value from a file is judged with that value from the reference solution.
  const issued = task.answer?.mustContainFile
  const answer = issued !== undefined && existsSync(join(solved, issued)) ? readFileSync(join(solved, issued), 'utf8') : ''
  const solvedFailures = judge(task, solved, answer)
  if (solvedFailures.length > 0) problems.push(`reference solution fails: ${solvedFailures.join('; ')}`)
  return problems
}

/**
 * Decode a session log: concatenated zstd frames of JSON lines.
 * @param buffer - the bytes of `session.v*.jsonl.zstd`.
 * @returns rows in log order.
 */
export function decodeSessionLog(buffer: Buffer): LogEvent[] {
  const starts: number[] = []
  for (let at = buffer.indexOf(ZSTD_MAGIC); at !== -1; at = buffer.indexOf(ZSTD_MAGIC, at + 1)) starts.push(at)
  const text = starts.map((start, index) => zstdDecompressSync(buffer.subarray(start, starts[index + 1] ?? buffer.length)).toString('utf8')).join('')
  return text.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as LogEvent)
}

interface ToolCallBlock {
  type: 'tool-call'
  name: string
  arguments: string
}

/** Tool-call blocks of one assistant message, with arguments parsed leniently. */
function toolCallsOf(event: LogEvent): { name: string; args: Record<string, unknown> }[] {
  const message = event.data?.['message'] as { content?: { type: string }[] } | undefined
  return (message?.content ?? [])
    .filter((block): block is ToolCallBlock => block.type === 'tool-call')
    .map((block) => {
      let args: Record<string, unknown> = {}
      try {
        args = JSON.parse(block.arguments) as Record<string, unknown>
      } catch {
        // Malformed arguments from the model are counted as a call with no readable arguments.
      }
      return { name: block.name, args }
    })
}

/** Normalize a path for comparing read and write targets. */
function normalizePath(path: unknown): string {
  return typeof path === 'string' ? path.split('\\').join('/').toLowerCase() : ''
}

/**
 * Summarize how the agent worked.
 * @param events - decoded session log.
 * @returns the run's metrics.
 */
export function extractMetrics(events: readonly LogEvent[]): Metrics {
  const byTool: Record<string, number> = {}
  const readPaths = new Set<string>()
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }
  let steps = 0
  let toolCalls = 0
  let maxParallel = 0
  let targetedEdits = 0
  let wholeFileWrites = 0
  let reminders = 0
  let changedFiles = false
  let verifiedAfterChange = false
  for (const event of events) {
    if (event.type === 'step/start') steps++
    if (event.type === 'user/message' && (event.data?.['source'] as { kind?: string; plugin?: string } | undefined)?.plugin === 'verify-before-finish') reminders++
    if (event.type !== 'assistant/message') continue
    const tokens = event.data?.['usage'] as Partial<Record<keyof typeof usage, number>> | undefined
    usage.inputTokens += tokens?.inputTokens ?? 0
    usage.outputTokens += tokens?.outputTokens ?? 0
    usage.cacheReadTokens += tokens?.cacheReadTokens ?? 0
    const calls = toolCallsOf(event)
    maxParallel = Math.max(maxParallel, calls.length)
    for (const call of calls) {
      toolCalls++
      byTool[call.name] = (byTool[call.name] ?? 0) + 1
      if (call.name === 'read') readPaths.add(normalizePath(call.args['file_path']))
      if (call.name === 'write' && readPaths.has(normalizePath(call.args['file_path']))) wholeFileWrites++
      if (TARGETED_EDIT_TOOLS.has(call.name)) targetedEdits++
      if (MUTATING_TOOLS.has(call.name) && call.args['preview'] !== true) {
        changedFiles = true
        verifiedAfterChange = false
      } else if (SHELL_TOOLS.has(call.name) && typeof call.args['command'] === 'string' && VERIFICATION_COMMAND.test(call.args['command'])) {
        verifiedAfterChange = true
      }
    }
  }
  const times = events.flatMap(event => event.time === undefined ? [] : [event.time])
  const seconds = times.length < 2 ? 0 : (Math.max(...times) - Math.min(...times)) / 1000
  return {
    steps, toolCalls, byTool, maxParallel, planned: (byTool['todo_write'] ?? 0) > 0, targetedEdits, wholeFileWrites,
    changedFiles, verifiedAfterChange, reminders, ...usage, seconds,
  }
}

/**
 * Render a persona text as a `--patch` overlay that replaces the system-prompt persona.
 * @param persona - persona prefix text; may use `{{model}}` and `{{cwd}}`.
 * @returns YAML for a patch file.
 */
export function personaOverlay(persona: string): string {
  const body = persona.replace(/\n+$/, '').split('\n').map(line => line === '' ? '' : `      ${line}`).join('\n')
  return `- id: system-prompt\n  config:\n    personaSuffix: Your working directory is {{cwd}}.\n    personaPrefix: |-\n${body}\n`
}

/** Median of a non-empty list. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] as number : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
}

/** Share of runs satisfying a predicate, as a percentage. */
function percent(runs: readonly Metrics[], predicate: (metrics: Metrics) => boolean): number {
  return runs.length === 0 ? 0 : Math.round(100 * runs.filter(predicate).length / runs.length)
}

/** Aggregate figures of one bench file. */
export interface Summary {
  label: string
  runs: number
  /** Runs that never reached the agent; excluded from {@link Summary.passRate} and every other rate. */
  errors: number
  passRate: number
  medianSteps: number
  medianToolCalls: number
  medianSeconds: number
  meanInputTokens: number
  meanOutputTokens: number
  plannedRate: number
  targetedEditRate: number
  wholeFileWrites: number
  verifiedRate: number
  reminders: number
}

/**
 * Aggregate a bench file.
 * @param file - results of one labelled bench run.
 * @returns summary figures; zeros when no run produced a log.
 */
export function summarize(file: BenchFile): Summary {
  const measured = file.runs.flatMap(run => run.metrics === null ? [] : [run.metrics])
  const changed = measured.filter(metrics => metrics.changedFiles)
  const mean = (pick: (metrics: Metrics) => number): number => {
    const total = measured.reduce((sum, metrics) => sum + pick(metrics), 0)
    return measured.length === 0 ? 0 : Math.round(total / measured.length)
  }
  const valid = file.runs.filter(run => !run.error)
  return {
    label: file.label,
    runs: file.runs.length,
    errors: file.runs.length - valid.length,
    passRate: valid.length === 0 ? 0 : Math.round(100 * valid.filter(run => run.passed).length / valid.length),
    medianSteps: measured.length === 0 ? 0 : median(measured.map(metrics => metrics.steps)),
    medianToolCalls: measured.length === 0 ? 0 : median(measured.map(metrics => metrics.toolCalls)),
    medianSeconds: measured.length === 0 ? 0 : Math.round(median(measured.map(metrics => metrics.seconds))),
    meanInputTokens: mean(metrics => metrics.inputTokens),
    meanOutputTokens: mean(metrics => metrics.outputTokens),
    plannedRate: percent(changed, metrics => metrics.planned),
    targetedEditRate: percent(changed, metrics => metrics.targetedEdits > 0),
    wholeFileWrites: mean(metrics => metrics.wholeFileWrites),
    verifiedRate: percent(changed, metrics => metrics.verifiedAfterChange),
    reminders: mean(metrics => metrics.reminders),
  }
}

/**
 * Render a markdown comparison table, one column per bench file.
 * @param summaries - summaries in column order.
 * @returns markdown.
 */
export function renderComparison(summaries: readonly Summary[]): string {
  const rows: [string, (summary: Summary) => string | number][] = [
    ['runs', s => s.runs],
    ['infrastructure errors (left out of every rate)', s => s.errors],
    ['pass rate %', s => s.passRate],
    ['median steps', s => s.medianSteps],
    ['median tool calls', s => s.medianToolCalls],
    ['median seconds', s => s.medianSeconds],
    ['mean input tokens', s => s.meanInputTokens],
    ['mean output tokens', s => s.meanOutputTokens],
    ['planned with todo_write % (runs that changed files)', s => s.plannedRate],
    ['used a targeted edit tool % (runs that changed files)', s => s.targetedEditRate],
    ['mean whole-file rewrites of read files', s => s.wholeFileWrites],
    ['verified after last change % (runs that changed files)', s => s.verifiedRate],
    ['mean finish-gate reminders', s => s.reminders],
  ]
  const header = `| metric | ${summaries.map(s => s.label).join(' | ')} |`
  const rule = `|---|${summaries.map(() => '---').join('|')}|`
  return [header, rule, ...rows.map(([name, value]) => `| ${name} | ${summaries.map(value).join(' | ')} |`)].join('\n')
}

/** Find the newest session log written for a workspace directory name. */
function findSessionLog(workspaceName: string): string | undefined {
  const sessionsRoot = join(process.env['TA_HOME'] ?? join(homedir(), '.ta'), 'sessions')
  if (!existsSync(sessionsRoot)) return undefined
  const projectDirs = readdirSync(sessionsRoot).filter(name => name.endsWith(`${workspaceName}--`))
  const logs = projectDirs.flatMap(project => readdirSync(join(sessionsRoot, project))
    .map(session => join(sessionsRoot, project, session))
    .flatMap(sessionDir => readdirSync(sessionDir)
      .filter(file => /^session\.v\d+\.jsonl\.zstd$/.test(file))
      .map(file => join(sessionDir, file))))
  return logs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
}

/** Options of one bench invocation. */
interface BenchOptions {
  cli: string
  patches: string[]
  timeoutSeconds: number
  repeat: number
  specialTools: boolean
}

/**
 * Write the overlays that mount a task's special tool groups.
 * @param requires - the groups the task lists.
 * @param directory - existing directory to write the overlay files in.
 * @returns the overlay file paths, in the order given.
 */
export function specialToolPatches(requires: readonly SpecialTool[], directory: string): string[] {
  return requires.map((tool) => {
    const file = join(directory, `special-${tool}.yml`)
    writeFileSync(file, SPECIAL_TOOL_OVERLAYS[tool])
    return file
  })
}

/** Run one task once through the headless profile and judge it. */
function runTask(task: Task, repeat: number, options: BenchOptions, root: string): RunResult {
  const workspace = join(root, `${task.id}-${repeat}-${process.pid}`)
  copyFixtureTree(join(task.dir, 'workspace'), workspace)
  const special = options.specialTools ? specialToolPatches(task.requires ?? [], root) : []
  const patchArgs = [...options.patches, ...special].flatMap(patch => ['--patch', patch])
  const run = spawnSync(process.execPath, [options.cli, '--profile', 'headless', ...patchArgs, task.prompt], {
    cwd: workspace,
    encoding: 'utf8',
    timeout: options.timeoutSeconds * 1000,
    maxBuffer: 64 * 1024 * 1024,
  })
  const timedOut = run.error !== undefined && 'code' in run.error && run.error.code === 'ETIMEDOUT'
  const answer = run.stdout
  const failures = judge(task, workspace, answer)
  if (timedOut) failures.push(`agent timed out after ${options.timeoutSeconds}s`)
  else if (run.status !== 0) failures.push(`agent exited ${run.status ?? run.error?.message ?? 'without a status'}`)
  const logPath = findSessionLog(workspace.split(/[\\/]/).at(-1) as string)
  let metrics: Metrics | null = null
  if (logPath === undefined) failures.push('no session log found')
  else metrics = extractMetrics(decodeSessionLog(readFileSync(logPath)))
  const error = isInfrastructureError({ timedOut, exitCode: run.status, hasLog: logPath !== undefined })
  return { task: task.id, repeat, passed: failures.length === 0, error, failures, exitCode: run.status, timedOut, answer, metrics }
}

/** Entry point. */
function main(): void {
  const { values, positionals } = parseArgs({
    options: {
      list: { type: 'boolean', default: false },
      selfcheck: { type: 'boolean', default: false },
      compare: { type: 'boolean', default: false },
      label: { type: 'string', default: 'run' },
      task: { type: 'string' },
      repeat: { type: 'string', default: '1' },
      cli: { type: 'string', default: DEFAULT_CLI },
      'persona-file': { type: 'string' },
      'no-special-tools': { type: 'boolean', default: false },
      patch: { type: 'string', multiple: true, default: [] },
      out: { type: 'string', default: DEFAULT_OUT },
      timeout: { type: 'string', default: String(DEFAULT_TIMEOUT_SECONDS) },
    },
    allowPositionals: true,
  })
  const tasks = loadTasks(TASKS_ROOT, values.task === undefined ? [] : values.task.split(','))

  if (values.list) {
    for (const task of tasks) process.stdout.write(`${task.id}\t${task.title}\n`)
    return
  }
  if (values.selfcheck) {
    const scratch = mkdtempSync(join(tmpdir(), 'agent-evals-selfcheck-'))
    let bad = 0
    for (const task of tasks) {
      const problems = selfCheck(task, join(scratch, task.id))
      process.stdout.write(`${problems.length === 0 ? 'ok  ' : 'FAIL'} ${task.id}${problems.length === 0 ? '' : `: ${problems.join('; ')}`}\n`)
      bad += problems.length
    }
    rmSync(scratch, { recursive: true, force: true })
    process.exitCode = bad === 0 ? 0 : 1
    return
  }
  if (values.compare) {
    process.stdout.write(`${renderComparison(positionals.map(file => summarize(JSON.parse(readFileSync(file, 'utf8')) as BenchFile)))}\n`)
    return
  }

  if (!existsSync(values.cli)) throw new Error(`agent-evals: CLI not built at ${values.cli}`)
  const root = mkdtempSync(join(tmpdir(), 'agent-evals-'))
  const patches = [...values.patch]
  const personaFile = values['persona-file'] ?? null
  if (personaFile !== null) {
    const overlay = join(root, 'persona-overlay.yml')
    writeFileSync(overlay, personaOverlay(readFileSync(personaFile, 'utf8')))
    patches.push(overlay)
  }
  const specialTools = !values['no-special-tools']
  const options: BenchOptions = {
    cli: values.cli, patches, timeoutSeconds: Number(values.timeout), repeat: Number(values.repeat), specialTools,
  }
  const startedAt = new Date().toISOString()
  const bench: BenchFile = { label: values.label, startedAt, cli: values.cli, personaFile, patches: values.patch, specialTools, runs: [] }
  for (const task of tasks) {
    for (let repeat = 1; repeat <= options.repeat; repeat++) {
      const result = runTask(task, repeat, options, root)
      bench.runs.push(result)
      const m = result.metrics
      const verdict = result.error ? 'ERROR' : result.passed ? 'PASS' : 'FAIL'
      const shape = m === null ? '' : ` steps=${m.steps} calls=${m.toolCalls} ${Math.round(m.seconds)}s`
      process.stdout.write(`${verdict} ${task.id}#${repeat}${shape}${result.failures.length === 0 ? '' : ` — ${result.failures.join('; ')}`}\n`)
    }
  }
  mkdirSync(values.out, { recursive: true })
  const file = join(values.out, `${values.label}-${bench.startedAt.replace(/[:.]/g, '-')}.json`)
  writeFileSync(file, `${JSON.stringify(bench, null, 2)}\n`)
  rmSync(root, { recursive: true, force: true })
  process.stdout.write(`\n${renderComparison([summarize(bench)])}\n\nwrote ${file}\n`)
}

if (import.meta.main) main()
