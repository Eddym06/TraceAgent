/**
 * Model-facing `test_impact`: finds the files changed in the working tree (or since a base branch),
 * the test files that import them directly or through other modules, and runs only those tests
 * through the deployment's `bash` or `pwsh` tool, under the same sandbox and approvals as any command.
 * @module @eddym06/traceagent-tool-test-impact
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { readSmallText } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { pickShell, runNestedShell } from '@eddym06/traceagent-tool-run-chain'
import type { NestedShellValue, ShellKind } from '@eddym06/traceagent-tool-run-chain'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution, ToolExecutionResult } from '@eddym06/traceagent-tools'
import { sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import { affectedTests, importGraph, isTestFile, languageOf } from './graph.ts'
import type { Language, Reason, WorkspacePackage } from './graph.ts'

export {
  affectedTests, importGraph, isTestFile, languageOf, nodeSpecifiers, normalize, pythonImports, resolveNode, resolvePython,
} from './graph.ts'
export type { Language, PythonImport, Reason, Workspace, WorkspacePackage } from './graph.ts'

export const name = 'tool-test-impact'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for `test_impact`. */
export interface Config {
  /** The shell tool the runs go through; `auto` takes `bash` when it is registered, otherwise `pwsh`. */
  shell?: 'auto' | ShellKind
  /**
   * The command that runs Node test files, given the files after it; `auto` picks vitest, jest,
   * or mocha from the root package.json, else `node --test`.
   */
  nodeCommand?: string
  /** The command that runs Python test files, given the files after it. */
  pythonCommand?: string
  /** Most code files read to build the import graph. */
  maxFiles?: number
  /** Code files larger than this, in bytes, are not read. */
  maxFileBytes?: number
  /** Most test files run in one call; more are listed and not run. */
  maxTests?: number
  /** Time limit for a test run that sets none, in milliseconds. */
  timeoutMs?: number
  /** The longest time limit a call may ask for, in milliseconds. */
  maxTimeoutMs?: number
  /** Most lines of a run's output in the result. */
  outputLines?: number
}

/**
 * The default Python test command for a platform: `python` on Windows, `python3` elsewhere.
 * @param platform - `process.platform`.
 * @returns the command.
 */
export function defaultPytest(platform: NodeJS.Platform): string {
  return `${platform === 'win32' ? 'python' : 'python3'} -m pytest`
}

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  nodeCommand: z.string().default('auto'),
  pythonCommand: z.string().default(defaultPytest(process.platform)),
  maxFiles: z.natural().min(1).default(20_000),
  maxFileBytes: z.natural().min(1).default(1024 * 1024),
  maxTests: z.natural().min(1).default(100),
  timeoutMs: z.natural().min(1).default(120_000),
  maxTimeoutMs: z.natural().min(1).default(1_800_000),
  outputLines: z.natural().min(1).default(40),
})

type Settings = Required<Config>

/** The arguments the model passes. */
export interface TestImpactArgs {
  readonly base?: string
  readonly files?: readonly string[]
  readonly run?: boolean
  readonly command?: string
  readonly timeoutMs?: number
}

/** The result value. */
export interface TestImpactValue {
  status: 'passed' | 'failed' | 'listed' | 'no-changes' | 'no-tests' | 'too-many'
  changed: number
  tests: number
  text: string
}

/** The system prompt section that tells the model when to call `test_impact`. */
export const SECTION = `## test_impact\n${[
  'After you change code, call test_impact to run only the tests that depend on the changed files:',
  'it reads the uncommitted changes (or the changes since `base`, such as main), follows imports from the test files to them,',
  'and runs those test files with the project\'s runner. Use it for quick checks while you work;',
  'it follows static imports only, so run the whole suite before you finish when it says a shared file changed.',
].join(' ')}`

/** Files whose change can affect any test, by base name. */
const SHARED = new RegExp(String.raw`^(?:package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|tsconfig(?:\.[\w-]+)?\.json`
  + String.raw`|(?:vitest|vite|jest)\.(?:config|workspace)\.[cm]?[jt]s|pyproject\.toml|setup\.cfg|setup\.py|pytest\.ini|tox\.ini`
  + String.raw`|requirements[\w.-]*\.txt|\.env[\w.-]*)$`)

function count(value: number, noun: string): string {
  return `${String(value)} ${noun}${value === 1 ? '' : 's'}`
}

/**
 * Check the arguments before anything runs.
 * @param args - the call arguments.
 * @param maxTimeoutMs - the longest time limit allowed.
 */
