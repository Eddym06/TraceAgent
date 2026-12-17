import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as RunChain from '../src/index.ts'
import { formatRunChain, readShellResult, validateRunChainArgs } from '../src/index.ts'
import type { RunChainArgs } from '../src/index.ts'

interface Scripted {
  exitCode?: number | null
  stdout?: string
  stderr?: string
  timedOut?: boolean
  denied?: boolean
  spill?: string
  background?: boolean
  throws?: string
  delayMs?: number
}

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-run-chain-'))
  roots.push(root)
  return root
}

interface Harness {
  ctx: Context
  calls: Array<{ name: string; args: Record<string, unknown>; at: number; end: number }>
}

interface SetupOptions {
  shellName?: string
  config?: RunChain.Config
  root?: string
}

async function setup(script: Record<string, Scripted>, options: SetupOptions = {}): Promise<Harness> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  if (options.root !== undefined) await ctx.plugin(LocalFileSystem, { cwd: options.root })
  const calls: Harness['calls'] = []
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
      const at = Date.now()
      const entry = script[args.command as string] ?? {}
      if (entry.delayMs !== undefined) await new Promise(resolve => setTimeout(resolve, entry.delayMs))
      calls.push({ name: options.shellName ?? 'bash', args, at, end: Date.now() })
      if (entry.throws !== undefined) throw new Error(entry.throws)
      if (entry.background === true) return { kind: 'background', jobId: 'job-7' }
      return {
        kind: 'foreground',
        exitCode: entry.exitCode === undefined ? 0 : entry.exitCode,
        signal: null,
        timedOut: entry.timedOut === true,
        aborted: false,
        timeoutMs: 1,
        stdout: { text: entry.stdout ?? '', truncated: false, ...entry.spill === undefined ? {} : { spillPath: entry.spill } },
        stderr: { text: entry.stderr ?? '', truncated: false },
        ...entry.denied === true ? { sandbox: { mode: 'read-only', denied: true } } : {},
      }
    },
  }))
  await ctx.plugin(RunChain, options.config ?? {})
  return { ctx, calls }
}

let counter = 0
type RunResult = ToolExecutionResult & { text: string }

async function run(ctx: Context, args: unknown, signal = new AbortController().signal, agent?: unknown): Promise<RunResult> {
  const result = await ctx.tools.execute({ callId: ToolCallId(`chain-${String(++counter)}`), name: 'run_chain', arguments: args, signal, ...agent === undefined ? {} : { agent: agent as never } })
  return { ...result, text: result.content.map(block => (block.type === 'text' ? block.text : '')).join('') }
}

