/**
 * The `run_tests` tool: run a project's tests and return only what failed and where, instead of the
 * whole console output. The framework is detected from the project files (or named by the caller),
 * run through `ctx.subprocess` in machine-readable mode where the framework has one, and its output
 * is parsed into counts plus one entry per failing test. Output the parser cannot read is returned
 * as a bounded tail, so a build error or a crash is never reported as a clean run.
 * @module @eddym06/traceagent-tool-extras/run-tests
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { capture } from './capture.ts'

/** Frameworks the tool can run and parse. */
export const FRAMEWORKS = ['vitest', 'jest', 'pytest', 'go', 'node'] as const
/** One supported test framework. */
export type Framework = typeof FRAMEWORKS[number]

/** Seconds one run may take when the caller names no limit. */
export const DEFAULT_TIMEOUT_SECONDS = 300
/** Largest `timeout_seconds` one call accepts. */
export const MAX_TIMEOUT_SECONDS = 1800
/** Failing tests listed in full when the caller names no limit. */
export const DEFAULT_MAX_FAILURES = 15
/** Largest `max_failures` one call accepts. */
export const MAX_FAILURES_LIMIT = 100
const MESSAGE_LINES = 12
const MESSAGE_CHARS = 1200
const TAIL_LINES = 60
const TAIL_CHARS = 6000

/** One failing test. */
export interface TestFailure {
  /** Full test name, including its suites. */
  readonly name: string
  /** File that holds the test, when the framework reports one. */
  readonly file?: string
  /** Assertion or error text, as the framework printed it. */
  readonly message: string
}

/** What a run reported. */
export interface TestSummary {
  readonly total: number
  readonly passed: number
  readonly failed: number
  readonly skipped: number
  readonly failures: readonly TestFailure[]
  readonly durationMs?: number
}

