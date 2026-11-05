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
