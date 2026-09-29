import { createServer } from 'node:net'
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
import { parseLsof, parseNetstat } from '../src/index.ts'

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

describe('port output parsing', () => {
  it('reads listening pids from netstat output', () => {
    const out = [
      '  TCP    0.0.0.0:3080           0.0.0.0:0              LISTENING       4242',
      '  TCP    127.0.0.1:3080         127.0.0.1:5000         ESTABLISHED     77',
      '  TCP    [::]:8080              [::]:0                 LISTENING       99',
    ].join('\r\n')
    expect(parseNetstat(out, 3080)).toEqual([4242])
    expect(parseNetstat(out, 8080)).toEqual([99])
    expect(parseNetstat(out, 1)).toEqual([])
  })

  it('reads owners from lsof output', () => {
    expect(parseLsof('p123\ncnode\np456\ncpython')).toEqual([{ pid: 123, name: 'node' }, { pid: 456, name: 'python' }])
  })
})

describe('port tools', () => {
  it('names the process on a busy port, calls a free one free, and never stops the harness', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'extras-'))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    const ctx = await setup(dir)
    const server = createServer()
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => new Promise<void>(resolve => server.close(() => { resolve() })))
    const port = (server.address() as { port: number }).port

    const busy = JSON.stringify((await run(ctx, 'port_status', { port })).content)
    expect(busy).toContain(`pid ${String(process.pid)}`)

    const freed = JSON.stringify((await run(ctx, 'port_free', { port })).content)
    expect(freed).toContain('harness or its parent')
    expect(server.listening).toBe(true)

    await new Promise<void>(resolve => server.close(() => { resolve() }))
    expect(JSON.stringify((await run(ctx, 'port_status', { port })).content)).toContain('is free')
    expect((await run(ctx, 'port_status', { port: 0 })).isError).toBe(true)
  })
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
