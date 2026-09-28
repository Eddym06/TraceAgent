import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import SessionStore from '@eddym06/traceagent-session'
import { describe, expect, it } from 'vitest'
import { createSessionTestRemote } from './test-remote.ts'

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
})
