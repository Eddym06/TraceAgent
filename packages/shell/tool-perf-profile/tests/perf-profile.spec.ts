import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import * as PerfProfile from '../src/index.ts'
import {
  bashScript, defaultPython, detectRuntime, formatRun, parseRun, pwshScript, quote, readRun, validatePerfArgs,
} from '../src/index.ts'
import type { PerfProfileValue, ProfileRun } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const has = (command: string, args: string[]): boolean => spawnSync(command, args, { encoding: 'utf8' }).status === 0
const PYTHON = defaultPython(process.platform)
const HAS_PYTHON = has(PYTHON, ['--version'])
const HAS_PWSH = has('pwsh', ['-NoProfile', '-Command', 'exit 0'])
const POSIX = process.platform !== 'win32'

const NODE_APP = [
  'function busy() { let s = 0; for (let i = 0; i < 4e7; i++) s += Math.sqrt(i); return s }',
  'function outer() { return busy() }',
  'console.log("sum", Math.round(outer()))',
  'for (let i = 0; i < 30; i++) console.log("line " + i)',
  'process.exitCode = Number(process.argv[2] ?? 0)',
].join('\n')

const PYTHON_APP = [
  'def busy():',
  '    return sum(i ** 0.5 for i in range(400000))',
  'def outer():',
  '    return busy()',
  'print("sum", round(outer()))',
].join('\n')

/** A workspace with the two programs. */
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-perf-test-'))
  roots.push(root)
  await writeFile(join(root, 'app.js'), NODE_APP)
  await writeFile(join(root, 'app.py'), PYTHON_APP)
  return root
}

type Answer = (args: Record<string, unknown>) => unknown

/** A shell tool that really runs the command with `program`, in `root` or the workdir under it. */
function realShell(root: string, program: 'bash' | 'pwsh'): Answer {
  return (args) => {
    const cwd = typeof args.workdir === 'string' ? resolve(root, args.workdir) : root
    const argv = program === 'bash' ? ['-c', args.command as string] : ['-NoProfile', '-NonInteractive', '-Command', args.command as string]
    const run = spawnSync(program, argv, { cwd, encoding: 'utf8' })
    return {
      kind: 'foreground',
      exitCode: run.status,
      signal: null,
      timedOut: false,
      aborted: false,
      timeoutMs: args.timeoutMs,
      stdout: { text: run.stdout, truncated: false },
      stderr: { text: run.stderr, truncated: false },
    }
  }
}

interface Shell {
  ctx: Context
  commands: Array<Record<string, unknown>>
}

async function setup(answer: Answer, options: { shellName?: string; config?: PerfProfile.Config } = {}): Promise<Shell> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const commands: Shell['commands'] = []
  ctx.tools.register(defineTool({
    name: options.shellName ?? 'bash',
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
      return await Promise.resolve(answer(args)) as never
    },
  }))
  await ctx.plugin(PerfProfile, options.config ?? {})
  return { ctx, commands }
}

let calls = 0
async function call(shell: Shell, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  calls++
  return await shell.ctx.tools.execute({
    callId: ToolCallId(`perf-${String(calls)}`),
    name: 'perf_profile',
    arguments: args,
    signal: new AbortController().signal,
  })
}

function value(result: ToolExecutionResult): PerfProfileValue {
  if (result.isError) throw new Error(result.error.message)
  return result.value as unknown as PerfProfileValue
}

async function leftovers(): Promise<string[]> {
  return (await readdir(tmpdir())).filter(entry => /^ta-perf-[^t]/.test(entry))
}

/** A foreground shell answer with this standard output. */
function printed(stdout: string, extra: Record<string, unknown> = {}): Answer {
  return () => ({ kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: stdout }, stderr: { text: '' }, ...extra })
}

/** The marker of the last script the fake shell received. */
function markerOf(shell: Shell): string {
  return /@@TA-PERF-[0-9a-f]+@@/.exec(String(shell.commands.at(-1)?.command))?.[0] ?? ''
}

