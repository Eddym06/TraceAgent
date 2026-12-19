import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import * as Bisect from '../src/index.ts'
import { bashScript, formatReport, parseReport, pwshScript, quote, readBisectResult, validateBisectArgs } from '../src/index.ts'
import type { BisectArgs, BisectValue } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

/** A repository whose `sub/n` holds 1 to `count`, one commit each, with a note file in commit 7. */
async function repo(count = 12): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-bisect-'))
  roots.push(root)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'dev@example.com')
  git(root, 'config', 'user.name', 'Dev One')
  git(root, 'config', 'commit.gpgsign', 'false')
  await mkdir(join(root, 'sub'))
  for (let i = 1; i <= count; i++) {
    await writeFile(join(root, 'sub', 'n'), `${String(i)}\n`)
    if (i === 7) await writeFile(join(root, 'notes.txt'), Array.from({ length: 30 }, (_, line) => `line ${String(line)}`).join('\n'))
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', `step ${String(i)}`, '-m', i === 7 ? 'Raise the counter.' : 'Plain step.')
  }
  return root
}

interface Shell {
  ctx: Context
  commands: Array<Record<string, unknown>>
}

type Answer = (args: Record<string, unknown>) => unknown

/** A `bash` tool that really runs the command, in `root` or the workdir under it. */
function realBash(root: string): Answer {
  return (args) => {
    const cwd = typeof args.workdir === 'string' ? resolve(root, args.workdir) : root
    const run = spawnSync('bash', ['-c', args.command as string], { cwd, encoding: 'utf8' })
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

async function setup(answer: Answer, options: { shellName?: string; config?: Bisect.Config } = {}): Promise<Shell> {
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
  await ctx.plugin(Bisect, options.config ?? {})
  return { ctx, commands }
}

let calls = 0
async function call(
  shell: Shell,
  args: Record<string, unknown>,
  signal = new AbortController().signal,
  agent?: unknown,
): Promise<ToolExecutionResult> {
  calls++
  return await shell.ctx.tools.execute({
    callId: ToolCallId(`bisect-${String(calls)}`),
    name: 'bisect',
    arguments: args,
    signal,
    ...agent === undefined ? {} : { agent: agent as never },
  })
}

function value(result: ToolExecutionResult): BisectValue {
  if (result.isError) throw new Error(result.error.message)
  return result.value as unknown as BisectValue
}

const COMMAND = 'n=$(cat n); echo "n is $n"; test "$n" -lt 7'

async function untouched(root: string, head: string): Promise<void> {
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head)
  expect(git(root, 'status', '--porcelain')).toBe('')
  expect(git(root, 'worktree', 'list').split('\n')).toHaveLength(1)
  expect((await readdir(join(root, '.git'))).filter(entry => entry.startsWith('ta-bisect'))).toEqual([])
  expect(existsSync(join(root, '.git', 'BISECT_LOG'))).toBe(false)
}

// Each case runs git at several commits; a Windows coverage runner can be five times slower than usual.
describe('bisect', { timeout: 120_000 }, () => {
  it('adds its prompt section and finds the first bad commit without touching the working tree', async () => {
    const root = await repo()
    const head = git(root, 'rev-parse', 'HEAD')
    const shell = await setup(realBash(root))
    const section = (await shell.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:bisect')?.text
    expect(section).toContain('separate worktree')
    const result = value(await call(shell, { command: COMMAND, good: 'HEAD~11', workdir: 'sub' }))
    const seventh = git(root, 'rev-list', '-1', '--grep=step 7$', 'HEAD')
    expect(result.status, result.text).toBe('found')
    expect(result.commit).toBe(seventh)
    expect(result.text).toContain(`First bad commit: ${seventh} (11 commits after HEAD~11 up to HEAD), found by running the command at 6 commits.`)
    expect(result.text).toContain('Author: Dev One <dev@example.com>')
    expect(result.text).toContain('    Raise the counter.')
    expect(result.text).toContain(' notes.txt | 30 ++++')
    expect(result.text).toContain('~~~diff\ndiff --git a/notes.txt b/notes.txt')
    expect(result.text).toContain('Diff:\n')
    expect(result.text).toContain('Command output at that commit (end):\n~~~text\nn is 7\n~~~')
    expect(shell.commands[0]?.timeoutMs).toBe(120_000)
    expect(shell.commands[0]?.description).toBe('git bisect between HEAD~11 and HEAD')
    await untouched(root, head)
  })

  it('cuts a long diff and keeps its own lines apart from what the command prints', async () => {
    const root = await repo()
    const head = git(root, 'rev-parse', 'HEAD')
    const shell = await setup(realBash(root), { config: { diffLines: 5, outputLines: 2 } })
    const result = value(await call(shell, { command: 'n=$(cat sub/n); echo "## found nothing"; echo two; echo three; test "$n" -lt 7', good: 'HEAD~11', bad: 'HEAD', timeoutMs: 50_000 }))
    expect(result.status, result.text).toBe('found')
    expect(result.text).toContain('Diff (first 5 lines; read the rest with git show')
    expect(result.text).toContain('~~~text\ntwo\nthree\n~~~')
    expect(shell.commands[0]?.timeoutMs).toBe(50_000)
    await untouched(root, head)
  })

  it('lists the candidates when skipped commits leave more than one', async () => {
    const root = await repo()
    const shell = await setup(realBash(root))
    const result = value(await call(shell, { command: COMMAND, good: 'HEAD~11', workdir: 'sub', setup: 'n=$(cat n); test "$n" -lt 5 -o "$n" -gt 8' }))
    expect(result.status).toBe('ambiguous')
    expect(result.commit).toBeUndefined()
    expect(result.text).toContain('The first bad commit is one of these')
    expect(result.text).toMatch(/- [0-9a-f]{40} step 7/)
  })

  it('stops when the command passes at the bad end', async () => {
    const root = await repo()
    const shell = await setup(realBash(root))
    const result = value(await call(shell, { command: 'echo fine', good: 'HEAD~3' }))
    expect(result.status).toBe('bad-passes')
    expect(result.text).toBe('The command passes at HEAD, so there is nothing to bisect: make the command fail the way the bug does, then try again.\nCommand output at HEAD (end):\n~~~text\nfine\n~~~')
  })

  it('stops when the bad end is skipped, by exit 125 or by the setup', async () => {
    const root = await repo()
    const shell = await setup(realBash(root))
    const skipped = value(await call(shell, { command: 'exit 125', good: 'HEAD~3' }))
    expect(skipped.status).toBe('bad-skipped')
    expect(skipped.text).toBe('The commit at HEAD was skipped: the command exited 125 there, so it cannot be the bad end.\nThe command printed nothing at HEAD.')
    const setupFailed = value(await call(shell, { command: 'false', good: 'HEAD~3', setup: 'echo no build; exit 3' }))
    expect(setupFailed.status).toBe('bad-skipped')
    expect(setupFailed.text).toContain('the setup failed there')
    expect(setupFailed.text).toContain('Setup output at HEAD (end):\n~~~text\nno build\n~~~')
    const agent = { id: 'a', session: { id: 'a', header: { cwd: root } } }
    const quietSetup = value(await call(shell, { command: 'false', good: 'HEAD~3', setup: 'exit 3' }, undefined, agent))
    expect(quietSetup.text).toContain('The setup printed nothing at HEAD.')
  })

  it('stops when the command fails at the good end too', async () => {
    const root = await repo()
    const shell = await setup(realBash(root))
    const result = value(await call(shell, { command: 'exit 4', good: 'HEAD~3' }))
    expect(result.status).toBe('good-fails')
    expect(result.text).toBe('The command fails at HEAD~3 too (exit 4): pick an older good commit, or a command that passes there.\nThe command printed nothing at HEAD~3.')
  })

  it('reports refs that are not commits, a good end after the bad one, and a folder outside git', async () => {
    const root = await repo(3)
    const shell = await setup(realBash(root))
    expect(value(await call(shell, { command: 'true', good: 'nope' })).text).toBe('bisect did not start: nope is not a commit.')
    expect(value(await call(shell, { command: 'true', good: 'HEAD~1', bad: 'gone' })).text).toBe('bisect did not start: gone is not a commit.')
    expect(value(await call(shell, { command: 'true', good: 'HEAD', bad: 'HEAD~1' })).text)
      .toBe('bisect did not start: HEAD is not an ancestor of HEAD~1.')
    const outside = await mkdtemp(join(tmpdir(), 'ta-bisect-plain-'))
    roots.push(outside)
    const plain = await setup(args => realBash(outside)(args))
    const result = value(await call(plain, { command: 'true', good: 'HEAD~1' }))
    expect(result.status).toBe('error')
    expect(result.text).toBe('bisect did not start: not inside a git repository.')
  })

  it('reports a shell call that failed, timed out, moved to the background, or printed no result', async () => {
    const failing = await setup(() => { throw new Error('denied by policy') })
    expect(value(await call(failing, { command: 'true', good: 'v1' }))).toEqual({ status: 'failed', text: 'bisect did not run: denied by policy' })
    const background = value(await call(await setup(() => ({ kind: 'background', jobId: 'job-3' })), { command: 'true', good: 'v1' }))
    expect(background.status).toBe('failed')
    expect(background.text).toMatch(/^bisect moved to the background as job job-3\. Read it with job_output when it ends/)
    expect(background.text).toMatch(/lines that start with @@TA-BISECT-[0-9a-f]{12}@@ are its own report/)
    const foreground = (fields: Record<string, unknown>) => () => ({
      kind: 'foreground',
      exitCode: 2,
      timedOut: false,
      stdout: { text: '' },
      stderr: { text: '' },
      ...fields,
    })
    const timedOut = value(await call(await setup(foreground({ timedOut: true, exitCode: null, stderr: { text: 'still running' } })), { command: 'true', good: 'v1' }))
    expect(timedOut.text).toBe('bisect did not finish: it timed out; pass a longer timeoutMs or a narrower range.\nstill running')
    const silent = value(await call(await setup(foreground({ stdout: { text: 'garbage', spillPath: '/tmp/out.txt' } })), { command: 'true', good: 'v1' }))
    expect(silent.text).toBe('bisect did not finish: the shell exited 2.\ngarbage\nFull output: /tmp/out.txt')
    const empty = value(await call(await setup(foreground({})), { command: 'true', good: 'v1' }))
    expect(empty.text).toBe('bisect did not finish: the shell exited 2.')
  })

  it('runs through pwsh when bash is not registered, or when configured', async () => {
    const auto = await setup(() => ({ kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: '' }, stderr: { text: '' } }), { shellName: 'pwsh' })
    await call(auto, { command: 'npm test', good: 'v1.0', bad: 'main', setup: 'npm ci', workdir: 'pkg' })
    const script = auto.commands[0]?.command as string
    expect(script.startsWith('$env:TA_COMMAND = \'npm test\'\n$env:TA_SETUP = \'npm ci\'\n')).toBe(true)
    expect(script).toContain('git worktree add --detach --quiet $taTree $taBad')
    expect(script).toContain('git bisect run $taExe -NoProfile -NonInteractive -File $taStep')
    expect(script).not.toContain('## ')
    expect(auto.commands[0]?.workdir).toBe('pkg')
    const forced = await setup(() => ({ kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: '' }, stderr: { text: '' } }), { shellName: 'pwsh', config: { shell: 'pwsh' } })
    await call(forced, { command: 'true', good: 'v1' })
    expect(forced.commands[0]?.command).toContain('$env:TA_SETUP = \'\'')
  })

  it('throws when the call is aborted while the shell runs', async () => {
    const controller = new AbortController()
    const shell = await setup(() => {
      controller.abort()
      return { kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: '' }, stderr: { text: '' } }
    })
    const result = await call(shell, { command: 'true', good: 'v1' }, controller.signal)
    expect(result.isError).toBe(true)
  })

  it('checks its arguments', () => {
    const check = (args: Record<string, unknown>): void => {
      validateBisectArgs(args as unknown as BisectArgs, 1000)
    }
    expect(() => { check({ command: ' ', good: 'v1' }) }).toThrow('command must be a non-empty command')
    expect(() => { check({ command: 'x', good: '-v1' }) }).toThrow('good must be a commit')
    expect(() => { check({ command: 'x', good: 'v1', bad: 'a b' }) }).toThrow('bad must be a commit')
    expect(() => { check({ command: 'x', good: 3 }) }).toThrow('good must be a commit')
    expect(() => { check({ command: 'x', good: 'v1', setup: '' }) }).toThrow('setup must be a non-empty command')
    expect(() => { check({ command: 'x', good: 'v1', timeoutMs: 1001 }) }).toThrow('timeoutMs must be a positive number up to 1000')
    expect(() => { check({ command: 'x', good: 'v1', timeoutMs: 0 }) }).toThrow('timeoutMs')
    expect(() => { check({ command: 'x', good: 'v1', timeoutMs: '5' }) }).toThrow('timeoutMs')
    expect(() => { check({ command: 'x', good: 'v1', bad: 'main', setup: 'make', timeoutMs: 1000 }) }).not.toThrow()
  })

  it('presents the call as the range and the command', () => {
    const registered: Array<{ presentCall: (args: unknown) => unknown }> = []
    const tools = { register: (tool: never) => registered.push(tool), get: () => undefined }
    Bisect.apply({ systemPrompt: { section: () => undefined, getSectionOrder: () => 0 }, tools } as never, {})
    expect(registered[0]?.presentCall({ command: 'npm test', good: 'v1' })).toEqual({
      card: 'generic',
      title: 'bisect: v1..HEAD',
      kind: 'execute',
      content: [{ type: 'text', text: '```console\nnpm test\n```' }],
    })
    expect((registered[0]?.presentCall({ command: 'x', good: 'v1', bad: 'main' }) as { title: string }).title).toBe('bisect: v1..main')
  })
})

