import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as Extras from '../src/index.ts'

const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const fn of cleanup.splice(0)) await fn() })

async function setup(cwd: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(Extras)
  return ctx
}

const run = (ctx: Context, name: string, args: Record<string, unknown>) => ctx.tools.execute({
  callId: ToolCallId(`x-${name}`), name, arguments: args, signal: new AbortController().signal,
})

describe('read_document', () => {
  it('refuses a path outside the workspace and a missing file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'extras-'))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    await writeFile(join(dir, 'a.txt'), 'hello')
    const ctx = await setup(dir)
    expect((await run(ctx, 'read_document', { path: '../outside.pdf' })).isError).toBe(true)
    expect((await run(ctx, 'read_document', { path: 'nope.pdf' })).isError).toBe(true)
  })
})

describe('native traces', () => {
  it('prepares a strace command for a program that is not node or python and reads its log', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'extras-trace-'))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    vi.stubEnv('TA_HOME', join(dir, 'home'))
    cleanup.push(() => { vi.unstubAllEnvs() })
    const ctx = await setup(dir)
    const prepared = await run(ctx, 'trace_prepare', { command: './server --port 8080' })
    const text = prepared.content.map(block => (block as { text?: string }).text ?? '').join('')
    expect(text).toContain('native-runner.sh')
    expect(text).toContain('under strace, which must be installed on the Linux machine that runs it')
    const id = /trace_report with id "([a-z0-9]+)"/.exec(text)![1]!
    const missing = await run(ctx, 'trace_report', { id })
    expect(missing.isError).toBe(true)
    await mkdir(join(dir, '.ta', 'trace'), { recursive: true })
    await writeFile(join(dir, '.ta', 'trace', `${id}.strace`), '9 1.0 execve("./server", ["./server", "--port", "8080"], 0x1) = 0 <0.1>\n9 1.2 +++ exited with 0 +++\n')
    const report = await run(ctx, 'trace_report', { id, top: 5 })
    expect(report.content.map(block => (block as { text?: string }).text ?? '').join('')).toContain('native run of "./server --port 8080" exited with code 0 in 200 ms.')
  })
})
