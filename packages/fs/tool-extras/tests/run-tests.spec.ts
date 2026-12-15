/**
 * `run_tests`: parsers over recorded framework output, framework detection, command building,
 * rendering, and real runs of the Node test runner in a private temporary directory.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as Extras from '../src/index.ts'
import {
  buildCommand,
  chooseFramework,
  packageRunner,
  formatSummary,
  outputTail,
  parseGoJson,
  parseJestJson,
  parseOutput,
  parsePytest,
  parseTap,
} from '../src/run-tests.ts'

const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const fn of cleanup.splice(0)) await fn() })

async function project(files: Record<string, string>): Promise<{ dir: string; ctx: Context }> {
  const dir = await mkdtemp(join(tmpdir(), 'ta-run-tests-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content)
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: dir })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(Extras)
  return { dir, ctx }
}

async function runTests(ctx: Context, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({ callId: ToolCallId('run-tests'), name: 'run_tests', arguments: args, signal: new AbortController().signal })
  return { isError: result.isError, text: result.content.map(block => ('text' in block ? block.text : '')).join('') }
}

const jestReport = JSON.stringify({
  numTotalTestSuites: 2,
  numTotalTests: 4,
  numPassedTests: 1,
  numFailedTests: 2,
  numPendingTests: 1,
  numTodoTests: 0,
  testResults: [
    {
      name: '/p/a.test.ts',
      status: 'failed',
      assertionResults: [
        { fullName: 'sum adds', status: 'passed', failureMessages: [] },
        { fullName: 'sum negates', status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2', 'at /p/a.test.ts:9'] },
        { title: 'untitled', status: 'failed' },
      ],
    },
    { name: '/p/broken.test.ts', status: 'failed', message: 'SyntaxError: Unexpected token', assertionResults: [] },
    { status: 'failed' },
  ],
})

describe('parseJestJson', () => {
  it('reads counts and failures, including a suite that failed to load', () => {
    const summary = parseJestJson(`noise before\n${jestReport}\nnoise after`)

    expect(summary).toMatchObject({ total: 4, passed: 1, failed: 2, skipped: 1 })
    expect(summary?.failures).toEqual([
      { name: 'sum negates', file: '/p/a.test.ts', message: 'AssertionError: expected 1 to be 2\nat /p/a.test.ts:9' },
      { name: 'untitled', file: '/p/a.test.ts', message: '' },
      { name: '/p/broken.test.ts', file: '/p/broken.test.ts', message: 'SyntaxError: Unexpected token' },
      { name: '(unnamed suite)', message: '' },
    ])
  })

  it('names a failing test of an unnamed suite as itself', () => {
    const report = JSON.stringify({ numTotalTestSuites: 1, testResults: [{ status: 'failed', assertionResults: [{ status: 'failed' }] }] })

    expect(parseJestJson(report)?.failures).toEqual([{ name: '(unnamed test)', message: '' }])
  })

  it('counts missing numbers as zero and refuses text that is not a report', () => {
    expect(parseJestJson('{"numTotalTestSuites":0}')).toMatchObject({ total: 0, passed: 0, failed: 0, skipped: 0, failures: [] })
    expect(parseJestJson('no report here')).toBeUndefined()
    expect(parseJestJson('{"numTotalTestSuites": oops }')).toBeUndefined()
  })
})

describe('parsePytest', () => {
  const output = [
    '..F.s',
    '=================================== FAILURES ===================================',
    '=========================== short test summary info ============================',
    'FAILED tests/test_a.py::test_adds - assert 1 == 2',
    'FAILED tests/test_b.py::TestX::test_y',
    '\u001B[31m==== 2 failed, 3 passed, 1 skipped in 1.52s ====\u001B[0m',
  ].join('\n')

  it('reads the closing line and the failed rows', () => {
    const summary = parsePytest(output)

    expect(summary).toMatchObject({ total: 6, passed: 3, failed: 2, skipped: 1, durationMs: 1520 })
    expect(summary?.failures).toEqual([
      { name: 'tests/test_a.py::test_adds', file: 'tests/test_a.py', message: 'assert 1 == 2' },
      { name: 'tests/test_b.py::TestX::test_y', file: 'tests/test_b.py', message: '' },
    ])
  })

  it('reads an all-passing run and refuses output without a summary', () => {
    expect(parsePytest('===== 4 passed in 0.10s =====')).toMatchObject({ total: 4, passed: 4, failed: 0, failures: [] })
    expect(parsePytest('collected 0 items')).toBeUndefined()
  })

  it('names a failure that has no file part as itself', () => {
    expect(parsePytest('FAILED plain\n1 failed in 0.1s')?.failures).toEqual([{ name: 'plain', message: '' }])
  })
})

describe('parseTap', () => {
  const output = [
    'TAP version 13',
    '# Subtest: adds',
    'ok 1 - adds',
    '  ---',
    '  duration_ms: 0.4',
    '  ...',
    '# Subtest: suite',
    '    not ok 1 - inner',
    '      ---',
    "      error: 'boom'",
    "      location: 'file:///p/a.test.js:4:3'",
    '      ...',
    'not ok 2 - suite',
    '  ---',
    "  failureType: 'subtestsFailed'",
    "  error: '1 subtest failed'",
    '  ...',
    'ok 3 - later # SKIP',
    '1..3',
    '# tests 3',
    '# pass 1',
    '# fail 1',
    '# skipped 1',
    '# duration_ms 12.6',
  ].join('\n')

  it('lists the failing test and not the suite that only repeats it', () => {
    const summary = parseTap(output)

    expect(summary).toMatchObject({ total: 3, passed: 1, failed: 1, skipped: 1, durationMs: 13 })
    expect(summary?.failures).toEqual([{ name: 'inner', file: 'p/a.test.js:4:3', message: 'boom' }])
  })

  it('works from row counts when the footer is missing and refuses output without rows', () => {
    expect(parseTap('ok 1 - a\nnot ok 2 - b')).toMatchObject({ total: 2, passed: 1, failed: 1, skipped: 0 })
    expect(parseTap('ok 1 - a\nok 2 - b')).toMatchObject({ total: 2, passed: 2, failed: 0 })
    expect(parseTap('nothing')).toBeUndefined()
  })

  it('reads a multi-line error block and single Windows separators', () => {
    const summary = parseTap([
      'not ok 1 - discount',
      '  ---',
      "  location: 'C:\\\\p\\\\a.test.js:5:1'",
      '  error: |-',
      '    Expected values to be strictly equal:',
      '    ',
      '    190 !== 180',
      '    ',
      "  code: 'ERR_ASSERTION'",
      '  ...',
      'ok 2 - other',
    ].join('\n'))

    expect(summary).toMatchObject({ total: 2, passed: 1, failed: 1 })
    expect(summary?.failures).toEqual([{
      name: 'discount',
      file: 'C:\\p\\a.test.js:5:1',
      message: 'Expected values to be strictly equal:\n\n190 !== 180',
    }])
  })

  it('skips error lines that belong to no failing row', () => {
    expect(parseTap("  error: 'stray'\nok 1 - a")?.failures).toEqual([])
  })
})

describe('parseGoJson', () => {
  const event = (value: Record<string, unknown>): string => JSON.stringify(value)
  const output = [
    event({ Action: 'run', Package: 'p', Test: 'TestA' }),
    event({ Action: 'output', Package: 'p', Test: 'TestA', Output: '=== RUN   TestA\n' }),
    event({ Action: 'output', Package: 'p', Test: 'TestA', Output: '    a_test.go:9: want 2, got 1\n' }),
    event({ Action: 'output', Package: 'p', Test: 'TestA' }),
    event({ Action: 'output', Package: 'p', Test: 'TestA', Output: '--- FAIL: TestA (0.00s)\n' }),
    event({ Action: 'fail', Package: 'p', Test: 'TestA' }),
    event({ Action: 'pass', Package: 'p', Test: 'TestB' }),
    event({ Action: 'skip', Package: 'p', Test: 'TestC' }),
    event({ Action: 'fail', Test: 'TestNoPackage' }),
    event({ Action: 'fail', Package: 'p' }),
    '{not json',
    'plain compiler text',
  ].join('\n')

  it('reads counts and keeps the log lines of a failing test', () => {
    const summary = parseGoJson(output)

    expect(summary).toMatchObject({ total: 4, passed: 1, failed: 2, skipped: 1 })
    expect(summary?.failures).toEqual([
      { name: 'TestA', file: 'p', message: 'a_test.go:9: want 2, got 1\n' },
      { name: 'TestNoPackage', message: '' },
    ])
  })

  it('refuses output without test events', () => {
    expect(parseGoJson('FAIL\tbuild failed')).toBeUndefined()
  })
})

describe('framework choice and command', () => {
  const files = (...names: string[]) => new Set(names)

  it('prefers vitest, then jest, then the other ecosystems', () => {
    expect(chooseFramework({ packageJson: { devDependencies: { vitest: '1' } }, files: files('pnpm-lock.yaml') })).toMatchObject({ framework: 'vitest' })
    expect(chooseFramework({ packageJson: { dependencies: { jest: '1' } }, files: files() })).toMatchObject({ framework: 'jest' })
    expect(chooseFramework({ files: files('pyproject.toml') })).toEqual({ framework: 'pytest', runner: [] })
    expect(chooseFramework({ files: files('go.mod') })).toEqual({ framework: 'go', runner: [] })
    expect(chooseFramework({ packageJson: {}, files: files() })).toEqual({ framework: 'node', runner: [] })
    expect(chooseFramework({ files: files() })).toBeUndefined()
  })

  it('picks the package runner from the lock file', () => {
    const runnerOf = (lock: string): string => chooseFramework({ packageJson: { devDependencies: { vitest: '1' } }, files: files(lock) })?.runner[0] as string
    expect(runnerOf('pnpm-lock.yaml')).toMatch(/^pnpm/)
    expect(runnerOf('yarn.lock')).toMatch(/^yarn/)
    expect(runnerOf('bun.lock')).toMatch(/^bunx/)
    expect(runnerOf('bun.lockb')).toMatch(/^bunx/)
    expect(runnerOf('package-lock.json')).toMatch(/^npx/)
  })

  it('builds the machine-readable command for each framework', () => {
    expect(buildCommand({ framework: 'vitest', runner: ['pnpm', 'exec'] }, 'a.test.ts')).toEqual(['pnpm', 'exec', 'vitest', 'run', '--reporter=json', 'a.test.ts'])
    expect(buildCommand({ framework: 'jest', runner: ['npx', '--no'] })).toEqual(['npx', '--no', 'jest', '--json'])
    expect(buildCommand({ framework: 'pytest', runner: [] }, 'tests/')).toEqual([expect.stringMatching(/^python/), '-m', 'pytest', '-q', '--tb=short', '-rf', 'tests/'])
    expect(buildCommand({ framework: 'go', runner: [] })).toEqual(['go', 'test', '-json', './...'])
    expect(buildCommand({ framework: 'go', runner: [] }, 'TestA')).toEqual(['go', 'test', '-json', '-run', 'TestA', './...'])
    expect(buildCommand({ framework: 'node', runner: [] }, 'x.test.js')).toEqual([process.execPath, '--test', '--test-reporter=tap', 'x.test.js'])
  })

  it('adapts executables to the platform', () => {
    const real = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      expect(packageRunner(new Set(['yarn.lock']))).toEqual(['yarn.cmd'])
      expect(buildCommand({ framework: 'pytest', runner: [] })[0]).toBe('python')
      Object.defineProperty(process, 'platform', { value: 'linux' })
      expect(packageRunner(new Set(['yarn.lock']))).toEqual(['yarn'])
      expect(buildCommand({ framework: 'pytest', runner: [] })[0]).toBe('python3')
    } finally {
      Object.defineProperty(process, 'platform', { value: real })
    }
  })

  it('routes output to the matching parser', () => {
    expect(parseOutput('vitest', jestReport)?.total).toBe(4)
    expect(parseOutput('jest', jestReport)?.total).toBe(4)
    expect(parseOutput('pytest', '1 passed in 0.1s')?.passed).toBe(1)
    expect(parseOutput('go', JSON.stringify({ Action: 'pass', Test: 'T' }))?.passed).toBe(1)
    expect(parseOutput('node', 'ok 1 - a')?.passed).toBe(1)
  })
})

describe('rendering', () => {
  const failing = { total: 5, passed: 2, failed: 2, skipped: 1, durationMs: 2500, failures: [
    { name: 'a', file: 'a.test.ts', message: '\u001B[31mred\u001B[0m' },
    { name: 'b', message: '' },
  ] }

  it('leads with counts and lists each failure with its file and message', () => {
    expect(formatSummary('vitest', failing, 15)).toBe('2 of 5 tests failed (vitest): 2 passed, 1 skipped in 2.5s\n\nFAIL a\n  in a.test.ts\n  red\n\nFAIL b')
  })

  it('mentions skipped tests of a clean run', () => {
    expect(formatSummary('vitest', { total: 3, passed: 2, failed: 0, skipped: 1, failures: [] }, 15)).toBe('All tests passed (vitest): 2 passed, 1 skipped')
  })

  it('reports a clean run and says how many failures were left out', () => {
    expect(formatSummary('go', { total: 3, passed: 3, failed: 0, skipped: 0, failures: [] }, 15)).toBe('All tests passed (go): 3 passed')
    expect(formatSummary('go', { total: 2, passed: 0, failed: 2, skipped: 0, failures: failing.failures }, 1)).toContain('and 1 more failing tests')
  })

  it('cuts a long message to its first lines', () => {
    const message = Array.from({ length: 30 }, (_, index) => `line ${String(index)}`).join('\n')

    const text = formatSummary('jest', { total: 1, passed: 0, failed: 1, skipped: 0, failures: [{ name: 'x', message }] }, 15)

    expect(text).toContain('line 11')
    expect(text).not.toContain('line 12')
    expect(text).toContain('...')
  })

  it('bounds the tail of unparsed output in lines and characters', () => {
    const many = Array.from({ length: 200 }, (_, index) => `row ${String(index)}`).join('\n')
    expect(outputTail(many, '').split('\n')).toHaveLength(60)
    expect(outputTail('x'.repeat(9000), '')).toHaveLength(6003)
  })
})

describe('the tool over real runs of node:test', () => {
  it('reports a failing test with its message and a passing run as clean', async () => {
    const { dir, ctx } = await project({
      'package.json': '{"name":"p"}',
      'ok.test.js': "const test = require('node:test'); test('fine', () => {})\n",
      'bad.test.js': "const test = require('node:test'); const assert = require('node:assert'); test('breaks', () => { assert.strictEqual(1, 2) })\n",
    })

    const failed = await runTests(ctx, { directory: dir })
    expect(failed.isError).toBe(false)
    expect(failed.text).toContain('1 of 2 tests failed (node)')
    expect(failed.text).toContain('FAIL breaks')

    const clean = await runTests(ctx, { directory: dir, filter: 'ok.test.js', timeout_seconds: 60, max_failures: 5 })
    expect(clean.text).toContain('All tests passed (node): 1 passed')
  })

  it('refuses a project without a framework, a missing directory, and out-of-range numbers', async () => {
    const { dir, ctx } = await project({})

    expect((await runTests(ctx, { directory: dir })).text).toContain('no supported test framework')
    expect((await runTests(ctx, { directory: join(dir, 'nope') })).text).toContain('directory does not exist')
    expect((await runTests(ctx, { directory: dir, timeout_seconds: 0 })).text).toContain('timeout_seconds')
    expect((await runTests(ctx, { directory: dir, max_failures: 1.5 })).text).toContain('max_failures')
    expect((await runTests(ctx, { directory: dir, timeout_seconds: 99999 })).text).toContain('timeout_seconds')
  })

  it('returns the end of the output when a forced framework prints nothing it can read', async () => {
    const { dir, ctx } = await project({ 'package.json': '{"name":"p"}', 'a.test.js': "console.log('no tap here')\n" })

    const result = await runTests(ctx, { framework: 'node', directory: dir, filter: 'missing-file.test.js' })

    expect(result.isError).toBe(false)
    expect(result.text).toMatch(/Could not read node output|All tests passed|tests failed/)
  })

  it('forces a framework even when the project has no manifest for it', async () => {
    const { dir, ctx } = await project({ 'package.json': '{}', 'p.test.js': "require('node:test')('x', () => {})\n" })

    const result = await runTests(ctx, { framework: 'node', directory: dir })

    expect(result.text).toContain('All tests passed (node)')
  })

  it('treats a package.json that does not parse as no project', async () => {
    const { dir, ctx } = await project({ 'package.json': '{not json' })

    expect((await runTests(ctx, { directory: dir })).text).toContain('no supported test framework')
  })

  it('reports an executable that cannot start', async () => {
    const { dir, ctx } = await project({ 'package.json': '{}' })

    const result = await runTests(ctx, { framework: 'go', directory: dir })

    expect(result.text).toMatch(/could not be started|Could not read go output/)
  })

  it('presents a call card', async () => {
    const { ctx } = await project({})
    const tool = ctx.tools.get('run_tests')

    expect(tool?.presentCall?.({ filter: 'a.test.ts' })).toEqual({ card: 'generic', title: 'Run tests (a.test.ts)', kind: 'execute' })
    expect(tool?.presentCall?.({})).toEqual({ card: 'generic', title: 'Run tests', kind: 'execute' })
  })
})