const ANSI = /\u001B\[[0-9;]*[A-Za-z]/g

/** Remove terminal colour codes from captured output. */
function plain(text: string): string {
  return text.replace(ANSI, '')
}

/** One framework's own result file entry, as Jest and Vitest write it. */
interface JestAssertion {
  readonly fullName?: string
  readonly title?: string
  readonly status?: string
  readonly failureMessages?: readonly string[]
}

interface JestSuite {
  readonly name?: string
  readonly status?: string
  readonly message?: string
  readonly assertionResults?: readonly JestAssertion[]
}

interface JestReport {
  readonly numTotalTests?: number
  readonly numPassedTests?: number
  readonly numFailedTests?: number
  readonly numPendingTests?: number
  readonly numTodoTests?: number
  readonly testResults?: readonly JestSuite[]
}

/**
 * Read the JSON report that `vitest --reporter=json` and `jest --json` print.
 * @param output - captured stdout, which may hold other text before and after the report.
 * @returns the summary, or undefined when no report is present.
 */
export function parseJestJson(output: string): TestSummary | undefined {
  const start = output.indexOf('{"numTotalTestSuites"')
  const end = output.lastIndexOf('}')
  if (start < 0 || end < start) return undefined
  let report: JestReport
  try {
    report = JSON.parse(output.slice(start, end + 1)) as JestReport
  } catch {
    // Text after the report that happens to contain a brace: the output is not one clean report.
    return undefined
  }
  const failures: TestFailure[] = []
  for (const suite of report.testResults ?? []) {
    const failed = (suite.assertionResults ?? []).filter(test => test.status === 'failed')
    for (const test of failed) {
      failures.push({
        name: test.fullName ?? test.title ?? '(unnamed test)',
        ...suite.name === undefined ? {} : { file: suite.name },
        message: (test.failureMessages ?? []).join('\n'),
      })
    }
    // A suite that failed to load (syntax error, missing import) has no per-test rows.
    if (suite.status === 'failed' && failed.length === 0) {
      failures.push({ name: suite.name ?? '(unnamed suite)', ...suite.name === undefined ? {} : { file: suite.name }, message: suite.message ?? '' })
    }
  }
  return {
    total: report.numTotalTests ?? 0,
    passed: report.numPassedTests ?? 0,
    failed: report.numFailedTests ?? 0,
    skipped: (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0),
    failures,
  }
}

/**
 * Read `pytest -q -rf` output.
 * @param output - captured stdout.
 * @returns the summary, or undefined when the closing summary line is missing.
 */
export function parsePytest(output: string): TestSummary | undefined {
  const text = plain(output)
  const closing = /^=*\s*(?:(\d+) failed)?[, ]*(?:(\d+) passed)?[, ]*(?:(\d+) skipped)?[^\n]*? in ([\d.]+)s/m.exec(text)
  if (closing === null) return undefined
  const [, failed = '0', passed = '0', skipped = '0', seconds = '0'] = closing
  const failures = [...text.matchAll(/^FAILED (\S+?)(?: - (.*))?$/gm)].map((match) => {
    const name = match[1] as string
    const file = name.split('::')[0]
    return { name, ...file === undefined || file === name ? {} : { file }, message: match[2] ?? '' }
  })
  return {
    total: Number(failed) + Number(passed) + Number(skipped),
    passed: Number(passed),
    failed: Number(failed),
    skipped: Number(skipped),
    failures,
    durationMs: Math.round(Number(seconds) * 1000),
  }
}

/** The lines from `start` that belong to a YAML block whose key is indented by `indent` columns. */
function blockLines(lines: readonly string[], start: number, indent: number): string[] {
  let end = start
  while (end < lines.length) {
    const line = lines[end] as string
    if (line.trim() !== '' && line.length - line.trimStart().length <= indent) break
    end += 1
  }
  return lines.slice(start, end)
}

/** Remove the indentation the block's lines share. */
function dedent(block: readonly string[]): string {
  const widths = block.filter(line => line.trim() !== '').map(line => line.length - line.trimStart().length)
  const width = widths.length === 0 ? 0 : Math.min(...widths)
  return block.map(line => line.slice(width)).join('\n').trim()
}

/**
 * Read the TAP stream of `node --test --test-reporter=tap`.
 * @param output - captured stdout.
 * @returns the summary, or undefined when no TAP result lines are present.
 */
export function parseTap(output: string): TestSummary | undefined {
  const lines = plain(output).split(/\r?\n/)
  let rows = 0
  const found: { name: string; file?: string; message: string; suite: boolean }[] = []
  let current: { name: string; file?: string; message: string; suite: boolean } | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string
    const result = /^\s*(not ok|ok) \d+ - (.*)$/.exec(line)
    if (result !== null) {
      current = undefined
      rows += 1
      if (result[1] === 'not ok') {
        current = { name: (result[2] as string).replace(/\s+#\s*(SKIP|TODO).*$/i, ''), message: '', suite: false }
        found.push(current)
      }
      continue
    }
    if (current === undefined) continue
    const error = /^(\s+)error: (.*)$/.exec(line)
    if (error !== null) {
      const [, indent = '', value = ''] = error
      if (/^[|>][-+]?$/.test(value)) {
        // A multi-line message is a YAML block: every following line indented deeper than its key.
        const block = blockLines(lines, index + 1, indent.length)
        current.message = dedent(block)
        index += block.length
      } else current.message = value.replace(/^'|'$/g, '')
      continue
    }
    const location = /^\s+location: '?(.*?)'?$/.exec(line)
    // The reporter escapes backslashes, which would show every Windows separator twice.
    if (location !== null) current.file = (location[1] as string).replace(/\\\\/g, '\\').replace(/^file:\/\/\/?/, '')
    // A suite row only repeats the failure of a test inside it.
    if (/^\s+failureType: 'subtestsFailed'/.test(line)) current.suite = true
  }
  if (rows === 0) return undefined
  const count = (label: string): number | undefined => {
    const match = new RegExp(`^# ${label} (\\d+)`, 'm').exec(output)
    return match === null ? undefined : Number(match[1])
  }
  const failures = found
    .filter(test => !test.suite)
    .map(({ name, file, message }) => ({ name, ...file === undefined ? {} : { file }, message }))
  const failed = count('fail') ?? failures.length
  const skipped = count('skipped') ?? 0
  const total = count('tests') ?? rows
  const duration = /^# duration_ms ([\d.]+)/m.exec(output)
  return {
    total,
    passed: count('pass') ?? total - failed - skipped,
    failed,
    skipped,
    failures,
    ...duration === null ? {} : { durationMs: Math.round(Number(duration[1])) },
  }
}

interface GoEvent {
  readonly Action?: string
  readonly Test?: string
  readonly Package?: string
  readonly Output?: string
  readonly Elapsed?: number
}

/**
 * Read `go test -json` output.
 * @param output - captured stdout, one JSON event per line.
 * @returns the summary, or undefined when no test events are present.
 */
export function parseGoJson(output: string): TestSummary | undefined {
  const events: GoEvent[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue
    try {
      events.push(JSON.parse(line) as GoEvent)
    } catch {
      // A line that only looks like JSON (compiler output): not an event.
      continue
    }
  }
  const logs = new Map<string, string[]>()
  let passed = 0
  let skipped = 0
  const failures: TestFailure[] = []
  for (const event of events) {
    if (event.Test === undefined) continue
    const key = `${event.Package ?? ''} ${event.Test}`
    if (event.Action === 'output') {
      const text = (event.Output ?? '').replace(/\r?\n$/, '')
      if (!/^(=== |--- |\s*--- )/.test(text)) logs.set(key, [...logs.get(key) ?? [], text.trim()])
    } else if (event.Action === 'pass') passed += 1
    else if (event.Action === 'skip') skipped += 1
    else if (event.Action === 'fail') {
      failures.push({
        name: event.Test,
        ...event.Package === undefined ? {} : { file: event.Package },
        message: (logs.get(key) ?? []).join('\n'),
      })
    }
  }
  const total = passed + skipped + failures.length
  if (total === 0) return undefined
  return { total, passed, failed: failures.length, skipped, failures }
}

/** Project facts the framework choice reads. */
export interface ProjectFacts {
  /** Parsed `package.json`, when the project has one. */
  readonly packageJson?: { readonly dependencies?: Record<string, string>; readonly devDependencies?: Record<string, string> }
  /** Names of the files in the project root. */
  readonly files: ReadonlySet<string>
}

/** The framework and package runner chosen for a project. */
export interface Choice {
  readonly framework: Framework
  /** Runner prefix for JavaScript frameworks; empty for the others. */
  readonly runner: readonly string[]
}

/**
 * Choose the package runner a JavaScript project's lock file implies.
 * @param files - names of the files in the project root.
 * @returns the runner prefix: pnpm, yarn, bunx, or npx without installing.
 */
export function packageRunner(files: ReadonlySet<string>): readonly string[] {
  const windows = process.platform === 'win32' ? '.cmd' : ''
  if (files.has('pnpm-lock.yaml')) return [`pnpm${windows}`, 'exec']
  if (files.has('yarn.lock')) return [`yarn${windows}`]
  if (files.has('bun.lock') || files.has('bun.lockb')) return [`bunx${windows}`]
  return [`npx${windows}`, '--no']
}

/**
 * Choose the framework and, for JavaScript projects, the package runner.
 * @param facts - what the project root contains.
 * @returns the choice, or undefined when no supported framework is found.
 */
export function chooseFramework(facts: ProjectFacts): Choice | undefined {
  const dependencies = { ...facts.packageJson?.dependencies, ...facts.packageJson?.devDependencies }
  const runner = packageRunner(facts.files)
  if ('vitest' in dependencies) return { framework: 'vitest', runner }
  if ('jest' in dependencies) return { framework: 'jest', runner }
  if (facts.files.has('pytest.ini') || facts.files.has('pyproject.toml') || facts.files.has('conftest.py')) return { framework: 'pytest', runner: [] }
  if (facts.files.has('go.mod')) return { framework: 'go', runner: [] }
  if (facts.packageJson !== undefined) return { framework: 'node', runner: [] }
  return undefined
}

/**
 * Build the command that runs one framework in its machine-readable mode.
 * @param choice - the framework and runner.
 * @param filter - a test file, directory, or name pattern; omit to run everything.
 * @returns the executable followed by its arguments.
 */
export function buildCommand(choice: Choice, filter?: string): string[] {
  const rest = filter === undefined ? [] : [filter]
  switch (choice.framework) {
    case 'vitest': return [...choice.runner, 'vitest', 'run', '--reporter=json', ...rest]
    case 'jest': return [...choice.runner, 'jest', '--json', ...rest]
    case 'pytest': return [process.platform === 'win32' ? 'python' : 'python3', '-m', 'pytest', '-q', '--tb=short', '-rf', ...rest]
    case 'go': return ['go', 'test', '-json', ...filter === undefined ? ['./...'] : ['-run', filter, './...']]
    case 'node': return [process.execPath, '--test', '--test-reporter=tap', ...rest]
  }
}

/**
 * Parse one framework's output.
 * @param framework - the framework that produced it.
 * @param output - captured stdout.
 * @returns the summary, or undefined when the output cannot be read.
 */
export function parseOutput(framework: Framework, output: string): TestSummary | undefined {
  switch (framework) {
    case 'vitest':
    case 'jest': return parseJestJson(output)
    case 'pytest': return parsePytest(output)
    case 'go': return parseGoJson(output)
    case 'node': return parseTap(output)
  }
}

/** Cut a failure message to its first lines, without colour codes. */
function trimMessage(message: string): string {
  const lines = plain(message).trim().split(/\r?\n/)
  const kept = lines.slice(0, MESSAGE_LINES).join('\n')
  const cut = lines.length > MESSAGE_LINES || kept.length > MESSAGE_CHARS
  return `${kept.slice(0, MESSAGE_CHARS)}${cut ? '\n...' : ''}`
}

/**
 * Render the result for the model: counts first, then one block per failing test.
 * @param framework - the framework that ran.
 * @param summary - the parsed result.
 * @param maxFailures - failing tests listed in full.
 * @returns the model-facing text.
 */
export function formatSummary(framework: Framework, summary: TestSummary, maxFailures: number): string {
  const seconds = summary.durationMs === undefined ? '' : ` in ${(summary.durationMs / 1000).toFixed(1)}s`
  const head = summary.failed === 0
    ? `All tests passed (${framework}): ${String(summary.passed)} passed${summary.skipped > 0 ? `, ${String(summary.skipped)} skipped` : ''}${seconds}`
    : `${String(summary.failed)} of ${String(summary.total)} tests failed (${framework}): ${String(summary.passed)} passed${summary.skipped > 0 ? `, ${String(summary.skipped)} skipped` : ''}${seconds}`
  const shown = summary.failures.slice(0, maxFailures)
  const blocks = shown.map((failure) => {
    const where = failure.file === undefined ? '' : `\n  in ${failure.file}`
    const message = trimMessage(failure.message)
    return `FAIL ${failure.name}${where}${message === '' ? '' : `\n${message.split('\n').map(line => `  ${line}`).join('\n')}`}`
  })
  const more = summary.failures.length > shown.length ? [`... and ${String(summary.failures.length - shown.length)} more failing tests (raise max_failures to see them)`] : []
  return [head, ...blocks, ...more].join('\n\n')
}

/**
 * The end of unparsed output, bounded in lines and characters.
 * @param stdout - captured stdout.
 * @param stderr - captured stderr.
 * @returns the last lines of both, without colour codes.
 */
export function outputTail(stdout: string, stderr: string): string {
  const lines = plain(`${stdout}\n${stderr}`).split(/\r?\n/).filter(line => line.trim() !== '')
  const tail = lines.slice(-TAIL_LINES).join('\n')
  return tail.length > TAIL_CHARS ? `...${tail.slice(-TAIL_CHARS)}` : tail
}

/** Read the project root facts from disk. */
function readFacts(directory: string): ProjectFacts {
  const names = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'pytest.ini', 'pyproject.toml', 'conftest.py', 'go.mod']
  const files = new Set(names.filter(name => existsSync(join(directory, name))))
  const manifest = join(directory, 'package.json')
  if (!existsSync(manifest)) return { files }
  try {
    return { files, packageJson: JSON.parse(readFileSync(manifest, 'utf8')) as NonNullable<ProjectFacts['packageJson']> }
  } catch {
    // A package.json that does not parse: the project is treated as having none.
    return { files }
  }
}

/** Integer argument inside inclusive bounds. */
function bounded(value: number | undefined, fallback: number, name: string, max: number): number {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`run_tests: ${name} must be an integer from 1 to ${String(max)}`)
  return value
}

