import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import * as CiDoctor from '../src/index.ts'
import { classify, countVerdicts, extractErrors, formatDiagnosis, runIdOf, signature, splitJobs, validateCiDoctorArgs } from '../src/index.ts'
import type { CiDoctorValue, CiError, RunInfo } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

type Reply = string | Record<string, unknown> | ((args: Record<string, unknown>) => unknown)

/** A shell answer that printed `text` and exited 0. */
function printed(text: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text }, stderr: { text: '' }, ...fields }
}

interface Shell {
  ctx: Context
  commands: Array<Record<string, unknown>>
}

/** A shell tool that answers each command from `replies`, by the longest key the command starts with. */
async function setup(replies: Record<string, Reply>, options: { config?: CiDoctor.Config; fs?: string } = {}): Promise<Shell> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  if (options.fs !== undefined) await ctx.plugin(LocalFileSystem, { cwd: options.fs })
  const commands: Shell['commands'] = []
  ctx.tools.register(defineTool({
    name: 'bash',
    description: 'fake shell',
    parameters: {
      command: { type: 'string', required: true },
      description: { type: 'string', required: true },
      timeoutMs: { type: 'number' },
      workdir: { type: 'string' },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'shell' }] },
    async execute(args: Record<string, unknown>) {
      commands.push(args)
      const command = args.command as string
      const key = Object.keys(replies).filter(prefix => command.startsWith(prefix)).sort((a, b) => b.length - a.length)[0]
      if (key === undefined) throw new Error(`unexpected command: ${command}`)
      const reply = replies[key] as Reply
      if (typeof reply === 'string') return await Promise.resolve(printed(reply)) as never
      if (typeof reply === 'function') return await Promise.resolve(reply(args)) as never
      return await Promise.resolve(reply) as never
    },
  }))
  await ctx.plugin(CiDoctor, options.config ?? {})
  return { ctx, commands }
}

let calls = 0
async function call(shell: Shell, args: Record<string, unknown> = {}, signal = new AbortController().signal): Promise<ToolExecutionResult> {
  calls++
  return await shell.ctx.tools.execute({
    callId: ToolCallId(`ci-${String(calls)}`),
    name: 'ci_doctor',
    arguments: args,
    signal,
  })
}

function value(result: ToolExecutionResult): CiDoctorValue {
  if (result.isError) throw new Error(result.error.message)
  return result.value as unknown as CiDoctorValue
}

function errorOf(result: ToolExecutionResult): string {
  if (!result.isError) throw new Error('expected an error')
  return result.error.message
}

function runInfo(fields: Partial<RunInfo>): RunInfo {
  return {
    databaseId: 1,
    workflowName: 'CI',
    workflowDatabaseId: 100,
    headBranch: 'feat',
    headSha: 'a'.repeat(40),
    status: 'completed',
    conclusion: 'success',
    url: 'https://github.com/o/r/actions/runs/1',
    ...fields,
  }
}

/** A `--log-failed` text: one `job<TAB>step<TAB>time text` line per log line. */
function log(job: string, lines: readonly string[], step = 'Run tests'): string {
  return lines.map(line => `${job}\t${step}\t2026-12-17T07:00:00.1234567Z ${line}`).join('\n')
}

const FEAT_LOG = [
  log('node 24 / tests', [
    '##[group]Run pnpm test',
    '\u001B[31m FAIL \u001B[39m |unit| packages/a/tests/a.spec.ts > parser > reads a number',
    'AssertionError: expected 2 to be 3',
    '- Expected',
    '+ Received',
    ' ❯ packages/a/tests/a.spec.ts:12:7',
    '##[endgroup]',
    ' FAIL  packages/b/tests/b.spec.ts > fetches the index',
    'Error: connect ETIMEDOUT 10.0.0.1:443',
    ' ❯ packages/b/src/http.ts:40:3',
    'src/c.ts(3,5): error TS2322: Type \'string\' is not assignable to type \'number\'.',
    '##[error]AssertionError: expected 2 to be 3',
    '##[error]Process completed with exit code 1.',
  ]),
  log('node 24 / build', ['Building…', 'done in 4s', '', 'exit 2'], 'Build'),
].join('\r\n')