describe('bisect report', () => {
  const ends = { good: 'v1', bad: 'HEAD', diffLines: 3 }

  it('reads a run that stopped, with Windows line ends', () => {
    const report = parseReport('M range: 4\r\nM tested 1\r\nM stopped\r\nbisect run failed:\r\nexit code 255\r\n\r\n', 'M')
    expect(report?.status).toBe('stopped')
    expect(formatReport(report as never, ends)).toBe('git bisect run stopped before it found a commit. The end of its log:\n~~~text\nbisect run failed:\nexit code 255\n~~~')
  })

  it('returns nothing for output without a result, and ignores lines it does not know', () => {
    expect(parseReport('M range: 3\nM something else\nplain', 'M')).toBeUndefined()
  })

  it('writes a found commit with no diff and no range', () => {
    const report = parseReport(['M found abc', 'M commit', 'abc', 'A <a@b>', '2026-01-01', 'Empty.', '', 'M files', '', 'M diff', 'M output out'].join('\n'), 'M')
    expect(formatReport(report as never, ends)).toBe([
      'First bad commit: abc.',
      'Author: A <a@b>',
      'Date: 2026-01-01',
      '',
      '    Empty.',
      '',
      'Files:',
      '',
      'The command printed nothing at that commit.',
    ].join('\n'))
  })

  it('quotes values for each shell', () => {
    expect(quote('bash', 'it\'s')).toBe('\'it\'\\\'\'s\'')
    expect(quote('pwsh', 'it\'s')).toBe('\'it\'\'s\'')
    const plan = { command: 'a', good: 'g', bad: 'b', id: 'ta-bisect-1', diffLines: 1, outputLines: 1, marker: 'MK' }
    expect(bashScript(plan)).toContain('echo \'MK error: g is not a commit\'')
    expect(pwshScript(plan)).toContain('\'MK error: g is not a commit\'')
  })

  it('reads a result whose shell call returned an error value', () => {
    const result = { isError: true, error: { message: 'boom' } } as unknown as ToolExecutionResult
    expect(readBisectResult(result, 'M', ends)).toEqual({ status: 'failed', text: 'bisect did not run: boom' })
  })
})