export function validateTestImpactArgs(args: TestImpactArgs, maxTimeoutMs: number): void {
  if (args.base !== undefined && (typeof args.base !== 'string' || !/^[\w][\w./~^-]*$/.test(args.base))) {
    throw new Error('test_impact: base must be a branch, tag, or commit, such as main or origin/main')
  }
  if (args.files !== undefined && (!Array.isArray(args.files) || args.files.some(file => typeof file !== 'string' || file.length === 0))) {
    throw new Error('test_impact: files must be a list of paths relative to the workspace')
  }
  if (args.files !== undefined && args.base !== undefined) throw new Error('test_impact: pass base or files, not both')
  if (args.run !== undefined && typeof args.run !== 'boolean') throw new Error('test_impact: run must be true or false')
  if (args.command !== undefined && (typeof args.command !== 'string' || args.command.trim().length === 0)) throw new Error('test_impact: command must be the test runner, such as npx vitest run')
  if (args.timeoutMs !== undefined && (!Number.isInteger(args.timeoutMs) || args.timeoutMs < 1 || args.timeoutMs > maxTimeoutMs)) {
    throw new Error(`test_impact: timeoutMs must be a whole number from 1 to ${String(maxTimeoutMs)}`)
  }
}

/**
 * The shell command that lists the changed files, the untracked files, and every file of the
 * workspace, in three parts split by a marker line. The same text runs in bash and pwsh.
 * @param base - the ref to compare with, or undefined for the uncommitted changes.
 * @param marker - the line between the parts.
 * @returns the command.
 */
export function gitCommand(base: string | undefined, marker: string): string {
  const git = 'git -c core.quotepath=false'
  return [
    `${git} diff --name-only --no-renames --relative ${base === undefined ? 'HEAD' : `--merge-base ${base}`}`,
    `echo '${marker}'`,
    `${git} ls-files --others --exclude-standard`,
    `echo '${marker}'`,
    `${git} ls-files --cached --others --exclude-standard`,
  ].join(' ; ')
}

function gitPath(line: string): string {
  if (!line.startsWith('"')) return line
  try {
    return JSON.parse(line) as string
  } catch {
    // A quoted path JSON cannot read keeps its quotes.
    return line
  }
}

/** The three lists `gitCommand` prints. */
export interface GitLists {
  readonly changed: string[]
  readonly untracked: string[]
  readonly all: string[]
}

/**
 * Read what `gitCommand` printed.
 * @param stdout - the command's output.
 * @param marker - the line between the parts.
 * @returns the lists, or undefined when the output does not have three parts.
 */
export function parseGitLists(stdout: string, marker: string): GitLists | undefined {
  const parts = stdout.replaceAll('\r\n', '\n').split(`${marker}\n`)
  if (parts.length !== 3) return undefined
  const lines = (part: string): string[] => part.split('\n').map(line => line.trim()).filter(line => line.length > 0).map(gitPath)
  return { changed: lines(parts[0] as string), untracked: lines(parts[1] as string), all: lines(parts[2] as string) }
}

/**
 * Quote a word for the shell.
 * @param shell - the shell kind.
 * @param value - the word.
 * @returns the word in single quotes, escaped the way that shell needs.
 */
export function quote(shell: ShellKind, value: string): string {
  return shell === 'bash' ? `'${value.replaceAll('\'', '\'\\\'\'')}'` : `'${value.replaceAll('\'', '\'\'')}'`
}

/**
 * The command that runs Node test files, from the root package.json.
 * @param manifest - the root manifest, when there is one.
 * @returns `npx vitest run`, `npx jest`, `npx mocha`, or `node --test`.
 */
export function nodeRunner(manifest: Readonly<Record<string, unknown>> | undefined): string {
  const deps = { ...manifest?.dependencies as object, ...manifest?.devDependencies as object }
  if ('vitest' in deps) return 'npx vitest run'
  if ('jest' in deps) return 'npx jest'
  if ('mocha' in deps) return 'npx mocha'
  return 'node --test'
}