const MAIN_LOG = log('node 24 / tests', [
  'src/c.ts(3,5): error TS2322: Type \'string\' is not assignable to type \'number\'.',
])

describe('ci_doctor', () => {
  it('adds its prompt section and sorts the newest commit\'s errors against the default branch', async () => {
    const runs = [
      runInfo({ databaseId: 10, conclusion: 'failure' }),
      runInfo({ databaseId: 11, workflowName: 'Lint', workflowDatabaseId: 200, conclusion: 'success' }),
      runInfo({ databaseId: 12, workflowName: 'Docs', workflowDatabaseId: 300, status: 'in_progress', conclusion: '' }),
      runInfo({ databaseId: 9, headSha: 'b'.repeat(40), conclusion: 'failure' }),
    ]
    const shell = await setup({
      'git rev-parse': 'feat\n',
      'gh run list --branch feat': JSON.stringify(runs),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
      'gh run view 10 --log-failed': FEAT_LOG,
      'gh run list --workflow 100': JSON.stringify([
        runs[0],
        runInfo({ databaseId: 7, headBranch: 'other', conclusion: 'failure' }),
        runInfo({ databaseId: 8, headBranch: 'main', conclusion: 'failure' }),
      ]),
      'gh run view 8 --log-failed': MAIN_LOG,
    })
    const section = (await shell.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:ci_doctor')?.text
    expect(section).toContain('call ci_doctor before reading any CI log')
    const result = value(await call(shell, { workdir: 'app' }))
    expect(result.status).toBe('failed')
    expect(result.counts).toEqual({ 'new': 1, 'on-main': 1, 'elsewhere': 0, 'flaky': 1 })
    expect(result.text).toBe([
      'CI on feat at aaaaaaa: 1 of 3 workflows failed (CI); still running: Docs.',
      '',
      '## CI (run 10, failure): 2 failed jobs',
      'Its latest run on main failed too (run 8); errors seen there are marked.',
      '',
      '### node 24 / tests',
      '- new: packages/a/tests/a.spec.ts:12 parser > reads a number',
      '    AssertionError: expected 2 to be 3',
      '    - Expected',
      '    + Received',
      '- likely flaky: packages/b/src/http.ts:40 fetches the index',
      '    Error: connect ETIMEDOUT 10.0.0.1:443',
      '- already failing on the default branch: src/c.ts:3 TS2322: Type \'string\' is not assignable to type \'number\'.',
      '',
      '### node 24 / build',
      'No error line was recognized; the job\'s last lines:',
      '~~~text',
      'Building…',
      'done in 4s',
      'exit 2',
      '~~~',
      '',
      'Errors: 1 new, 1 already failing on the default branch, 0 also failing on other branches, 1 likely flaky.',
      'Whole log of a run: gh run view <run> --log-failed.',
    ].join('\n'))
    expect(shell.commands.map(command => command.command)).toEqual([
      'git rev-parse --abbrev-ref HEAD',
      'gh run list --branch feat --limit 30 --json databaseId,workflowName,workflowDatabaseId,headBranch,headSha,status,conclusion,url',
      'gh repo view --json defaultBranchRef',
      'gh run view 10 --log-failed',
      'gh run list --workflow 100 --limit 30 --json databaseId,workflowName,workflowDatabaseId,headBranch,headSha,status,conclusion,url',
      'gh run view 8 --log-failed',
    ])
    expect(shell.commands.every(command => command.workdir === 'app' && command.timeoutMs === 90_000)).toBe(true)
  })

  it('reads a pull request\'s branch and says how the default branch ended', async () => {
    const shell = await setup({
      'gh pr view 29': JSON.stringify({ headRefName: 'ultra' }),
      'gh run list --branch ultra': JSON.stringify([runInfo({ databaseId: 20, headBranch: 'ultra', conclusion: 'timed_out' })]),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'master' } }),
      'gh run view 20 --log-failed': log('job', ['FAILED tests/test_a.py::test_b - AssertionError: 1 != 2']),
      'gh run list --workflow 100': JSON.stringify([runInfo({ databaseId: 19, headBranch: 'master', conclusion: 'success' })]),
    })
    const result = value(await call(shell, { pr: 29 }))
    expect(result.text).toContain('CI on ultra at aaaaaaa: 1 of 1 workflows failed (CI).')
    expect(result.text).toContain('## CI (run 20, timed_out): 1 failed job\nIts latest run on master ended success (run 19).')
    expect(result.text).toContain('- new: tests/test_a.py test_b: AssertionError: 1 != 2')
    expect(shell.commands[0]?.workdir).toBeUndefined()
  })

  it('compares with other branches when the workflow has not run on the default branch', async () => {
    const shell = await setup({
      'gh run list --branch feat': JSON.stringify([runInfo({ databaseId: 30, conclusion: 'failure' })]),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
      'gh run view 30 --log-failed': log('lint', [
        'src/a.ts:3:5: error no-unused-vars: x is unused',
        'src/b.ts:9:1: error semi: missing',
        'src/c.ts:1:1: error eqeqeq: use ===',
      ]),
      'gh run list --workflow 100': JSON.stringify([
        runInfo({ databaseId: 29, headBranch: 'feat', conclusion: 'failure' }),
        runInfo({ databaseId: 28, headBranch: 'x', conclusion: 'startup_failure' }),
        runInfo({ databaseId: 27, headBranch: 'y', conclusion: 'failure' }),
        runInfo({ databaseId: 26, headBranch: 'z', conclusion: 'cancelled' }),
      ]),
      'gh run view 27 --log-failed': log('lint', ['src/a.ts:3:5: error no-unused-vars: x is unused']),
    }, { config: { maxErrorsPerJob: 2 } })
    const result = value(await call(shell, { branch: 'feat' }))
    expect(result.counts).toEqual({ 'new': 1, 'on-main': 0, 'elsewhere': 1, 'flaky': 0 })
    expect(result.text).toContain('It has not run on main; compared with its latest failed runs on y.')
    expect(result.text).toContain('- also failing on other branches: src/a.ts:3 no-unused-vars: x is unused')
    expect(result.text).toContain('- … 1 more errors in this job.')
  })

  it('says when nothing could be compared, and reads a run by its URL', async () => {
    const shell = await setup({
      'gh run view 41 --json': JSON.stringify(runInfo({ databaseId: 41, headBranch: 'x', conclusion: 'failure' })),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
      'gh run view 41 --log-failed': log('rust', [
        'thread \'parses\' panicked at src/lib.rs:7:9:',
        'assertion `left == right` failed',
      ]),
      'gh run list --workflow 100': JSON.stringify([]),
    })
    const result = value(await call(shell, { run: 'https://github.com/o/r/actions/runs/41/job/9' }))
    expect(result.text).toContain('CI run 41 (CI) on x at aaaaaaa: failure.')
    expect(result.text).toContain('It has not run on main or failed on another branch recently, so nothing could be compared.')
    expect(result.text).toContain('- new: src/lib.rs:7 parses\n    assertion `left == right` failed')
  })

  it('explains a workflow that never started and a log that is empty', async () => {
    const shell = await setup({
      'gh run view 50 --json': JSON.stringify(runInfo({ databaseId: 50, conclusion: '', status: 'queued' })),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
      'gh run view 50 --log-failed': '',
      'gh run list --workflow 100': JSON.stringify([]),
    })
    const empty = value(await call(shell, { run: '50' }))
    expect(empty.text).toContain('CI run 50 (CI) on feat at aaaaaaa: queued.')
    expect(empty.text).toContain('## CI (run 50, ): 0 failed jobs')
    expect(empty.text).toContain('Its failed-job log is empty; GitHub may still be writing it, or the run was cancelled.')
    expect(empty.text).not.toContain('Errors:')
    const startup = await setup({
      'gh run list --branch feat': JSON.stringify([runInfo({ databaseId: 60, conclusion: 'startup_failure', url: 'https://github.com/o/r/actions/runs/60' })]),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
    })
    const result = value(await call(startup, { branch: 'feat' }))
    expect(result.text).toContain('Not compared: the workflow never started.\nThe workflow could not start, so it has no jobs or logs')
    expect(result.text).toContain('https://github.com/o/r/actions/runs/60')
  })

  it('reports no runs, runs still going, and runs that passed', async () => {
    const none = await setup({ 'gh run list --branch feat': '[]' })
    expect(value(await call(none, { branch: 'feat' }))).toEqual({
      status: 'none',
      counts: { 'new': 0, 'on-main': 0, 'elsewhere': 0, 'flaky': 0 },
      text: 'No GitHub Actions runs on feat.',
    })
    const running = await setup({ 'gh run list --branch feat': JSON.stringify([runInfo({ status: 'in_progress', conclusion: '' })]) })
    expect(value(await call(running, { branch: 'feat' })).text).toBe('CI on feat at aaaaaaa: nothing failed yet; still running: CI.')
    const passed = await setup({ 'gh run list --branch feat': JSON.stringify([runInfo({}), runInfo({ workflowDatabaseId: 2 }), runInfo({ databaseId: 0, conclusion: 'failure' })]) })
    const done = value(await call(passed, { branch: 'feat' }))
    expect(done.status).toBe('passed')
    expect(done.text).toBe('CI on feat at aaaaaaa: all 2 workflows passed.')
  })

  it('reads only the first failed runs and the whole log from the shell\'s spill file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ci-'))
    roots.push(root)
    const spill = join(root, 'out.txt')
    await writeFile(spill, log('go', ['--- FAIL: TestParse (0.01s)', '    parse_test.go:9: got 1']))
    const shell = await setup({
      'gh run list --branch feat': JSON.stringify([
        runInfo({ databaseId: 70, conclusion: 'failure' }),
        runInfo({ databaseId: 71, workflowName: 'E2E', workflowDatabaseId: 2, conclusion: 'failure' }),
      ]),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
      'gh run view 70 --log-failed': printed('cut', { stdout: { text: 'cut', spillPath: spill } }),
      'gh run list --workflow 100': '[]',
    }, { config: { maxRuns: 1 }, fs: root })
    const result = value(await call(shell, { branch: 'feat' }))
    expect(result.text).toContain('2 of 2 workflows failed (CI, E2E). The first 1 are read; pass run for another.')
    expect(result.text).toContain('- new: parse_test.go:9 TestParse')
    const missing = await setup({
      'gh run list --branch feat': JSON.stringify([runInfo({ databaseId: 70, conclusion: 'failure' })]),
      'gh repo view': JSON.stringify({ defaultBranchRef: { name: 'main' } }),
      'gh run view 70 --log-failed': printed(log('go', ['--- FAIL: TestKept']), { stdout: { text: log('go', ['--- FAIL: TestKept']), spillPath: join(root, 'gone.txt') } }),
      'gh run list --workflow 100': '[]',
    }, { fs: root })
    expect(value(await call(missing, { branch: 'feat' })).text).toContain('- new: TestKept')
    const noFs = await setup({
      'gh run list --branch feat': printed('[]', { stdout: { text: '[]', spillPath: spill } }),
    })
    expect(value(await call(noFs, { branch: 'feat' })).status).toBe('none')
  })

  it('says why it could not read the runs', async () => {
    const failing = async (reply: Reply): Promise<string> => errorOf(await call(await setup({ 'gh run list': reply }), { branch: 'feat' }))
    expect(await failing({ kind: 'foreground', exitCode: 4, timedOut: false, stdout: { text: '' }, stderr: { text: 'gh: To get started, run: gh auth login' } }))
      .toBe('ci_doctor could not read the runs: `gh run list --branch feat --limit 30 --json databaseId,workflowName,workflowDatabaseId,headBranch,headSha,status,conclusion,url`'
        + ' exited 4:\ngh: To get started, run: gh auth login\nIt needs the GitHub CLI (gh), signed in (gh auth login), in a clone of a GitHub repository.')
    expect(await failing({ kind: 'foreground', exitCode: 1, timedOut: false, stdout: { text: ' ' }, stderr: { text: '' } })).toContain('` exited 1.\nIt needs')
    expect(await failing({ kind: 'foreground', exitCode: null, timedOut: true, stdout: { text: '' }, stderr: { text: '' } })).toContain('` timed out.')
    expect(await failing({ kind: 'background', jobId: 'job-4' })).toContain('` moved to the background as job job-4; raise timeoutMs.')
    expect(await failing('not json')).toContain('` did not print JSON: not json')
    expect(await failing(() => {
      throw new Error('no shell')
    })).toContain('` did not run: no shell')
    const detached = await setup({ 'git rev-parse': 'HEAD\n' })
    expect(errorOf(await call(detached))).toContain('the checkout is not on a branch (HEAD); pass branch, pr, or run.')
    expect(errorOf(await call(detached, { branch: 'a b' }))).toBe('branch must be a branch name such as main or feature/x.')
  })

  it('passes on an error that is not about the commands, and stops when aborted', async () => {
    const odd = await setup({ 'gh run list --branch feat': 'null' })
    expect(errorOf(await call(odd, { branch: 'feat' }))).not.toContain('ci_doctor could not read the runs')
    const controller = new AbortController()
    const shell = await setup({
      'gh run list': () => {
        controller.abort()
        return printed('[]')
      },
    })
    expect((await call(shell, { branch: 'feat' }, controller.signal)).isError).toBe(true)
  })

  it('checks its arguments and reads run ids', () => {
    const check = (args: Record<string, unknown>): void => {
      validateCiDoctorArgs(args)
    }
    expect(() => { check({ run: '1', branch: 'main' }) }).toThrow('Pass at most one of run, branch, and pr.')
    expect(() => { check({ run: 'abc' }) }).toThrow('run must be a run id')
    expect(() => { check({ run: 5 }) }).toThrow('run must be a run id')
    expect(() => { check({ branch: 7 }) }).toThrow('branch must be a branch name')
    expect(() => { check({ branch: '-x' }) }).toThrow('branch must be a branch name')
    expect(() => { check({ pr: 0 }) }).toThrow('pr must be a pull request number.')
    expect(() => { check({ pr: 1.5 }) }).toThrow('pr must be a pull request number.')
    expect(() => { check({ run: ' 123 ' }) }).not.toThrow()
    expect(() => { check({ branch: 'feature/x.y' }) }).not.toThrow()
    expect(() => { check({ pr: 3 }) }).not.toThrow()
    expect(runIdOf(' 123 ')).toBe('123')
    expect(runIdOf('https://github.com/o/r/actions/runs/456')).toBe('456')
  })

  it('presents the call as its target', () => {
    type Registered = { presentCall: (args: unknown) => unknown; output: { render: (args: unknown, value: unknown) => unknown } }
    const registered: Registered[] = []
    const tools = { register: (tool: never) => registered.push(tool), get: () => undefined }
    CiDoctor.apply({ systemPrompt: { section: () => undefined, getSectionOrder: () => 0 }, tools } as never)
    const tool = registered[0]
    expect(tool?.presentCall({})).toEqual({ card: 'generic', title: 'ci_doctor', kind: 'execute' })
    expect((tool?.presentCall({ branch: 'main' }) as { title: string }).title).toBe('ci_doctor: main')
    expect((tool?.presentCall({ pr: 4 }) as { title: string }).title).toBe('ci_doctor: PR #4')
    expect((tool?.presentCall({ run: 'https://github.com/o/r/actions/runs/9' }) as { title: string }).title).toBe('ci_doctor: run 9')
    expect(tool?.output.render({}, { text: 'x' })).toEqual([{ type: 'text', text: 'x' }])
  })
})

