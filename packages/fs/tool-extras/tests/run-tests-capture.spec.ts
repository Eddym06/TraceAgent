/**
 * `run_tests` when the captured command misbehaves: a non-zero exit without a failing test, a run
 * that used its whole time budget, and a call that names no directory. `capture` is replaced so
 * the exit status and clock are exact; real runs live in run-tests.spec.ts.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
import type { Captured } from '../src/capture.ts'

const captured = vi.hoisted(() => ({ run: undefined as undefined | ((argv: string[], timeoutMs: number, cwd?: string) => Captured) }))

vi.mock('../src/capture.ts', () => ({
  capture: async (_ctx: unknown, _exec: unknown, argv: string[], timeoutMs: number, cwd?: string): Promise<Captured> => {
    return (captured.run as NonNullable<typeof captured.run>)(argv, timeoutMs, cwd)
  },
}))

const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => {
  vi.useRealTimers()
  captured.run = undefined
  for (const fn of cleanup.splice(0)) await fn()
})

async function project(): Promise<{ dir: string; ctx: Context }> {
  const dir = await mkdtemp(join(tmpdir(), 'ta-run-tests-capture-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'package.json'), '{"name":"p"}')
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: dir })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(Extras)
  return { dir, ctx }
}

async function runTests(ctx: Context, args: Record<string, unknown>, cwd?: string): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId('run-tests-capture'),
    name: 'run_tests',
    arguments: args,
    signal: new AbortController().signal,
    ...cwd === undefined ? {} : { agent: { session: { header: { cwd } } } as never },
  })
  return { isError: result.isError, text: result.content.map(block => ('text' in block ? block.text : '')).join('') }
}

const passingTap = 'TAP version 13\nok 1 - fine\n1..1\n# tests 1\n# pass 1\n# fail 0\n# skipped 0\n'

describe('run_tests with a replaced capture', () => {
  it('shows the end of the output when the run exits non-zero without a failing test', async () => {
    const { dir, ctx } = await project()
    captured.run = () => ({ exitCode: 3, stdout: passingTap, stderr: 'segfault in worker', missing: false })

    const result = await runTests(ctx, { directory: dir })

    expect(result.text).toContain('All tests passed (node): 1 passed')
    expect(result.text).toContain('The run exited with code 3')
    expect(result.text).toContain('segfault in worker')
  })

  it('refuses a run that used its whole time budget', async () => {
    const { dir, ctx } = await project()
    vi.useFakeTimers({ toFake: ['Date'] })
    captured.run = (_argv, timeoutMs) => {
      vi.setSystemTime(Date.now() + timeoutMs)
      return { exitCode: null, stdout: '', stderr: '', missing: false }
    }

    const result = await runTests(ctx, { directory: dir, timeout_seconds: 5 })

    expect(result.text).toContain('stopped after 5s without finishing')
  })

  it('runs in the calling session workspace when no directory is named', async () => {
    const { dir, ctx } = await project()
    let seen: string | undefined
    captured.run = (_argv, _timeoutMs, cwd) => {
      seen = cwd
      return { exitCode: 0, stdout: passingTap, stderr: '', missing: false }
    }

    const result = await runTests(ctx, {}, dir)

    expect(seen).toBe(dir)
    expect(result.text).toContain('All tests passed (node)')
  })
})
