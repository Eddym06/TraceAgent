import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import SessionStore from '@eddym06/traceagent-session'
import { afterEach, describe, expect, it } from 'vitest'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { createSessionTestRemote } from './test-remote.ts'

const temporaryPaths: string[] = []

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, {
    recursive: true, force: true, maxRetries: 10, retryDelay: 50,
  })))
})

async function remoteFor(ctx: Context) {
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  return createSessionTestRemote(ctx, {
    defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/default',
  })
}

describe('checkpoint usage remote', () => {
  it('reports unavailable when the checkpoint policy is absent', async () => {
    const remote = await remoteFor(new Context())
    await expect(remote.checkpointUsage()).resolves.toEqual({
      ok: true, value: { available: false, blobs: 0, manifests: 0, bytesTotal: 0 },
    })
    await expect(remote.workspaceMergePreview({ childSessionId: 'child' as never })).resolves.toMatchObject({
      ok: false, error: { code: 'session/merge-unavailable' },
    })
  })

  it('reports the local store counts without changing them', async () => {
    const ctx = new Context()
    ctx.provide('workspaceCheckpointStore' as never, {
      usage: async () => ({ blobs: 2, manifests: 3, bytesTotal: 128 }),
    } as never)
    const remote = await remoteFor(ctx)
    await expect(remote.checkpointUsage()).resolves.toEqual({
      ok: true, value: { available: true, blobs: 2, manifests: 3, bytesTotal: 128 },
    })
  })

  it('computes a checkpoint diff only for manifests owned by the requested session', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'ta-session-diff-'))
    temporaryPaths.push(parent)
    const root = join(parent, 'workspace')
    await mkdir(root)
    const file = join(root, 'app.txt')
    await writeFile(file, 'before\n')
    const store = await createCheckpointStore({ storePath: join(parent, 'store') })
    const base = await store.capture({ roots: [root], branchId: 'session-1', sessionId: 'session-1' })
    await writeFile(file, 'after\n')
    const head = await store.capture({ roots: [root], branchId: 'session-1', sessionId: 'session-1' })
    const other = await store.capture({ roots: [root], branchId: 'session-2', sessionId: 'session-2' })
    const ctx = new Context()
    ctx.provide('workspaceCheckpointStore' as never, store as never)
    const remote = await remoteFor(ctx)
    await expect(remote.checkpointDiff({
      sessionId: 'session-1' as never, baseManifestId: base.id, headManifestId: head.id,
    })).resolves.toEqual({
      ok: true,
      value: {
        entries: [{ rootIndex: 0, path: 'app.txt', status: 'modified', linesAdded: 1, linesRemoved: 1 }],
        totalLinesAdded: 1,
        totalLinesRemoved: 1,
      },
    })
    await expect(remote.checkpointDiff({
      sessionId: 'session-1' as never, baseManifestId: base.id, headManifestId: other.id,
    })).resolves.toMatchObject({ ok: false, error: { code: 'session/fork-unavailable' } })
  })
})