describe('ci_doctor log reading', () => {
  it('splits a log into jobs and skips lines that are not log lines', () => {
    expect(splitJobs('no tabs here\njob\tonly one\na\tstep\t\uFEFF2026-12-17T07:00:00Z hi\nb\tstep\tplain\na\ts\t##[group]x')).toEqual([
      { job: 'a', lines: ['hi'] },
      { job: 'b', lines: ['plain'] },
    ])
  })

  it('reads the error lines of common tools', () => {
    const errors = extractErrors([
      '  ● parser › reads numbers',
      '    expect(received).toBe(expected)',
      '    Expected: 3',
      '      at Object.<anonymous> (node_modules/x/index.js:1:1)',
      '      at Object.<anonymous> (src/parser.test.js:10:5)',
      'src/d.ts:4:2 - error TS7006: Parameter \'x\' implicitly has an \'any\' type.',
      'lib/e.py:3:1: error: Name "y" is not defined',
      '== FAILED lint (3.1s) ==',
      '  - FAILED typecheck (2.0s, exit 1)',
      '##[error]The job was cancelled.',
      '== FAILED lint (3.4s) ==',
    ], 2)
    expect(errors).toEqual([
      { kind: 'test', title: 'parser › reads numbers', file: 'src/parser.test.js', line: 10, detail: ['Expected: 3'] },
      { kind: 'type', title: 'TS7006: Parameter \'x\' implicitly has an \'any\' type.', file: 'src/d.ts', line: 4, detail: [] },
      { kind: 'lint', title: 'Name "y" is not defined', file: 'lib/e.py', line: 3, detail: [] },
      { kind: 'step', title: 'lint', detail: [] },
      { kind: 'step', title: 'typecheck', detail: [] },
      { kind: 'error', title: 'The job was cancelled.', detail: [] },
    ])
    expect(extractErrors(['FAILED tests/t.py::test_x'], 2)).toEqual([{ kind: 'test', title: 'test_x', file: 'tests/t.py', detail: [] }])
  })

  it('compares errors by what stays the same between runs', () => {
    expect(signature({ kind: 'test', title: 'times out after 5000ms in /tmp/ta-abc123/x at deadbeef1', file: 'a.ts' }))
      .toBe('test|a.ts|times out after #ms in /tmp/#/x at #')
    expect(signature({ kind: 'error', title: 'boom' })).toBe('error||boom')
    const error: CiError = { kind: 'test', title: 'adds', file: 'a.spec.ts', detail: [] }
    expect(classify(error, new Set([signature(error)]), new Set())).toBe('on-main')
    expect(classify(error, new Set(), new Set([signature(error)]))).toBe('elsewhere')
    expect(classify({ ...error, detail: ['Error: 503 Service Unavailable'] }, new Set(), new Set())).toBe('flaky')
    expect(classify({ ...error, file: 'perf/load.bench.ts' }, new Set(), new Set())).toBe('flaky')
    expect(classify(error, new Set(), new Set())).toBe('new')
  })

  it('formats and counts a diagnosis without runs', () => {
    expect(formatDiagnosis('Nothing.', [])).toBe('Nothing.\nWhole log of a run: gh run view <run> --log-failed.')
    expect(countVerdicts([])).toEqual({ 'new': 0, 'on-main': 0, 'elsewhere': 0, 'flaky': 0 })
  })
})
