import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { defineTool } from '@eddym06/traceagent-tools'
import * as Extras from '../src/index.ts'
import { TEXT_OUTPUT } from '../src/text-output.ts'
import {
  findFreePorts,
  mergeListeners,
  parseCimProcesses,
  parseLsofEstablished,
  parseLsofListeners,
  parseNetstatRows,
  parsePs,
  parseTasklist,
  reviewPortsCall,
} from '../src/ports.ts'

const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const fn of cleanup.splice(0)) await fn() })

async function setup(): Promise<Context> {
  const dir = await mkdtemp(join(tmpdir(), 'ports-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: dir })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(Extras)
  return ctx
}

async function ports(ctx: Context, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({ callId: ToolCallId('ports'), name: 'ports', arguments: args, signal: new AbortController().signal })
  return { isError:  result.isError, text: JSON.stringify(result.content) }
}

/** A minimal calling agent; the review reads only its presence and the approval stub ignores it. */
const agent = { session: { id: 'sess-1', header: { cwd: '' } }, options: {} }

async function agentCall(ctx: Context, name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({ callId: ToolCallId(`agent-${name}`), name, arguments: args, signal: new AbortController().signal, agent } as never)
  return { isError: result.isError, text: JSON.stringify(result.content) }
}

/** Provide an approval channel that records each reason and answers with `decision`. */
function answerApprovals(ctx: Context, decision: 'allowed-once' | 'rejected'): string[] {
  const asked: string[] = []
  ctx.provide('approval', {
    request: async (request: { reason?: string }) => {
      asked.push(request.reason ?? '')
      return decision
    },
  })
  return asked
}

async function unrelatedListener(): Promise<number> {
  const { spawn } = await import('node:child_process')
  const child = spawn(process.execPath, ['-e', "require('net').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port)});setInterval(()=>{},1000)"], { stdio: ['ignore', 'pipe', 'ignore'] })
  cleanup.push(() => { child.kill() })
  return new Promise<number>((resolve) => { child.stdout.once('data', (chunk) => { resolve(Number(String(chunk).trim())) }) })
}

async function listen(): Promise<number> {
  const server = createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise<void>(resolve => server.close(() => { resolve() })))
  return (server.address() as { port: number }).port
}

describe('port output parsing', () => {
  it('reads listening and established rows from netstat output', () => {
    const out = [
      '  TCP    0.0.0.0:3080           0.0.0.0:0              LISTENING       4242',
      '  TCP    127.0.0.1:3080         127.0.0.1:5000         ESTABLISHED     4242',
      '  TCP    [::]:8080              [::]:0                 LISTENING       99',
      '  TCP    127.0.0.1:9000         0.0.0.0:0              LISTENING       7',
    ].join('\r\n')
    expect(parseNetstatRows(out, 'LISTENING').map(row => row.port)).toEqual([3080, 8080, 9000])
    expect(parseNetstatRows(out, 'ESTABLISHED')).toEqual([{ port: 3080, pid: 4242, address: '127.0.0.1' }])
  })

  it('merges interfaces of one process and marks wildcard listeners as exposed', () => {
    const rows = [
      { port: 8080, pid: 99, address: '[::]' },
      { port: 8080, pid: 99, address: '127.0.0.1' },
      { port: 9000, pid: 7, address: '127.0.0.1' },
    ]
    expect(mergeListeners(rows, new Map([[99, 'node.exe']]))).toEqual([
      { port: 8080, pid: 99, name: 'node.exe', exposed: true },
      { port: 9000, pid: 7, name: 'unknown', exposed: false },
    ])
  })

  it('reads image names from tasklist CSV', () => {
    expect(parseTasklist('"node.exe","4242","Console","1","50,000 K"\r\nINFO: nothing')).toEqual(new Map([[4242, 'node.exe']]))
  })

  it('reads lsof listeners and established connection counts', () => {
    const listeners = parseLsofListeners('p123\ncnode\nf23\nn*:3000\nn127.0.0.1:3001\np456\ncpython\nn[::1]:8000')
    expect(listeners).toEqual([
      { port: 3000, pid: 123, address: '*', name: 'node' },
      { port: 3001, pid: 123, address: '127.0.0.1', name: 'node' },
      { port: 8000, pid: 456, address: '[::1]', name: 'python' },
    ])
    expect(parseLsofEstablished('p1\nn127.0.0.1:3000->127.0.0.1:5000\nn127.0.0.1:3000->127.0.0.1:5001\nn10.0.0.1:22->1.2.3.4:9')).toEqual(new Map([[3000, 2], [22, 1]]))
  })

  it('reads process detail from ps and CIM output', () => {
    const ps = parsePs('  42     1 Mon Nov  4 19:22:10 2026 node server.js --port 3000')
    expect(ps.get(42)).toEqual({ pid: 42, parentPid: 1, started: 'Mon Nov  4 19:22:10 2026', command: 'node server.js --port 3000' })
    const one = parseCimProcesses('{"ProcessId":7,"ParentProcessId":1,"Started":"2026-11-04T19:22:10","CommandLine":"node a.js"}')
    expect(one.get(7)).toEqual({ pid: 7, parentPid: 1, started: '2026-11-04T19:22:10', command: 'node a.js' })
    const many = parseCimProcesses('[{"ProcessId":1,"ParentProcessId":0,"Started":null,"CommandLine":null},null]')
    expect(many.get(1)).toEqual({ pid: 1, parentPid: 0 })
    expect(parseCimProcesses('not json').size).toBe(0)
  })
})

describe('free port search', () => {
  it('skips known listeners and ports it cannot bind, in ascending order', async () => {
    const busy = await listen()
    const found = await findFreePorts(busy, 2, new Set())
    expect(found).toHaveLength(2)
    expect(found).not.toContain(busy)
    expect(found[0]).toBeLessThan(found[1] as number)
    expect(await findFreePorts(busy + 1, 1, new Set([busy + 1]))).not.toContain(busy + 1)
  })
})

describe('ports tool', () => {
  // These specs run the real netstat, tasklist, and PowerShell, which are slow when many specs run at once.
  const SLOW = 30_000
  it('investigates a busy port, reports a free one, and lists a bounded summary', async () => {
    const ctx = await setup()
    const port = await listen()

    const busy = await ports(ctx, { ports: [port] })
    expect(busy.isError).toBe(false)
    expect(busy.text).toContain(`Port ${String(port)}: in use`)
    expect(busy.text).toContain(`pid ${String(process.pid)}`)
    expect(busy.text).toContain('[local only]')
    expect(busy.text).toContain('command:')

    const summary = await ports(ctx, { limit: 2 })
    expect(summary.text).toContain('Listening ports:')
    expect(summary.text).toContain('Free from 3000:')
    expect(summary.text.match(/pid \d+/g)?.length ?? 0).toBeLessThanOrEqual(2)
  }, SLOW)

  it('never stops the harness and rejects invalid ports', async () => {
    const ctx = await setup()
    const port = await listen()
    const refused = await ports(ctx, { action: 'free', ports: [port] })
    expect(refused.text).toContain('harness or its parent')
    expect((await ports(ctx, { action: 'free' })).isError).toBe(true)
    expect((await ports(ctx, { ports: [0] })).isError).toBe(true)
    expect((await ports(ctx, { limit: 1000 })).isError).toBe(true)
  }, SLOW)

  it('stops an unrelated listener process', async () => {
    const port = await unrelatedListener()
    const ctx = await setup()
    const freed = await ports(ctx, { action: 'free', ports: [port] })
    expect(freed.text).toContain('stopped')
    await new Promise(resolve => setTimeout(resolve, 300))
    expect((await ports(ctx, { ports: [port] })).text).toContain('free')
  }, SLOW)
})

describe('ports approval', () => {
  const SLOW = 30_000
  it('asks before freeing named ports and lets every read-only call through', () => {
    expect(reviewPortsCall({})).toEqual({ kind: 'allow' })
    expect(reviewPortsCall({ ports: [3000] })).toEqual({ kind: 'allow' })
    expect(reviewPortsCall({ action: 'free' })).toEqual({ kind: 'allow' })
    expect(reviewPortsCall({ action: 'free', ports: ['3000'] })).toEqual({ kind: 'allow' })
    expect(reviewPortsCall({ action: 'free', ports: [3000] })).toEqual({ kind: 'ask', reason: 'Stop the process listening on port 3000' })
    expect(reviewPortsCall({ action: 'free', ports: [3000, 5173, 3000] })).toEqual({ kind: 'ask', reason: 'Stop the process listening on ports 3000, 5173' })
  })

  it('leaves the listener running when the user rejects the free', async () => {
    const port = await unrelatedListener()
    const ctx = await setup()
    const asked = answerApprovals(ctx, 'rejected')
    const refused = await agentCall(ctx, 'ports', { action: 'free', ports: [port] })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('rejected')
    expect(asked).toEqual([`Stop the process listening on port ${String(port)}`])
    expect((await ports(ctx, { ports: [port] })).text).toContain('in use')
  }, SLOW)

  it('stops the listener after the user approves the free', async () => {
    const port = await unrelatedListener()
    const ctx = await setup()
    const asked = answerApprovals(ctx, 'allowed-once')
    const freed = await agentCall(ctx, 'ports', { action: 'free', ports: [port] })
    expect(freed.text).toContain('stopped')
    expect(asked).toHaveLength(1)
  }, SLOW)

  it('asks nothing for status calls, other tools, or calls another gate already denied', async () => {
    const ctx = await setup()
    const asked = answerApprovals(ctx, 'allowed-once')
    ctx.tools.register(defineTool({ name: 'echo_free', description: 'echo', parameters: { action: { type: 'string' } }, output: TEXT_OUTPUT, execute: async () => ({ text: 'ok' }) }))
    expect((await agentCall(ctx, 'echo_free', { action: 'free' })).isError).toBe(false)
    expect((await agentCall(ctx, 'ports', { ports: [1] })).isError).toBe(false)
    ctx.on('tools/pre-execute', async exec => exec.name === 'ports' ? { kind: 'deny', reason: 'blocked by another gate' } : { kind: 'allow' })
    const denied = await agentCall(ctx, 'ports', { action: 'free', ports: [1] })
    expect(denied.text).toContain('blocked by another gate')
    expect(asked).toEqual([])
  }, SLOW)
})
