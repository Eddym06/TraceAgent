import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { SubprocessRuntime } from '@eddym06/traceagent-subprocess'
import type { SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec, SubprocessTerminalHandle } from '@eddym06/traceagent-subprocess'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import * as Probe from '../src/index.ts'
import {
  compiledScript, compileFailure, cutMiddle, defaultPython, describeExit, formatOutcome, ProbeProcess, validateProbeArgs,
} from '../src/index.ts'
import type { ProbeValue } from '../src/index.ts'

/** A cold Python start on a loaded Windows runner can take tens of seconds. */
const PYTHON_START_MS = 120_000
const PYTHON_TEST_MS = 300_000

const roots: string[] = []
const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const PYTHON = defaultPython(process.platform)

interface Setup {
  ctx: Context
  owner: { id: string; session: { id: string; header: { cwd: string } }; ctx: Context; options: object }
  policy: { mode: string }
  confined: string[][]
  shell: Array<Record<string, unknown>>
  endSession: () => Promise<void>
}

type ShellReply = Record<string, unknown> | ((command: string) => unknown)

/**
 * A composition with the real local subprocess runtime, a policy whose mode a test can change, a
 * sandbox that records what it confines and runs it unchanged, and a fake shell tool for builds.
 */
async function setup(options: {
  config?: Probe.Config
  shellReply?: ShellReply
  sandbox?: boolean
  subprocess?: new (ctx: Context) => SubprocessRuntime
  shellName?: string
} = {}): Promise<Setup> {
  const root = await mkdtemp(join(tmpdir(), 'ta-probe-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  if (options.subprocess === undefined) await ctx.plugin(LocalSubprocessRuntime)
  else await ctx.plugin(options.subprocess)
  const policy = { mode: 'danger-full-access' }
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode: policy.mode, workspaceRoot: root }) } as never)
  const confined: string[][] = []
  if (options.sandbox !== false) {
    ctx.provide('sandbox', {
      confine: (argv: string[]) => {
        confined.push(argv)
        return { argv, enforcement: 'full', denialSignatures: [], runnerFailureRules: [] }
      },
    } as never)
  }
  const shell: Array<Record<string, unknown>> = []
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
      shell.push(args)
      const reply = options.shellReply ?? {}
      return await Promise.resolve(typeof reply === 'function' ? reply(args.command as string) : reply) as never
    },
  }))
  await ctx.plugin(Probe, options.config ?? {})
  let ownerCtx: Context | undefined
  const fiber = ctx.plugin({ name: 'owner', apply: (child: Context) => { ownerCtx = child } })
  await fiber
  if (ownerCtx === undefined) throw new Error('no owner context')
  const owner = { id: 'agent', session: { id: 's', header: { cwd: root } }, ctx: ownerCtx, options: {} }
  return { ctx, owner, policy, confined, shell, endSession: async () => { await fiber.dispose() } }
}

let calls = 0
async function run(setupValue: Setup, args: Record<string, unknown>, signal = new AbortController().signal): Promise<ToolExecutionResult> {
  calls++
  return await setupValue.ctx.tools.execute({
    callId: ToolCallId(`probe-${String(calls)}`),
    name: 'probe',
    arguments: args,
    signal,
    agent: setupValue.owner,
  } as never)
}

function value(result: ToolExecutionResult): ProbeValue {
  if (result.isError) throw new Error(result.error.message)
  return result.value as unknown as ProbeValue
}

function errorOf(result: ToolExecutionResult): string {
  if (!result.isError) throw new Error('expected an error')
  return result.error.message
}

function foreground(stdout: string, stderr = '', fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: stdout }, stderr: { text: stderr }, ...fields }
}