/** Arguments of `run_tests`. */
interface RunTestsArgs {
  framework?: Framework
  filter?: string
  directory?: string
  timeout_seconds?: number
  max_failures?: number
}

/**
 * Register the `run_tests` tool.
 * @param ctx - plugin context carrying `ctx.tools` and `ctx.subprocess`.
 */
export function registerRunTestsTool(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'run_tests',
    description: 'Run the project tests and report only the failures: counts, then each failing test with its file and error text. Detects vitest, jest, pytest, go test or node:test from the project files. Prefer it to running the test command in a shell, which prints every passing test too.',
    parameters: {
      framework: { type: 'string', enum: [...FRAMEWORKS], description: 'Force one framework instead of detecting it.' },
      filter: { type: 'string', description: 'A test file, a directory, or (for go) a name pattern; omit to run every test.' },
      directory: { type: 'string', description: 'Project directory, relative to the workspace. Defaults to the workspace root.' },
      timeout_seconds: { type: 'number', description: `Stop the run after this many seconds. Defaults to ${String(DEFAULT_TIMEOUT_SECONDS)}, at most ${String(MAX_TIMEOUT_SECONDS)}.` },
      max_failures: { type: 'number', description: `Failing tests to list in full. Defaults to ${String(DEFAULT_MAX_FAILURES)}, at most ${String(MAX_FAILURES_LIMIT)}.` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          passed: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args: RunTestsArgs, exec: ToolExecution) {
      const timeout = bounded(args.timeout_seconds, DEFAULT_TIMEOUT_SECONDS, 'timeout_seconds', MAX_TIMEOUT_SECONDS)
      const maxFailures = bounded(args.max_failures, DEFAULT_MAX_FAILURES, 'max_failures', MAX_FAILURES_LIMIT)
      const base = exec.agent?.session.header.cwd ?? process.cwd()
      const directory = args.directory === undefined ? base : resolve(base, args.directory)
      if (!existsSync(directory)) throw new Error(`run_tests: directory does not exist: ${directory}`)
      const choice = args.framework === undefined
        ? chooseFramework(readFacts(directory))
        : { framework: args.framework, runner: packageRunner(readFacts(directory).files) }
      if (choice === undefined) {
        throw new Error('run_tests: no supported test framework found (vitest, jest, pytest, go, node:test); pass framework to choose one')
      }
      const argv = buildCommand(choice, args.filter)
      const started = Date.now()
      const result = await capture(ctx, exec, argv, timeout * 1000, directory)
      if (result.missing) throw new Error(`run_tests: ${argv[0] as string} could not be started (${result.stderr.trim().slice(0, 200)})`)
      if (Date.now() - started >= timeout * 1000 - 500) throw new Error(`run_tests: stopped after ${String(timeout)}s without finishing`)
      const summary = parseOutput(choice.framework, result.stdout)
      if (summary === undefined) {
        const text = `Could not read ${choice.framework} output (exit ${String(result.exitCode)}); the end of it:\n${outputTail(result.stdout, result.stderr)}`
        return { text, passed: false }
      }
      let text = formatSummary(choice.framework, summary, maxFailures)
      // A non-zero exit with no failing test is a crash or a build error the parser cannot see.
      if (result.exitCode !== 0 && summary.failed === 0) text += `\n\nThe run exited with code ${String(result.exitCode)}; the end of the output:\n${outputTail(result.stdout, result.stderr)}`
      return { text, passed: result.exitCode === 0 && summary.failed === 0 }
    },
    presentCall(args): { card: 'generic'; title: string; kind: 'execute' } {
      return { card: 'generic', title: `Run tests${args.filter === undefined ? '' : ` (${args.filter})`}`, kind: 'execute' }
    },
  }))
}
