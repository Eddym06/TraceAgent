import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { workspaceTarget } from '../src/index.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

/** The execution fields `workspaceTarget` reads: the calling session and its cancellation. */
function execFor(sessionId: string, cwd: string): ToolExecution {
  return {
    callId: 'call',
    rootCallId: 'call',
    name: 'ast_search',
    arguments: {},
    signal: new AbortController().signal,
    token: 'token',
    agent: { session: { id: sessionId, header: { cwd } } },
  } as unknown as ToolExecution
}

describe('workspaceTarget', () => {
  it('bounds the search by the session branch view instead of the logical cwd', async () => {
    const logical = await tempRoot('dsh-ast-branch-logical-')
    const physical = await tempRoot('dsh-ast-branch-physical-')
    const ctx = new Context()
    await ctx.plugin(LocalFileSystem, { cwd: logical })
    ctx.provide('workspaceBranchViews', {
      get: async (id: string) => id === 'branch-session'
        ? { branchId: id, sessionId: id, logicalRoot: logical, physicalRoot: physical }
        : undefined,
    } as never)

    const root = await workspaceTarget(ctx, execFor('branch-session', logical))

    expect(ctx.fs.contains(root, await ctx.fs.resolve(join(physical, 'inside.ts')))).toBe(true)
    expect(ctx.fs.contains(root, await ctx.fs.resolve(join(logical, 'outside.ts')))).toBe(false)
  })

  it('falls back to the logical cwd when the session has no branch view', async () => {
    const logical = await tempRoot('dsh-ast-branch-logical-')
    const ctx = new Context()
    await ctx.plugin(LocalFileSystem, { cwd: logical })

    const root = await workspaceTarget(ctx, execFor('plain-session', logical))

    expect(ctx.fs.contains(root, await ctx.fs.resolve(join(logical, 'inside.ts')))).toBe(true)
  })
})
