/**
 * The validated-mutation rollback under the real confining filesystem: a `write` whose
 * configured check fails is restored through a transaction that carries the policy the
 * write was stamped with, so a session workspace outside the deployment root restores
 * instead of being denied by the deployment fallback.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import EditValidation from '@eddym06/traceagent-edit-validation'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import { FsTargetKey } from '@eddym06/traceagent-fs'
import { SandboxedFileSystem } from '@eddym06/traceagent-fs-sandbox'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { SandboxExecutionPolicy, SandboxMode } from '@eddym06/traceagent-sandbox'
import SandboxPolicyService, { setSandboxMode } from '@eddym06/traceagent-sandbox-policy'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { assertWorkspaceOutsideTemp, outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'
import * as ToolFs from '../src/index.ts'
import { runMutation } from '../src/mutation.ts'

let base: string
let deployRoot: string
let workspace: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async ({ onTestFinished }) => {
  // Outside the temp areas, which `workspace-write` always grants.
  base = await mkdtemp(join(outsideTempWorkspaceParent(), '.ta-fs-mutation-'))
  assertWorkspaceOutsideTemp(base)
  deployRoot = join(base, 'server')
  workspace = join(base, 'workspace')
  await mkdir(deployRoot)
  await mkdir(workspace)
  onTestFinished(async () => {
    await fiber.dispose()
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
})

/** Mount the confining filesystem, tool-fs, and a check that rejects every mutation. */
async function boot(): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: deployRoot })
  await ctx.plugin(SandboxedFileSystem, { cwd: deployRoot })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety, { root: workspace })
  await ctx.plugin(EditValidation, { commands: [{ name: 'reject', argv: [process.execPath, '-e', 'process.exit(1)'] }] })
  fiber = await ctx.plugin(ToolFs)
}

/** A session working in `cwd`, with an optional standing mode override. */
function session(cwd: string, mode?: SandboxMode): Session {
  const id = SessionId('ta-fs-mutation')
  const created = Session.create(id, undefined, { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd })
  if (mode !== undefined) setSandboxMode(created, mode)
  return created
}

describe('write whose check fails under a confining filesystem', () => {
  for (const mode of ['danger-full-access', 'workspace-write'] as const) {
    it(`restores a workspace outside the deployment root in ${mode}`, async () => {
      await boot()
      const active = session(workspace, mode)
      const file = join(workspace, 'kept.txt')
      await writeFile(file, 'before\n')

      const result = await ctx.tools.execute({
        callId: ToolCallId(`fs-mutation-${mode}`),
        name: 'write',
        arguments: { file_path: 'kept.txt', content: 'after\n' },
        signal: new AbortController().signal,
        agent: { id: active.id, session: active } as never,
      })

      expect(result.isError).toBe(true)
      expect(JSON.stringify(result.content)).toContain('validation failed')
      expect(JSON.stringify(result.content)).not.toContain('could not restore')
      await expect(readFile(file, 'utf8')).resolves.toBe('before\n')
    })
  }
})

describe('runMutation sandbox policy', () => {
  const target = { targetKey: FsTargetKey('target'), displayPath: '/workspace/file.txt' }
  const sandboxPolicy: SandboxExecutionPolicy = { mode: 'workspace-write', workspaceRoot: '/workspace' }

  it('opens the transaction under the policy the mutation is stamped with', async () => {
    const context = new Context()
    const begin = vi.fn(async () => ({ commit: vi.fn(), rollback: vi.fn(async () => ({ failures: [] })) }))
    context.provide('executionSafety', { begin } as never)
    context.provide('editValidation', { commands: [{ name: 'lint' }], verify: vi.fn(async () => ({ ok: true as const })) } as never)
    const signal = new AbortController().signal

    await runMutation(context, { signal }, target, async () => ({ value: 1 }), sandboxPolicy)

    expect(begin).toHaveBeenCalledWith([target], { signal, sandboxPolicy })
  })
})