const hasTool = (command: string): boolean => {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [command], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe('probe in a live Node process', () => {
  it('keeps state between calls, shows output and the last value, and shares the process with TypeScript', async () => {
    const s = await setup()
    const section = (await s.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:probe')?.text
    expect(section).toContain('stays alive for this session')
    const first = value(await run(s, { language: 'node', code: 'const items = [1, 2, 3]\nconsole.log("hi")\nconsole.error("warn")\nitems.length' }))
    expect(first.status).toBe('ok')
    expect(first.text).toMatch(/^node, call 1, \d+ ms\nstdout: hi\nstderr: warn\nvalue: 3$/)
    const second = value(await run(s, { language: 'typescript', code: 'const total: number = items.reduce((a: number, b: number) => a + b, 0)\ntotal' }))
    expect(second.text).toMatch(/^typescript, call 2, \d+ ms\nvalue: 6$/)
    const awaited = value(await run(s, { language: 'node', code: 'await Promise.resolve(items.map(x => x * 2))' }))
    expect(awaited.text).toContain('value: [ 2, 4, 6 ]')
    const quiet = value(await run(s, { language: 'node', code: 'var hidden = 1' }))
    expect(quiet.text).toMatch(/\n\(no output\)$/)
    const thrown = value(await run(s, { language: 'node', code: 'throw new TypeError("bad input")' }))
    expect(thrown.status).toBe('error')
    expect(thrown.text).toContain('TypeError: bad input')
    expect(thrown.text).not.toContain('node:vm')
    const lines = value(await run(s, { language: 'node', code: 'console.log("a\\nb")' }))
    expect(lines.text).toContain('stdout:\na\nb')
  })

  it('keeps a snippet that outlives its call running, and collects it with wait', async () => {
    const s = await setup()
    value(await run(s, { language: 'node', code: 'var kept = 1' }))
    const slow = value(await run(s, { language: 'node', code: 'await new Promise(r => { console.log("started"); setTimeout(() => { console.log("ended"); r(42) }, 1500) })', timeoutMs: 400 }))
    expect(slow.status).toBe('running')
    expect(slow.text).toContain('Still running after 400 ms')
    const refused = value(await run(s, { language: 'node', code: 'kept = 2' }))
    expect(refused).toMatchObject({ status: 'running', text: expect.stringContaining('this one did not run') as string })
    const still = value(await run(s, { language: 'node', wait: true, timeoutMs: 1 }))
    expect(still.status).toBe('running')
    const done = value(await run(s, { language: 'node', wait: true }))
    expect(done.status).toBe('ok')
    expect(done.text).toContain('started\nended')
    expect(done.text).toContain('value: 42')
    expect(value(await run(s, { language: 'node', code: 'kept' })).text).toContain('value: 1')
    expect(value(await run(s, { language: 'node', wait: true })).text).toBe('node: nothing is running.')
  })

  it('stops a runaway snippet on reset or when nobody collects it, and a cancelled call loses the state', async () => {
    const s = await setup({ config: { maxOutputChars: 100, idleMs: 1000 } })
    const slow = value(await run(s, { language: 'node', code: 'console.log("x".repeat(500)); while (true) {}', timeoutMs: 1500 }))
    expect(slow.status).toBe('running')
    expect(slow.text).toContain('[… output cut …]')
    await new Promise(resolve => setTimeout(resolve, 2000))
    expect(value(await run(s, { language: 'node', wait: true })).text).toContain('the process was closed (no call for 1000 ms)')
    value(await run(s, { language: 'node', code: 'while (true) {}', timeoutMs: 200 }))
    const after = value(await run(s, { language: 'node', code: '1', reset: true }))
    expect(after.text).toContain('Closed node first.')
    value(await run(s, { language: 'node', code: '1', reset: true }))
    const controller = new AbortController()
    const pending = run(s, { language: 'node', code: 'await new Promise(resolve => setTimeout(resolve, 10_000))' }, controller.signal)
    setTimeout(() => { controller.abort(new Error('stop')) }, 300)
    expect(errorOf(await pending)).toBeDefined()
    const fresh = value(await run(s, { language: 'node', code: '1 + 1' }))
    expect(fresh.text).toMatch(/^node, call 1, \d+ ms; new process, earlier state is gone \(the last call was cancelled\)\nvalue: 2$/)
  }, 30_000)

  it('reports an exit, restarts after idle time, a session end, and a change of access mode', async () => {
    const s = await setup({ config: { idleMs: 200 } })
    const exited = value(await run(s, { language: 'node', code: 'console.log("bye"); process.exit(3)' }))
    expect(exited.status).toBe('exited')
    expect(exited.text).toContain('The process exited with code 3')
    value(await run(s, { language: 'node', code: 'var a = 1' }))
    await new Promise(resolve => setTimeout(resolve, 400))
    const idle = value(await run(s, { language: 'node', code: 'typeof a' }))
    expect(idle.text).toContain('(no call for 200 ms)')
    s.policy.mode = 'workspace-write'
    const confined = value(await run(s, { language: 'node', code: '2' }))
    expect(confined.text).toContain('(the access mode changed to workspace-write)')
    expect(s.confined.at(-1)?.[0]).toBe('node')
    await s.endSession()
    const ended = value(await run(s, { language: 'node', code: '3' }))
    expect(ended.text).toContain('(the session ended)')
  })

  it('notices a process that ended between calls', async () => {
    const s = await setup()
    value(await run(s, { language: 'node', code: 'setTimeout(() => process.exit(0), 50); 1' }))
    await new Promise(resolve => setTimeout(resolve, 1000))
    const next = value(await run(s, { language: 'node', code: '2' }))
    expect(next.text).toContain('(the process had ended)')
  })

  it('needs a sandbox provider under a confined mode', async () => {
    const s = await setup({ sandbox: false })
    s.policy.mode = 'read-only'
    expect(errorOf(await run(s, { language: 'node', code: '1' }))).toContain('needs a sandbox provider')
  })

  it('runs calls of one session one after another', async () => {
    const s = await setup()
    const both = await Promise.all([
      run(s, { language: 'node', code: 'globalThis.order = []; await new Promise(r => setTimeout(r, 100)); order.push(1); order.length' }),
      run(s, { language: 'node', code: 'order.push(2); order' }),
    ])
    expect(value(both[1]).text).toContain('value: [ 1, 2 ]')
  })
})

describe('probe in a live Python process', () => {
  it('keeps state, shows the last value and a traceback, and survives input()', async () => {
    const s = await setup({ config: { python: PYTHON } })
    const first = value(await run(s, { language: 'python', code: 'rows = [1, 2, 3]\nprint("hi")\nsum(rows)', timeoutMs: PYTHON_START_MS }))
    expect(first.text).toMatch(/^python, call 1, \d+ ms\nstdout: hi\nvalue: 6$/)
    const failed = value(await run(s, { language: 'python', code: 'def f():\n    raise ValueError("bad")\nf()' }))
    expect(failed.status).toBe('error')
    expect(failed.text).toContain('raise ValueError("bad")')
    expect(failed.text).toContain('ValueError: bad')
    const read = value(await run(s, { language: 'python', code: 'input()' }))
    expect(read.text).toContain('EOFError')
    const awaited = value(await run(s, { language: 'python', code: 'import asyncio\nawait asyncio.sleep(0)\nlen(rows)' }))
    expect(awaited.text).toContain('value: 3')
    const exited = value(await run(s, { language: 'python', code: 'exit(4)' }))
    expect(exited.text).toContain('exited with code 4')
  }, PYTHON_TEST_MS)
})

describe('probe reset', () => {
  it('closes one language, every language, or nothing, and runs code after a reset', async () => {
    const s = await setup({ config: { python: PYTHON } })
    expect(value(await run(s, { reset: true })).text).toBe('No live probe process to close.')
    value(await run(s, { language: 'node', code: 'var x = 1' }))
    value(await run(s, { language: 'python', code: 'x = 1', timeoutMs: PYTHON_START_MS }))
    const node = value(await run(s, { language: 'typescript', reset: true }))
    expect(node).toEqual({ status: 'reset', text: 'Closed: node.' })
    value(await run(s, { language: 'node', code: 'var y = 1' }))
    expect(value(await run(s, { reset: true })).text).toBe('Closed: node, python.')
    const again = value(await run(s, { language: 'node', code: 'var z = 1; z', reset: true }))
    expect(again.text).toMatch(/^node, call 1, \d+ ms\nvalue: 1$/)
    value(await run(s, { language: 'node', code: 'var w = 1' }))
    const withCode = value(await run(s, { language: 'node', code: 'typeof w', reset: true }))
    expect(withCode.text).toMatch(/^Closed node first\.\nnode, call 1, \d+ ms\nvalue: 'undefined'$/)
    expect(value(await run(s, { language: 'c', reset: true })).text).toBe('No live probe process to close.')
  }, PYTHON_TEST_MS)
})

describe('probe with compiled languages', () => {
  it('builds and runs once through the shell tool', async () => {
    const s = await setup({ shellReply: foreground('42\n') })
    const ok = value(await run(s, { language: 'c', code: 'int main(){return 0;}' }))
    expect(ok.status).toBe('ok')
    expect(ok.text).toMatch(/^c, built and run once, \d+ ms\nstdout: 42$/)
    expect(String(s.shell[0]?.command)).toContain('base64 -d > "$d/main.c"')
    expect(s.shell[0]?.description).toBe('build and run a c snippet')
  })

  it('reports a failed build, a failed run, a timeout, spilled output, and no output', async () => {
    const replies: Record<string, Record<string, unknown>> = {
      bad: foreground('', 'main.c:1: error: nope\nTA_PROBE_COMPILE_FAILED 1\n', { exitCode: 1 }),
      exit: foreground('', 'boom\n', { exitCode: 2 }),
      slow: foreground('part', '', { exitCode: null, timedOut: true }),
      spill: foreground('a', 'b', { stdout: { text: 'a', spillPath: '/tmp/out' }, stderr: { text: 'b', spillPath: '/tmp/err' } }),
      none: foreground(''),
    }
    const s = await setup({ shellReply: (command: string) => replies[Object.keys(replies).find(key => command.includes(Buffer.from(key).toString('base64'))) ?? 'none'] })
    expect(value(await run(s, { language: 'rust', code: 'bad' }))).toMatchObject({ status: 'compile-failed', text: expect.stringContaining('The build failed:\nmain.c:1: error: nope') as string })
    expect(value(await run(s, { language: 'go', code: 'exit' }))).toMatchObject({ status: 'error', text: expect.stringContaining('stderr: boom\nExit code 2.') as string })
    expect(value(await run(s, { language: 'java', code: 'slow' }))).toMatchObject({ status: 'timeout', text: expect.stringContaining('Timed out after 30000 ms.') as string })
    expect(value(await run(s, { language: 'cpp', code: 'spill' })).text).toContain('The whole output is in /tmp/out and /tmp/err.')
    expect(value(await run(s, { language: 'c', code: 'none' })).text).toMatch(/\n\(no output\)$/)
  })

  it('fails when the shell call fails or goes to the background', async () => {
    const background = await setup({ shellReply: { kind: 'background', jobId: 'j1' } })
    expect(errorOf(await run(background, { language: 'c', code: 'x' }))).toContain('moved to the background as job j1')
    const broken = await setup({ shellReply: () => { throw new Error('denied') } })
    expect(errorOf(await run(broken, { language: 'c', code: 'x' }))).toContain('could not run the c snippet: denied')
  })

  it('uses pwsh when bash is not registered, and the configured build commands', async () => {
    const s = await setup({
      shellName: 'pwsh',
      shellReply: foreground('ok'),
      config: { compiled: { c: { file: 'x.c', compile: 'gcc {src} -o {bin}', run: 'echo {dir}' } } },
    })
    value(await run(s, { language: 'c', code: 'int main(){}' }))
    const command = String(s.shell[0]?.command)
    expect(command).toContain("Join-Path $d 'x.c'")
    expect(command).toContain('& { gcc "$d/x.c" -o "$d/main.exe" }')
    expect(command).toContain('else { echo "$d"; $code = $LASTEXITCODE }')
    value(await run(s, { language: 'go', code: 'package main' }))
    expect(String(s.shell[1]?.command)).toContain('else { & "$d/main.exe"; $code = $LASTEXITCODE }')
  })

  it.skipIf(process.platform === 'win32' || !hasTool('cc'))('builds a real C program with the bash script', () => {
    const script = compiledScript('bash', { file: 'main.c', compile: 'cc -O0 -o {bin} {src}', run: '{bin}' }, '#include <stdio.h>\nint main(){printf("%d\\n", 6 * 7);return 0;}')
    expect(execFileSync('bash', ['-c', script], { encoding: 'utf8' })).toBe('42\n')
  })
})

describe('probe arguments and helpers', () => {
  it('validates arguments', async () => {
    expect(() => { validateProbeArgs({ language: 'ruby' as never, code: '1' }, 10) }).toThrow('language must be one of')
    expect(() => { validateProbeArgs({ language: 'node' }, 10) }).toThrow('needs language and code')
    expect(() => { validateProbeArgs({ code: '1' }, 10) }).toThrow('needs language and code')
    expect(() => { validateProbeArgs({ code: '1', reset: true }, 10) }).toThrow('code needs a language')
    expect(() => { validateProbeArgs({ wait: true }, 10) }).toThrow('wait needs a language')
    expect(() => { validateProbeArgs({ language: 'go', wait: true }, 10) }).toThrow('wait needs a language')
    expect(() => { validateProbeArgs({ language: 'node', wait: true, code: '1' }, 10) }).toThrow('wait takes no code')
    expect(() => { validateProbeArgs({ language: 'node', wait: true, reset: true }, 10) }).toThrow('wait takes no code')
    expect(() => { validateProbeArgs({ language: 'node', wait: true }, 10) }).not.toThrow()
    expect(() => { validateProbeArgs({ language: 'node', code: '1', timeoutMs: 11 }, 10) }).toThrow('timeoutMs must be')
    expect(() => { validateProbeArgs({ language: 'node', code: '1', timeoutMs: 0.5 }, 10) }).toThrow('timeoutMs must be')
    expect(() => { validateProbeArgs({ language: 'node', code: '1', timeoutMs: 10 }, 10) }).not.toThrow()
    const s = await setup()
    expect(errorOf(await run(s, { language: 'node' }))).toContain('needs language and code')
    expect(errorOf(await s.ctx.tools.execute({ callId: ToolCallId('no-agent'), name: 'probe', arguments: { reset: true }, signal: new AbortController().signal }))).toContain('needs an agent session')
  })

  it('names the call on its card', async () => {
    const s = await setup()
    const card = (args: Record<string, unknown>): unknown => s.ctx.tools.get('probe')?.presentCall?.(args)
    expect(card({ language: 'node', code: '\n  items.length\n' })).toEqual({ card: 'generic', title: 'probe node: items.length', kind: 'execute' })
    expect(card({ reset: true })).toEqual({ card: 'generic', title: 'probe: reset', kind: 'execute' })
    expect(card({ language: 'node', wait: true })).toEqual({ card: 'generic', title: 'probe node: wait', kind: 'execute' })
    expect(card({ language: 'c' })).toEqual({ card: 'generic', title: 'probe c', kind: 'execute' })
    expect((card({ language: 'node', code: 'x'.repeat(80) }) as { title: string }).title).toBe(`probe node: ${'x'.repeat(59)}…`)
  })

  it('cuts long text, describes exits, finds build failures, and picks the Python name', () => {
    expect(cutMiddle('abcdef', 10)).toBe('abcdef')
    expect(cutMiddle('abcdefghij', 4)).toBe('ab\n[… output cut …]\nij')
    expect(describeExit({ exitCode: null, signal: 'SIGKILL' })).toBe('was stopped by SIGKILL')
    expect(describeExit(new Error('ENOENT'))).toBe('could not run: ENOENT')
    expect(compileFailure('ok')).toBeUndefined()
    expect(defaultPython('win32')).toBe('python')
    expect(defaultPython('linux')).toBe('python3')
    expect(formatOutcome('h', { kind: 'exited', stdout: '', stderr: '', exit: 'exited with code 1' }, 100, 1).status).toBe('exited')
  })
})

/** A handle without streams whose process ends the way a test says. */
function bareHandle(done: Promise<SubprocessOutcome>): SubprocessHandle {
  return { stdin: undefined, stdout: undefined, stderr: undefined, collected: {}, done, terminate: () => {}, waitForExit: async () => true }
}

class FailingRuntime extends SubprocessRuntime {
  async resolveExecutable(command: string): Promise<string> { return await Promise.resolve(command) }
  spawn(_spec: SubprocessSpawnSpec): SubprocessHandle { throw new Error('no such program') }
  async spawnTerminal(): Promise<SubprocessTerminalHandle> { return await Promise.reject(new Error('unused')) }
}

class RejectingRuntime extends SubprocessRuntime {
  async resolveExecutable(command: string): Promise<string> { return await Promise.resolve(command) }
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a provider may reject with anything
  spawn(_spec: SubprocessSpawnSpec): SubprocessHandle { return bareHandle(Promise.reject('gone')) }
  async spawnTerminal(): Promise<SubprocessTerminalHandle> { return await Promise.reject(new Error('unused')) }
}

describe('probe process edge cases', () => {
  it('reports a program that cannot start', async () => {
    const throwing = await setup({ subprocess: FailingRuntime })
    expect(errorOf(await run(throwing, { language: 'node', code: '1' }))).toContain('probe could not start node: Error: no such program')
    expect(errorOf(await run(throwing, { language: 'python', code: '1' }))).toContain(`probe could not start ${PYTHON}`)
    const rejecting = await setup({ subprocess: RejectingRuntime })
    const result = value(await run(rejecting, { language: 'python', code: '1' }))
    expect(result.text).toContain('The process could not run: gone')
  })

  it('refuses to collect when nothing is running', async () => {
    const idle = new ProbeProcess(bareHandle(new Promise(() => {})), 'danger-full-access', 100)
    await expect(idle.collect(10, new AbortController().signal)).rejects.toThrow('no code is running')
  })

  it('works on a handle without streams and with a stdin that errors', async () => {
    const outcome = Promise.withResolvers<SubprocessOutcome>()
    const bare = new ProbeProcess(bareHandle(outcome.promise), 'danger-full-access', 100)
    setTimeout(() => { outcome.resolve({ exitCode: 0, signal: null }) }, 20)
    expect(await bare.run('1', false, 5000, new AbortController().signal)).toEqual({ kind: 'exited', stdout: '', stderr: '', exit: 'exited with code 0' })
    expect(bare.exited).toBe(true)
    const failed = new ProbeProcess(bareHandle(Promise.reject(new Error('spawn ENOENT'))), 'danger-full-access', 100)
    expect(await failed.run('1', false, 5000, new AbortController().signal)).toMatchObject({ kind: 'exited', exit: 'could not run: spawn ENOENT' })
    const stdin = new PassThrough()
    const piped = new ProbeProcess({ ...bareHandle(new Promise(() => {})), stdin }, 'danger-full-access', 100)
    stdin.emit('error', new Error('EPIPE'))
    const controller = new AbortController()
    controller.abort(new Error('early'))
    await expect(piped.run('1', false, 5000, controller.signal)).rejects.toThrow('early')
  })
})