describe('perf_profile', { timeout: 60_000 }, () => {
  it.skipIf(!POSIX)('adds its prompt section and profiles every Node process a bash command starts', async () => {
    const root = await workspace()
    const before = await leftovers()
    const shell = await setup(realShell(root, 'bash'), { config: { outputLines: 3 } })
    const section = (await shell.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:perf_profile')?.text
    expect(section).toContain('## perf_profile')
    const result = value(await call(shell, { command: 'node app.js 3 && true; node app.js 3', top: 5 }))
    expect(result.status, result.text).toBe('ok')
    expect(result.exitCode).toBe(3)
    expect(result.text).toMatch(/^perf_profile \(node\): 2 Node\.js processes profiled, [\d,.]+ ms of CPU samples over [\d,.]+ ms; /)
    expect(result.text.split('\n')[0]).toContain('; the command exited with code 3.')
    expect(result.text).toContain('Functions by self time')
    expect(result.text).toMatch(/\| busy \| app\.js:1 \|/)
    expect(result.text).toContain('Command output (last 3 of 62 lines):\n~~~text\nline 27\nline 28\nline 29\n~~~')
    expect(await leftovers()).toEqual(before)

    const total = value(await call(shell, { command: 'node app.js', sort: 'total', filter: 'APP.JS', workdir: '.' }))
    expect(total.text).toContain('Functions by total time')
    const rows = total.text.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| self'))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every(line => line.includes('app.js'))).toBe(true)
    expect(rows.some(line => line.includes('| outer |'))).toBe(true)

    const none = value(await call(shell, { command: 'node app.js', filter: 'no-such-function' }))
    expect(none.text).toContain('No function or file matches "no-such-function".')

    const silent = value(await call(shell, { command: 'echo quiet', runtime: 'node' }))
    expect(silent.status).toBe('no-profile')
    expect(silent.text).toContain('No Node.js process wrote a profile.')
    expect(silent.text).toContain('Command output (1 line):\n~~~text\nquiet\n~~~')
  })

  it.skipIf(!POSIX || !HAS_PYTHON)('profiles Python through bash, with call counts and without its own start-up file', async () => {
    const root = await workspace()
    const shell = await setup(realShell(root, 'bash'), { config: { python: PYTHON } })
    const result = value(await call(shell, { command: `${PYTHON} app.py`, top: 10, sort: 'total' }))
    expect(result.status, result.text).toBe('ok')
    expect(result.text).toMatch(/^perf_profile \(python\): 1 Python process profiled/)
    expect(result.text).toContain('| calls | function | where |')
    expect(result.text).toMatch(/\| 1 \| busy \| app\.py:1 \|/)
    expect(result.text).not.toContain('sitecustomize')
    expect(result.text).not.toContain('_lsprof')
    expect(result.text).toContain('sum ')

    const silent = value(await call(shell, { command: 'echo quiet', runtime: 'python' }))
    expect(silent.status).toBe('no-profile')
    expect(silent.text).toContain('No Python process wrote a profile.')
  })

  it.skipIf(!HAS_PWSH)('profiles Node and Python through pwsh', async () => {
    const root = await workspace()
    const before = await leftovers()
    const shell = await setup(realShell(root, 'pwsh'), { shellName: 'pwsh', config: { python: PYTHON } })
    const node = value(await call(shell, { command: 'node app.js 2' }))
    expect(node.status, node.text).toBe('ok')
    expect(node.exitCode).toBe(2)
    expect(node.text).toMatch(/\| busy \| app\.js:1 \|/)
    const failing = value(await call(shell, { command: 'Get-Item no-such-file -ErrorAction Stop', runtime: 'node' }))
    expect(failing.status).toBe('no-profile')
    expect(failing.exitCode).toBe(1)
    if (HAS_PYTHON) {
      // By self time the generator inside busy() comes first and busy() itself rounds to 0 ms, so sort by total.
      const python = value(await call(shell, { command: `${PYTHON} app.py`, sort: 'total' }))
      expect(python.status, python.text).toBe('ok')
      expect(python.text).toMatch(/\| busy \| app\.py:1 \|/)
    }
    expect(await leftovers()).toEqual(before)
  })

  it('writes scripts that keep the command and the filter out of the marker lines', () => {
    const plan = { command: 'echo "## exit 9" \'quoted\'', runtime: 'node' as const, executable: 'node', top: 5, sort: 'self' as const, filter: 'it\'s', outputLines: 4, marker: '@@M@@' }
    const bash = bashScript(plan)
    expect(bash.split('\n')[0]).toBe(`export TA_PERF_COMMAND=${quote('bash', plan.command)}`)
    expect(bash).toContain(`export TA_PERF_FILTER=${quote('bash', 'it\'s')}`)
    expect(bash).toContain('@@M@@ exit')
    expect(bash).not.toContain('PYTHONPATH')
    const pwsh = pwshScript({ ...plan, runtime: 'python', executable: 'python' })
    expect(pwsh.split('\n')[0]).toBe('$env:TA_PERF_COMMAND = \'echo "## exit 9" \'\'quoted\'\'\'')
    expect(pwsh).toContain('$env:PYTHONPATH')
    expect(pwsh).toContain('sitecustomize.py')
    expect(pwshScript(plan)).toContain('--cpu-prof-dir=')
    expect(bashScript({ ...plan, runtime: 'python', executable: 'python3' })).toContain('export PYTHONPATH=')
    const { filter: _filter, ...unfiltered } = plan
    expect(bashScript(unfiltered)).toContain('export TA_PERF_FILTER=\'\'')
    expect(pwshScript(unfiltered)).toContain('$env:TA_PERF_FILTER = \'\'')
  })

  it('picks pwsh when bash is not registered, and passes the call through', async () => {
    const shell = await setup(printed(''), { shellName: 'pwsh', config: { node: 'node22', timeoutMs: 5_000 } })
    const result = value(await call(shell, { command: 'node x.js', workdir: 'sub' }))
    expect(result.status).toBe('failed')
    expect(result.text).toBe('perf_profile did not finish: the shell exited 0.')
    expect(shell.commands[0]?.command).toContain('$env:TA_PERF_COMMAND = \'node x.js\'')
    expect(shell.commands[0]?.command).toContain('& \'node22\'')
    expect(shell.commands[0]).toMatchObject({ workdir: 'sub', timeoutMs: 5_000, description: 'profile node x.js with the Node.js profiler' })
    await call(shell, { command: 'pytest -q', timeoutMs: 9 })
    expect(shell.commands[1]).toMatchObject({ timeoutMs: 9, description: 'profile pytest -q with the Python profiler' })
  })

  it('reads every way the run can end', async () => {
    const answers: Answer[] = []
    const shell = await setup(args => (answers.shift() as Answer)(args))
    const run = async (answer: Answer, args: Record<string, unknown> = { command: 'node a.js' }): Promise<PerfProfileValue> => {
      answers.push(answer)
      return value(await call(shell, args))
    }
    expect((await run(() => { throw new Error('shell broke') })).text).toBe('perf_profile did not run: shell broke')
    expect((await run(() => ({ kind: 'background', jobId: 'job-7' }))).text).toMatch(/^perf_profile moved to the background as job job-7\. Read it with job_output when it ends: the JSON line after "@@TA-PERF-[0-9a-f]+@@ summary"/)
    const timedOut = await run(printed('partial\n', { timedOut: true, stderr: { text: 'warn' }, stdout: { text: 'partial\n', spillPath: '/tmp/spill' } }))
    expect(timedOut.text).toBe('perf_profile did not finish: it timed out; pass a longer timeoutMs or a shorter command.\npartial\nwarn\nFull output: /tmp/spill')

    answers.push(args => printed(`${/@@TA-PERF-[0-9a-f]+@@/.exec(String(args.command))?.[0] ?? ''} error could not make a temporary folder\n`)(args))
    expect(value(await call(shell, { command: 'node a.js' })).text).toBe('perf_profile could not run: could not make a temporary folder.')

    answers.push((args) => {
      const marker = /@@TA-PERF-[0-9a-f]+@@/.exec(String(args.command))?.[0] ?? ''
      return printed(`${marker} exit 0\n${marker} summary\nTraceback: boom\n${marker} output 0\n`)(args)
    })
    const broken = value(await call(shell, { command: 'node a.js' }))
    expect(broken.status).toBe('failed')
    expect(broken.text).toBe('perf_profile (node): the command exited with code 0, but its profiles could not be read:\nTraceback: boom\n\nThe command printed nothing.')
    expect(markerOf(shell)).toMatch(/^@@TA-PERF-/)

    answers.push((args) => {
      const marker = /@@TA-PERF-[0-9a-f]+@@/.exec(String(args.command))?.[0] ?? ''
      const summary = JSON.stringify({ processes: 1, wallMs: 50, sampledMs: 40, rows: [['busy', 'src/a.js', 4, null, 30, 35]] })
      return printed(`${marker} exit 0\r\n${marker} summary\r\n${summary}\r\n${marker} output 3\r\none\r\ntwo\r\n`)(args)
    })
    const full = value(await call(shell, { command: 'node a.js', filter: 'src/' }))
    expect(full.status).toBe('ok')
    expect(full.text).toBe([
      'perf_profile (node): 1 Node.js process profiled, 40.0 ms of CPU samples over 50.0 ms; the command exited with code 0.',
      'Functions by self time (time in the function\'s own code; total adds what it calls):',
      '| self ms | self % | total ms | total % | function | where |',
      '|---:|---:|---:|---:|---|---|',
      '| 30.0 | 75.0% | 35.0 | 87.5% | busy | src/a.js:4 |',
      '',
      'Command output (last 2 of 3 lines):',
      '~~~text',
      'one',
      'two',
      '~~~',
    ].join('\n'))
    expect(shell.commands.at(-1)?.command).toContain('export TA_PERF_FILTER=\'src/\'')
  })

  it('reads the script lines and formats the table', () => {
    expect(parseRun('', 'M')).toBeUndefined()
    expect(parseRun('M exit 0\nM summary\n{}\n', 'M')).toBeUndefined()
    expect(parseRun('M error no folder\r\n', 'M')).toEqual({ error: 'no folder' })
    const empty = parseRun('noise\nM exit 2\r\nM summary\r\nM output 0\r\n', 'M') as ProfileRun
    expect(empty).toEqual({ exitCode: 2, summaryError: '(it printed nothing)', outputCount: 0, output: [] })
    expect(parseRun('M exit 0\nM summary\n[1]\nM output 0', 'M')).toMatchObject({ summaryError: '[1]' })
    expect(parseRun('M exit 0\nM later\nM summary\n[1]\nM output 1\nM\n', 'M')).toMatchObject({ outputCount: 1, output: ['M'] })
    expect(formatRun({ exitCode: 1, outputCount: 0, output: [] }, { runtime: 'python', sort: 'self' }).text)
      .toBe('perf_profile (python): the command exited with code 1, but its profiles could not be read:\n\n\nThe command printed nothing.')

    const summary = { processes: 1, wallMs: 1234.5, sampledMs: 0, rows: [] }
    const nothing = formatRun({ exitCode: 0, summary: { ...summary, processes: 0 }, outputCount: 0, output: [] }, { runtime: 'python', sort: 'self' })
    expect(nothing.status).toBe('no-profile')
    expect(nothing.exitCode).toBe(0)
    expect(nothing.text).toContain('perf_profile (python): the command exited with code 0. No Python process wrote a profile.')
    const line = 'x'.repeat(500)
    const quiet = formatRun({ exitCode: 0, summary, outputCount: 2, output: ['a', line] }, { runtime: 'node', sort: 'self' })
    expect(formatRun({ exitCode: 0, summary, outputCount: 1, output: ['a'] }, { runtime: 'node', sort: 'self' }).text).toContain('Command output (1 line):')
    expect(formatRun({ exitCode: 0, summary, outputCount: 0, output: [] }, { runtime: 'node', sort: 'self', filter: 'zz' }).text).toContain('No function or file matches "zz".')
    expect(quiet.text).toBe(`perf_profile (node): 1 Node.js process profiled, 0.0 ms of CPU samples over 1,235 ms; the command exited with code 0.\nNo function took measurable time.\n\nCommand output (2 lines):\n~~~text\na\n${'x'.repeat(400)}…\n~~~`)

    const rows = [
      ['a|b', 'src/x.py', 3, 7, 150, 400],
      ['<built-in method sum>', '', 0, null, 2.5, 2.5],
      ['<module>', '<frozen importlib._bootstrap>', 0, 1, 0, 10],
    ] as const
    const table = formatRun(
      { exitCode: 0, summary: { processes: 2, wallMs: 900, sampledMs: 500, rows }, outputCount: 0, output: [] },
      { runtime: 'python', sort: 'total' },
    )
    expect(table.text).toBe([
      'perf_profile (python): 2 Python processes profiled, 500 ms in profiled functions over 900 ms; the command exited with code 0.',
      'Functions by total time (the function and what it calls; self is its own code):',
      '| self ms | self % | total ms | total % | calls | function | where |',
      '|---:|---:|---:|---:|---:|---|---|',
      '| 150 | 30.0% | 400 | 80.0% | 7 | a\\|b | src/x.py:3 |',
      '| 2.5 | 0.5% | 2.5 | 0.5% | 0 | <built-in method sum> | (native) |',
      '| 0.0 | 0.0% | 10.0 | 2.0% | 1 | <module> | <frozen importlib._bootstrap> |',
      '',
      'The command printed nothing.',
    ].join('\n'))
    const zero = formatRun(
      { exitCode: 0, summary: { processes: 1, wallMs: 1, sampledMs: 0, rows: [['f', 'a.js', 1, null, 0, 0]] }, outputCount: 0, output: [] },
      { runtime: 'node', sort: 'self' },
    )
    expect(zero.text).toContain('| 0.0 | - | 0.0 | - | f | a.js:1 |')
  })

  it('reads a run result whose call failed', () => {
    expect(readRun({ isError: true, error: { message: 'denied' } } as never, 'M', { runtime: 'node', sort: 'self' }))
      .toEqual({ status: 'failed', text: 'perf_profile did not run: denied' })
    expect(readRun({ isError: false, value: { kind: 'foreground', exitCode: 7, timedOut: false, stdout: { text: '' }, stderr: { text: '' } } } as never, 'M', { runtime: 'node', sort: 'self' }).text)
      .toBe('perf_profile did not finish: the shell exited 7.')
  })

  it('checks its arguments and guesses the runtime', async () => {
    expect(() => { validatePerfArgs({ command: ' ' }, 10) }).toThrow('command must be a non-empty command')
    expect(() => { validatePerfArgs({ command: 'x', runtime: 'ruby' as never }, 10) }).toThrow('runtime must be node or python')
    expect(() => { validatePerfArgs({ command: 'x', sort: 'calls' as never }, 10) }).toThrow('sort must be self or total')
    for (const top of [0, 101, 1.5]) expect(() => { validatePerfArgs({ command: 'x', top }, 10) }).toThrow('top must be a whole number from 1 to 100')
    for (const timeoutMs of [0, 11, Number.NaN, '5' as never]) {
      expect(() => { validatePerfArgs({ command: 'x', timeoutMs }, 10) }).toThrow('timeoutMs must be a positive number up to 10')
    }
    expect(() => { validatePerfArgs({ command: 'x', runtime: 'python', sort: 'total', top: 100, timeoutMs: 10 }, 10) }).not.toThrow()
    expect(detectRuntime('python3 -m bench')).toBe('python')
    expect(detectRuntime('cd api && uv run pytest -k slow')).toBe('python')
    expect(detectRuntime('C:\\Python312\\python.exe bench.py')).toBe('python')
    expect(detectRuntime('npx vitest run bench')).toBe('node')
    expect(detectRuntime('node scripts/pythonic.js')).toBe('node')
    expect(defaultPython('win32')).toBe('python')
    expect(defaultPython('linux')).toBe('python3')
    expect(quote('bash', 'a\'b')).toBe('\'a\'\\\'\'b\'')
    expect(quote('pwsh', 'a\'b')).toBe('\'a\'\'b\'')

    const shell = await setup(printed(''))
    const card = shell.ctx.tools.get('perf_profile')?.presentCall?.({ command: 'pytest -q' }) as { title: string; content: Array<{ text: string }> }
    expect(card.title).toBe('perf_profile: python')
    expect(card.content[0]?.text).toBe('```console\npytest -q\n```')
    const chosen = shell.ctx.tools.get('perf_profile')?.presentCall?.({ command: 'pytest -q', runtime: 'node' }) as { title: string }
    expect(chosen.title).toBe('perf_profile: node')
    const bad = await call(shell, { command: 'x', top: 0 })
    expect(bad.isError).toBe(true)
  })
})