describe('run_chain', () => {
  it('runs steps in order, stops after a failure, and keeps the failing output', async () => {
    const { ctx, calls } = await setup({
      'make build': { stdout: 'built' },
      'make test': { exitCode: 2, stdout: 'line\nError: boom\n', stderr: 'trace' },
    })
    const result = await run(ctx, { steps: [{ command: 'make build' }, { command: 'make test' }, { command: 'make deploy' }, { command: 'make clean', run: 'failure' }, { command: 'echo done', run: 'always' }] })
    expect(result.isError).toBe(false)
    expect(calls.map(call => call.args.command)).toEqual(['make build', 'make test', 'make clean', 'echo done'])
    expect(result.text).toMatch(/^5 steps: 3 passed, 1 failed, 1 skipped/)
    expect(result.text).toContain('FAILED 2. make test, exit 2')
    expect(result.text).toContain('skipped 3. make deploy (an earlier step failed)')
    expect(result.text).toContain('--- 2. make test (exit 2)\nline\nError: boom\ntrace')
    expect(result.text).toContain('--- 1. make build\nbuilt')
    expect(calls[0]?.args).toMatchObject({ description: 'Step 1 of a command chain', timeoutMs: 120_000 })
  })

  it('skips failure-only steps when nothing failed and passes workdir and timeouts through', async () => {
    const { ctx, calls } = await setup({})
    const result = await run(ctx, { workdir: 'pkg', steps: [{ command: 'a', description: 'First', timeoutMs: 5 }, { command: 'b', run: 'failure' }, { command: 'c', workdir: 'other' }] })
    expect(result.text).toContain('skipped 2. b (nothing failed before it)')
    expect(calls[0]?.args).toEqual({ command: 'a', description: 'First', timeoutMs: 5, workdir: 'pkg' })
    expect(calls[1]?.args.workdir).toBe('other')
    expect(result.text).toMatch(/^1 step|^3 steps: 2 passed, 0 failed, 1 skipped/)
  })

  it('starts parallel steps together', async () => {
    const { ctx, calls } = await setup({ slow: { delayMs: 60 }, other: { delayMs: 60 } })
    const result = await run(ctx, { steps: [{ command: 'slow' }, { command: 'other', parallel: true }, { command: 'after' }] })
    expect(result.isError).toBe(false)
    const [first, second, third] = [calls.find(call => call.args.command === 'slow'), calls.find(call => call.args.command === 'other'), calls.find(call => call.args.command === 'after')]
    expect(Math.abs((first?.at ?? 0) - (second?.at ?? 0))).toBeLessThan(40)
    expect(third?.at ?? 0).toBeGreaterThanOrEqual(Math.max(first?.end ?? 0, second?.end ?? 0))
  })

  it('reports denied, timed out, spilled, moved, and failed nested calls', async () => {
    const { ctx } = await setup({
      denied: { exitCode: 1, denied: true },
      slow: { exitCode: null, timedOut: true },
      big: { stdout: 'x', spill: '/tmp/out.txt' },
      moved: { background: true },
      broken: { throws: 'approval denied' },
    })
    const steps = ['denied', 'slow', 'big', 'moved', 'broken'].map(command => ({ command, run: 'always' }))
    const result = await run(ctx, { steps })
    expect(result.text).toContain('the sandbox denied file access under read-only mode')
    expect(result.text).toContain('FAILED 2. slow (')
    expect(result.text).toContain('(it timed out)')
    expect(result.text).toContain('(full output in /tmp/out.txt)')
    expect(result.text).toContain('it moved to the background as job job-7')
    expect(result.text).toContain('approval denied')
  })

  it('uses pwsh when bash is not registered, or the configured shell', async () => {
    const { ctx, calls } = await setup({}, { shellName: 'pwsh' })
    const result = await run(ctx, { recipe: 'commit', message: "it's done", paths: ['a b.ts'] })
    expect((result.value as unknown as RunChain.RunChainValue).shell).toBe('pwsh')
    expect(calls.map(call => call.args.command)).toEqual([
      "git add -- 'a b.ts'",
      "git commit -m 'it''s done'",
      'git log -1 --format=%H%x09%s',
      'git show --stat --format= HEAD',
    ])
    const fixed = await setup({}, { config: { shell: 'bash' } })
    expect(((await run(fixed.ctx, { steps: [{ command: 'x' }] })).value as unknown as RunChain.RunChainValue).shell).toBe('bash')
  })

  it('reports a commit with its hash and files', async () => {
    const { ctx } = await setup({
      'git log -1 --format=%H%x09%s': { stdout: '0123456789abcdef0123\tAdd things\n' },
      'git show --stat --format= HEAD': { stdout: ' a.ts | 2 +-\n 1 file changed\n' },
    })
    const result = await run(ctx, { recipe: 'commit', message: 'Add things' })
    expect(result.text).toContain('Committed 0123456789ab Add things\na.ts | 2 +-\n 1 file changed')
    expect(result.text).not.toContain('--- 1.')
    const failed = await setup({ "git commit -m 'Add things'": { exitCode: 1, stdout: 'nothing to commit' } })
    const nothing = await run(failed.ctx, { recipe: 'commit', message: 'Add things' })
    expect(nothing.text).toContain('nothing to commit')
    expect(nothing.text).not.toContain('Committed')
    const noStat = await setup({ 'git show --stat --format= HEAD': { exitCode: 1 }, 'git log -1 --format=%H%x09%s': { stdout: 'abc\tS' } })
    expect((await run(noStat.ctx, { recipe: 'commit', message: 'Add things' })).text).toContain('Committed abc S')
  })

  it('lists the working tree for git_status', async () => {
    const { ctx } = await setup({
      'git status --porcelain=v2 --branch': { stdout: '# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +1 -0\n1 .M N... 100644 100644 100644 a b src/a.ts\n? new.txt\n' },
      'git log -1 --format=%h%x09%s': { stdout: 'abc1234\tFirst\n' },
    })
    const result = await run(ctx, { recipe: 'git_status' })
    expect(result.text).toContain('Branch main, tracking origin/main, 1 ahead, 0 behind\nNot staged (1): src/a.ts (modified)\nUntracked (1): new.txt\nLast commit: abc1234 First')
    expect(result.text).not.toContain('--- 1.')
    const outside = await setup({ 'git status --porcelain=v2 --branch': { exitCode: 128, stderr: 'fatal: not a git repository' } })
    const failed = await run(outside.ctx, { recipe: 'git_status' })
    expect(failed.text).toContain('fatal: not a git repository')
    const noLog = await setup({ 'git status --porcelain=v2 --branch': { stdout: '# branch.head main\n' }, 'git log -1 --format=%h%x09%s': { exitCode: 128 } })
    expect((await run(noLog.ctx, { recipe: 'git_status' })).text).not.toContain('Last commit')
  })

  it('works out the project checks for verify', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc', lint: 'eslint .', test: 'vitest' } }))
    await writeFile(join(root, 'pnpm-lock.yaml'), '')
    const { ctx, calls } = await setup({ 'pnpm run lint': { exitCode: 1, stdout: 'a.ts:1 error' } }, { root })
    const result = await run(ctx, { recipe: 'verify' })
    expect(calls.map(call => call.args.command).sort()).toEqual(['pnpm run lint', 'pnpm run test', 'pnpm run typecheck'])
    expect(result.text).toContain('3 steps: 2 passed, 1 failed, 0 skipped')
    expect(result.text).toContain('--- 2. pnpm run lint (exit 1)')
    const empty = await tempRoot()
    const none = await setup({}, { root: empty })
    expect((await run(none.ctx, { recipe: 'verify' })).text).toContain('verify found no checks')
    const noFs = await setup({})
    expect((await run(noFs.ctx, { recipe: 'verify' })).text).toContain('needs the file system service')
  })

  it('reads the manifests where the session works: its branch view, its cwd, or the default workspace', async () => {
    const logical = await tempRoot()
    const physical = await tempRoot()
    await writeFile(join(physical, 'go.mod'), 'module x')
    await writeFile(join(logical, 'Cargo.toml'), '')
    const fallback = await tempRoot()
    const { ctx, calls } = await setup({}, { root: fallback })
    ctx.provide('workspaceBranchViews', {
      get: async (id: string) => id === 'branch'
        ? { branchId: id, sessionId: id, logicalRoot: logical, physicalRoot: physical }
        : undefined,
    } as never)
    const agent = (id: string, cwd: string) => ({ id, session: { id, header: { cwd } } })
    await run(ctx, { recipe: 'verify' }, undefined, agent('branch', logical))
    expect(calls.splice(0).map(call => call.args.command)).toContain('go vet ./...')
    await run(ctx, { recipe: 'verify' }, undefined, agent('plain', logical))
    expect(calls.splice(0).map(call => call.args.command)).toContain('cargo check')
    expect((await run(ctx, { recipe: 'verify' }, undefined, agent('plain', ''))).text).toContain('verify found no checks')
  })

  it('rejects bad arguments before running anything', async () => {
    const { ctx, calls } = await setup({}, { config: { maxSteps: 2 } })
    const cases: Array<[unknown, string]> = [
      [{}, 'either steps or recipe'],
      [{ steps: [{ command: 'a' }], recipe: 'verify' }, 'either steps or recipe'],
      [{ recipe: 'deploy' }, 'must be one of'],
      [{ recipe: 'commit' }, 'needs a non-empty message'],
      [{ recipe: 'commit', message: 'm', paths: [''] }, 'paths must be'],
      [{ steps: [] }, 'at least one command'],
      [{ steps: [{ command: 'a' }, { command: 'b' }, { command: 'c' }] }, 'the limit is 2'],
      [{ steps: [{ command: ' ' }] }, 'step 1 needs a non-empty command'],
      [{ steps: [{ command: 'a', run: 'sometimes' }] }, 'must be one of'],
      [{ steps: [{ command: 'a', timeoutMs: 0 }] }, 'timeoutMs must be'],
    ]
    for (const [args, message] of cases) {
      const result = await run(ctx, args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(result.text).toContain(message)
    }
    expect(calls).toHaveLength(0)
    expect(() => { validateRunChainArgs({ steps: 'x' } as unknown as RunChainArgs, 5) }).toThrow('at least one command')
    expect(() => { validateRunChainArgs({ recipe: 'deploy' } as unknown as RunChainArgs, 5) }).toThrow('unknown recipe')
    expect(() => { validateRunChainArgs({ steps: [{ command: 'a', run: 'sometimes' }] } as unknown as RunChainArgs, 5) }).toThrow('run must be')
    expect(() => { validateRunChainArgs({ recipe: 'commit', message: 'm', paths: 'x' } as unknown as RunChainArgs, 5) }).toThrow('paths must be')
  })

  it('stops when the call is cancelled', async () => {
    const controller = new AbortController()
    const { ctx } = await setup({ a: { delayMs: 30 } })
    const pending = run(ctx, { steps: [{ command: 'a' }, { command: 'b' }] }, controller.signal)
    setTimeout(() => { controller.abort() }, 5)
    const result = await pending
    expect(result.isError).toBe(true)
  })

  it('registers guidance and presents the call', async () => {
    const { ctx } = await setup({})
    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.find(section => section.name === 'tool:run_chain')?.text).toContain('Use run_chain instead of several bash or pwsh calls')
    const tool = ctx.tools.get('run_chain')
    expect(tool?.presentCall?.({ steps: [{ command: 'a' }, { command: 'b' }] })).toMatchObject({ title: 'run_chain: 2 steps', content: [{ text: '```console\n1. a\n2. b\n```' }] })
    expect(tool?.presentCall?.({})).toMatchObject({ title: 'run_chain: 0 steps' })
    expect(tool?.presentCall?.({ recipe: 'verify' })).toEqual({ card: 'generic', title: 'run_chain: verify', kind: 'execute' })
  })
})

describe('run_chain helpers', () => {
  it('reads nested results and formats with no output', () => {
    expect(readShellResult({ isError: false, value: { kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: '' }, stderr: { text: 'w', spillPath: '/s' } }, content: [] } as never))
      .toEqual({ failed: false, exitCode: 0, output: 'w', note: 'full output in /s' })
    const text = formatRunChain({
      shell: 'bash',
      summary: 's',
      steps: [
        { index: 0, command: 'quiet', status: 'passed', exitCode: 0, durationMs: 1, output: '' },
        { index: 1, command: 'noted', status: 'failed', exitCode: null, durationMs: 1, output: '', note: 'why' },
      ],
    }, { passedOutputLines: 0, failedOutputLines: 5 })
    expect(text).toBe('s\nok 1. quiet (1 ms)\nFAILED 2. noted (1 ms)\n\n--- 2. noted\n(why)')
    expect(formatRunChain({ shell: 'bash', summary: 's', steps: [{ index: 0, command: 'p', status: 'passed', exitCode: 0, durationMs: 1, output: 'out' }] }, { passedOutputLines: 0, failedOutputLines: 5 })).toBe('s\nok 1. p (1 ms)')
  })
})