function stripAnsi(text: string): string {
  return text.replace(/\u001B\[[0-9;?]*[A-Za-z]/g, '')
}

/** One test run's outcome. */
interface RunOutcome {
  readonly passed: boolean
  readonly lines: string[]
}

function readTestRun(result: ToolExecutionResult, command: string, outputLines: number): RunOutcome {
  if (result.isError) return { passed: false, lines: [`Did not run \`${command}\`: ${result.error.message}`] }
  const value = result.value as unknown as NestedShellValue
  if (value.kind === 'background') {
    return { passed: false, lines: [`\`${command}\` moved to the background as job ${value.jobId}; read it with job_output when it ends.`] }
  }
  const state = value.timedOut ? 'timed out; pass a longer timeoutMs' : `exited with code ${String(value.exitCode)}`
  const printed = stripAnsi([value.stdout.text, value.stderr.text].join('\n')).split('\n').map(line => line.trimEnd())
  while (printed.length > 0 && printed.at(-1) === '') printed.pop()
  const tail = printed.slice(-outputLines)
  const lines = [`Ran \`${command}\`: it ${state}.`]
  if (tail.length > 0) {
    lines.push(`Last ${count(tail.length, 'line')} of its output:`, '~~~text', ...tail, '~~~')
  }
  if (value.stdout.spillPath !== undefined) lines.push(`Full output: ${value.stdout.spillPath}`)
  return { passed: !value.timedOut && value.exitCode === 0, lines }
}

function reasonText(reason: Reason): string {
  if (reason.kind === 'changed') return 'changed'
  if (reason.kind === 'conftest') return `under the changed ${reason.file}`
  if (reason.kind === 'names') return `names ${reason.file}`
  const shown = reason.chain.length > 4 ? [...reason.chain.slice(0, 2), '…', ...reason.chain.slice(-1)] : reason.chain
  return reason.chain.length === 1 ? `imports ${shown[0] as string}` : `via ${shown.join(' → ')}`
}

async function listFiles(ctx: Context, exec: ToolExecution, shell: ShellKind, base: string | undefined): Promise<GitLists> {
  const marker = `@@TA-IMPACT-${randomBytes(6).toString('hex')}@@`
  const result = await runNestedShell(ctx, exec, shell, 'test-impact:git', {
    command: gitCommand(base, marker),
    description: base === undefined ? 'list the uncommitted changes and the workspace files' : `list the changes since ${base} and the workspace files`,
    timeoutMs: 60_000,
  })
  if (result.isError) throw new Error(`test_impact: could not list the changed files: ${result.error.message}`)
  const value = result.value as unknown as NestedShellValue
  const lists = value.kind === 'foreground' ? parseGitLists(value.stdout.text, marker) : undefined
  if (value.kind === 'background' || lists === undefined) {
    const said = value.kind === 'background' ? `it moved to the background as job ${value.jobId}` : value.stderr.text.trim().split('\n').slice(-5).join('\n')
    throw new Error(`test_impact: could not list the changed files with git (${said}). Is the workspace a git repository?`)
  }
  if (/not a git repository/i.test(value.stderr.text)) {
    throw new Error('test_impact: the workspace is not a git repository, so the changed files and the workspace files cannot be listed.')
  }
  if (value.stderr.text.includes('fatal:')) {
    throw new Error(`test_impact: git could not compare with ${base ?? 'HEAD'}: ${value.stderr.text.trim().split('\n').slice(-3).join(' ')}`)
  }
  return lists
}

async function runTestImpact(ctx: Context, exec: ToolExecution, args: TestImpactArgs, settings: Settings): Promise<TestImpactValue> {
  validateTestImpactArgs(args, settings.maxTimeoutMs)
  const shell = pickShell(ctx, exec, settings.shell)
  const lists = await listFiles(ctx, exec, shell, args.base)
  const changed = [...new Set(args.files ?? [...lists.changed, ...lists.untracked])].map(file => file.replaceAll('\\', '/').replace(/^\.\//, '')).sort()
  const against = args.files !== undefined ? 'as given' : args.base === undefined ? 'uncommitted, against HEAD' : `since ${args.base}, with uncommitted ones`
  if (changed.length === 0) {
    return { status: 'no-changes', changed: 0, tests: 0, text: `test_impact: no changed files (${against}); nothing to run.` }
  }

  const where = await sessionWorkspacePath(ctx.get('workspaceBranchViews'), exec.agent?.session)
  const root = ctx.fs.processPath(await ctx.fs.resolve(where, { signal: exec.signal }))
  const read = async (path: string): Promise<string | undefined> =>
    await readSmallText(ctx.fs, path, { cwd: root, maxBytes: settings.maxFileBytes, signal: exec.signal })
  // Deleted files stay resolvable, so the tests that still import them are run and show the break.
  const files = new Set([...lists.all, ...changed])
  const packages = new Map<string, WorkspacePackage>()
  let rootManifest: Record<string, unknown> | undefined
  for (const path of lists.all.filter(file => /(?:^|\/)package\.json$/.test(file) && !file.includes('node_modules/'))) {
    let manifest: Record<string, unknown>
    try {
      manifest = JSON.parse(await read(path) ?? '') as Record<string, unknown>
    } catch {
      // A package.json that cannot be read names no package.
      continue
    }
    const dir = path === 'package.json' ? '' : path.slice(0, -'/package.json'.length)
    if (dir === '') rootManifest = manifest
    if (typeof manifest.name === 'string') packages.set(manifest.name, { name: manifest.name, dir, manifest })
  }
  const texts = new Map<string, string>()
  const code = lists.all.filter(file => languageOf(file) !== undefined)
  for (const path of code.slice(0, settings.maxFiles)) {
    const text = await read(path)
    if (text !== undefined) texts.set(path, text)
  }
  const affected = affectedTests(changed, importGraph(texts, { files, packages }), texts)
  const testCount = [...texts.keys()].filter(isTestFile).length
  const lines = [`test_impact: ${count(changed.length, 'changed file')} (${against}); ${String(affected.size)} of ${count(testCount, 'test file')} depend on them.`]
  if (code.length > settings.maxFiles) lines.push(`Read only the first ${count(settings.maxFiles, 'code file')} of ${String(code.length)}; tests beyond them are missing.`)
  const reached = new Set([...affected.values()].flatMap(reason => reason.kind === 'imports' ? reason.chain.slice(-1) : reason.kind === 'changed' ? [] : [reason.file]))
  for (const [test, reason] of affected) if (reason.kind === 'changed') reached.add(test)
  const unreached = changed.filter(file => !reached.has(file) && !SHARED.test(file.slice(file.lastIndexOf('/') + 1)))
  const shared = changed.filter(file => SHARED.test(file.slice(file.lastIndexOf('/') + 1)))
  const shownTests = [...affected].slice(0, settings.maxTests)
  if (affected.size > 0) {
    lines.push('', 'Test files that depend on the changes:', ...shownTests.map(([test, reason]) => `- ${test}: ${reasonText(reason)}`))
    if (affected.size > shownTests.length) lines.push(`- … and ${count(affected.size - shownTests.length, 'more test file')}`)
  }
  if (unreached.length > 0) lines.push('', `No test file imports: ${unreached.slice(0, 20).join(', ')}${unreached.length > 20 ? `, and ${String(unreached.length - 20)} more` : ''}.`)
  if (shared.length > 0) lines.push('', `${shared.join(', ')} changed; any test can depend on ${shared.length === 1 ? 'it' : 'them'}, so run the whole suite before you finish.`)

  const total = { changed: changed.length, tests: affected.size }
  if (affected.size === 0) return { ...total, status: 'no-tests', text: lines.join('\n') }
  if (affected.size > settings.maxTests) {
    lines.push('', `That is more than ${String(settings.maxTests)} test files, so none were run; run the whole suite, or pass files to narrow it.`)
    return { ...total, status: 'too-many', text: lines.join('\n') }
  }
  if (args.run === false) return { ...total, status: 'listed', text: lines.join('\n') }

  const groups = new Map<Language, string[]>()
  for (const test of affected.keys()) {
    const language = languageOf(test) as Language
    groups.set(language, [...groups.get(language) ?? [], test])
  }
  let passed = true
  for (const [language, tests] of [...groups].sort(([left], [right]) => left.localeCompare(right))) {
    const runner = args.command ?? (language === 'python' ? settings.pythonCommand : settings.nodeCommand === 'auto' ? nodeRunner(rootManifest) : settings.nodeCommand)
    const command = `${runner} ${tests.map(test => quote(shell, test)).join(' ')}`
    const result = await runNestedShell(ctx, exec, shell, `test-impact:${language}`, {
      command,
      description: `run the ${count(tests.length, language === 'python' ? 'Python test file' : 'Node test file')} the changes reach`,
      timeoutMs: args.timeoutMs ?? settings.timeoutMs,
    })
    const outcome = readTestRun(result, command, settings.outputLines)
    passed &&= outcome.passed
    lines.push('', ...outcome.lines)
  }
  return { ...total, status: passed ? 'passed' : 'failed', text: lines.join('\n') }
}

/**
 * Register the `test_impact` tool and its guidance.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Settings

  ctx.systemPrompt.section({
    name: 'tool:test_impact',
    order: ctx.systemPrompt.getSectionOrder('TOOL_TEST_IMPACT'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'test_impact',
    description: 'Find the files changed in the working tree (or since base), the test files that import them directly or through other modules, and run only those tests.',
    parameters: {
      base: { type: 'string', description: 'Compare with this branch or commit (its merge base with HEAD), such as main; default the uncommitted changes against HEAD.' },
      files: { type: 'array', items: { type: 'string' }, description: 'The changed files, relative to the workspace, instead of asking git.' },
      run: { type: 'boolean', description: 'false lists the test files without running them.' },
      command: { type: 'string', description: 'The test runner to use, given the test files after it, such as `npx vitest run` or `python -m pytest -x`; default from the project.' },
      timeoutMs: { type: 'number', description: 'Time limit for each test run in milliseconds.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          status: { type: 'string', required: true, enum: ['passed', 'failed', 'listed', 'no-changes', 'no-tests', 'too-many'] },
          changed: { type: 'integer', required: true },
          tests: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { base, files, run } = args as TestImpactArgs
      const scope = files === undefined ? base === undefined ? 'uncommitted changes' : `changes since ${base}` : count(files.length, 'file')
      return { card: 'generic', title: `test_impact: ${scope}${run === false ? ' (list only)' : ''}`, kind: 'execute' }
    },
    async execute(args: TestImpactArgs, exec) {
      return await runTestImpact(ctx, exec, args, settings)
    },
  }))
}
