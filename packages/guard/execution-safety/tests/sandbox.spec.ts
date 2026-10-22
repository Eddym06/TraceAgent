/**
 * Execution-safety over the real confining filesystem: `standingPolicy` resolves the
 * session's policy the way the mutating tools do, and a transaction opened with that
 * policy restores under it. Without one the rollback falls back to the deployment
 * default and is denied for a workspace outside the deployment root.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { SandboxedFileSystem } from '@eddym06/traceagent-fs-sandbox'
import type { SandboxMode } from '@eddym06/traceagent-sandbox'
import SandboxPolicyService, { setSandboxMode } from '@eddym06/traceagent-sandbox-policy'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { assertWorkspaceOutsideTemp, outsideTempWorkspaceParent } from '../../../../scripts/snapshot-workspace-parent.ts'

let base: string
let deployRoot: string
let workspace: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async ({ onTestFinished }) => {
  // Outside the temp areas, which `workspace-write` always grants.
  base = await mkdtemp(join(outsideTempWorkspaceParent(), '.ta-safety-sandbox-'))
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

/** Mount the confining filesystem with the deployment default rooted at `deployRoot`. */
async function boot(): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: deployRoot })
  await ctx.plugin(SandboxedFileSystem, { cwd: deployRoot })
  await ctx.plugin(LocalSubprocessRuntime)
  fiber = await ctx.plugin(ExecutionSafety)
}

/** A session working in `cwd`, with an optional standing mode override. */
function session(cwd: string, mode?: SandboxMode): Session {
  const id = SessionId('ta-safety-sandbox')
  const created = Session.create(id, undefined, { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd })
  if (mode !== undefined) setSandboxMode(created, mode)
  return created
}

describe('ExecutionSafety.standingPolicy', () => {
  it('resolves the session mode rooted at the session workspace', async () => {
    await boot()

    await expect(ctx.executionSafety.standingPolicy(session(workspace, 'danger-full-access'))).resolves.toEqual({
      mode: 'danger-full-access',
      workspaceRoot: resolve(workspace),
      sessionId: 'ta-safety-sandbox',
    })
    await expect(ctx.executionSafety.standingPolicy(session(workspace))).resolves.toMatchObject({
      mode: 'workspace-write',
      workspaceRoot: resolve(workspace),
    })
  })

  it('resolves the deployment policy for a call that belongs to no session', async () => {
    await boot()

    await expect(ctx.executionSafety.standingPolicy()).resolves.toEqual({
      mode: 'workspace-write',
      workspaceRoot: resolve(deployRoot),
    })
  })

  it('roots the policy at the isolated branch view of the session', async () => {
    await boot()
    const physicalRoot = join(base, 'isolated')
    ctx.provide('workspaceBranchViews', {
      get: async (id: string) => ({ branchId: id, sessionId: id, logicalRoot: workspace, physicalRoot }),
    } as never)

    await expect(ctx.executionSafety.standingPolicy(session(workspace))).resolves.toMatchObject({
      mode: 'workspace-write',
      workspaceRoot: physicalRoot,
    })
  })

  it('returns nothing when the mounted filesystem does not confine', async () => {
    ctx = new Context()
    await ctx.plugin(LocalFileSystem, { cwd: workspace })
    await ctx.plugin(LocalSubprocessRuntime)
    fiber = await ctx.plugin(ExecutionSafety)

    await expect(ctx.executionSafety.standingPolicy(session(workspace))).resolves.toBeUndefined()
  })

  it('fails loudly when the filesystem confines but no sandbox policy is mounted', async () => {
    // The confining backend injects `sandboxPolicy`, so it never mounts without one; a
    // custom backend that reports a mode without the service is the case guarded here.
    ctx = new Context()
    class ReportingFileSystem extends LocalFileSystem {
      override get sandboxMode(): SandboxMode {
        return 'workspace-write'
      }
    }
    await ctx.plugin(ReportingFileSystem, { cwd: workspace })
    await ctx.plugin(LocalSubprocessRuntime)
    fiber = await ctx.plugin(ExecutionSafety)

    await expect(ctx.executionSafety.standingPolicy(session(workspace))).rejects.toThrow(/ctx\.sandboxPolicy is missing/)
  })
})

describe('transactions under a confining filesystem', () => {
  it('restores a workspace outside the deployment root when given the standing policy', async () => {
    await boot()
    const active = session(workspace, 'danger-full-access')
    const file = join(workspace, 'kept.txt')
    const created = join(workspace, 'created.txt')
    await writeFile(file, 'before\n')
    const sandboxPolicy = await ctx.executionSafety.standingPolicy(active)

    const transaction = await ctx.executionSafety.begin(
      [await ctx.fs.resolve(file), await ctx.fs.resolve(created)],
      { ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
    )
    await writeFile(file, 'broken\n')
    await writeFile(created, 'partial\n')
    const outcome = await transaction.rollback()

    expect(outcome).toMatchObject({ state: 'rolled_back', restored: 1, removed: 1, failures: [] })
    await expect(readFile(file, 'utf8')).resolves.toBe('before\n')
    await expect(readFile(created, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports the denial for a workspace outside the deployment root without a policy', async () => {
    await boot()
    const file = join(workspace, 'kept.txt')
    await writeFile(file, 'before\n')

    const transaction = await ctx.executionSafety.begin([await ctx.fs.resolve(file)])
    await writeFile(file, 'broken\n')
    const outcome = await transaction.rollback()

    expect(outcome.state).toBe('rollback_failed')
    expect(outcome.failures[0]?.reason).toContain('file access denied under workspace-write mode')
  })

  it('keeps denying a path outside the policy workspace root in workspace-write', async () => {
    await boot()
    const active = session(workspace, 'workspace-write')
    const outside = join(deployRoot, 'outside.txt')
    await writeFile(outside, 'before\n')
    const sandboxPolicy = await ctx.executionSafety.standingPolicy(active)

    const transaction = await ctx.executionSafety.begin(
      [await ctx.fs.resolve(outside)],
      { ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
    )
    await writeFile(outside, 'broken\n')
    const outcome = await transaction.rollback()

    expect(outcome.state).toBe('rollback_failed')
    expect(outcome.failures[0]?.reason).toContain('file access denied under workspace-write mode')
    await expect(readFile(outside, 'utf8')).resolves.toBe('broken\n')
  })
})
