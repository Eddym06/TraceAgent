import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import { AgentMemoryStore, MAX_ENTRIES_PER_SCOPE } from '@eddym06/traceagent-agent-memory'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import WorkspaceRegistry from '@eddym06/traceagent-workspace'
import type { SessionPersistenceSnapshot } from '@eddym06/traceagent-session-persistence'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import AgentMemoryManagerGateway from '../src/index.ts'

const contexts: Context[] = []
const directories: string[] = []

/**
 * A refused write: `ok: false` with a message the caller reads.
 * @returns the expected object, its message matched by type rather than by text.
 */
function refusedWrite(): Record<string, unknown> {
  return { ok: false, error: expect.any(String) }
}

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function makeDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `agent-memory-manager-${name}-`))
  directories.push(dir)
  return dir
}

/** Boot the real storage/domain composition backing both `ctx.agentMemory` and `ctx.workspaceRegistry`. */
async function harness() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(new MemoryMediaPool()))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  ctx.provide('sessionPersistence', {
    list: async (): Promise<SessionPersistenceSnapshot[]> => [],
    open: () => { throw new Error('not needed by this test') },
    stat: async () => undefined,
  } as never)
  await ctx.plugin(AgentMemoryStore)
  await ctx.plugin(WorkspaceRegistry)
  await ctx.plugin(AgentMemoryManagerGateway)
  return { ctx, gateway: ctx.get('agentMemoryManager') as AgentMemoryManagerGateway }
}

describe('AgentMemoryManagerGateway', () => {
  it('publishes its methods under the agentMemoryManager namespace', async () => {
    const { gateway } = await harness()
    expect(gateway.typertRemote).toMatchObject({ serviceKey: 'agentMemoryManager', namespace: 'agentMemoryManager' })
    expect(remoteMethods(gateway).map(entry => entry.method).sort())
      .toEqual(['forgetEntry', 'getProfile', 'listEntries', 'listWorkspaces', 'rememberEntry', 'setProfileEnabled', 'setProfileTrait'])
  })

  it('reads, corrects and switches the user profile', async () => {
    const { gateway } = await harness()
    expect(await gateway.getProfile()).toMatchObject({ enabled: true, traits: [] })
    await gateway.setProfileTrait({ dimension: 'shoe_size', value: '38' })
    const corrected = await gateway.setProfileTrait({ dimension: 'name', value: 'Ana' })
    expect(corrected.traits.map(trait => trait.value)).toEqual(['Ana'])
    expect((await gateway.setProfileEnabled({ enabled: false })).enabled).toBe(false)
  })

  it('lists workspaces in registry order with just id and title', async () => {
    const { ctx, gateway } = await harness()
    const dirA = await makeDir('a')
    const dirB = await makeDir('b')
    const a = await ctx.workspaceRegistry.create(dirA, 'Alpha')
    const b = await ctx.workspaceRegistry.create(dirB, 'Beta')
    expect(await gateway.listWorkspaces()).toEqual([
      { id: b.id, title: 'Beta' },
      { id: a.id, title: 'Alpha' },
    ])
  })

  it('lists, remembers, overwrites, and forgets entries scoped to the exact workspace path', async () => {
    const { ctx, gateway } = await harness()
    const dirA = await makeDir('a')
    const dirB = await makeDir('b')
    const a = await ctx.workspaceRegistry.create(dirA)
    const b = await ctx.workspaceRegistry.create(dirB)

    expect(await gateway.listEntries({ workspaceId: a.id })).toEqual([])

    const created = await gateway.rememberEntry({ workspaceId: a.id, text: '  remembered note  ' })
    expect(created.ok).toBe(true)
    if (!created.ok) throw new Error('expected success')
    expect(created.entry.text).toBe('remembered note')

    expect(await gateway.listEntries({ workspaceId: a.id })).toEqual([created.entry])
    expect(await gateway.listEntries({ workspaceId: b.id })).toEqual([])

    const updated = await gateway.rememberEntry({ workspaceId: a.id, text: 'revised', id: created.entry.id })
    expect(updated.ok).toBe(true)
    if (!updated.ok) throw new Error('expected success')
    expect(updated.entry.id).toBe(created.entry.id)
    expect(updated.entry.text).toBe('revised')

    expect(await gateway.forgetEntry({ workspaceId: a.id, id: created.entry.id })).toEqual({ deleted: true })
    expect(await gateway.listEntries({ workspaceId: a.id })).toEqual([])
  })

  it('reports a stable failure for invalid text without throwing', async () => {
    const { ctx, gateway } = await harness()
    const workspace = await ctx.workspaceRegistry.create(await makeDir('invalid'))
    expect(await gateway.rememberEntry({ workspaceId: workspace.id, text: '   ' }))
      .toEqual(refusedWrite())
  })

  it('reports a stable failure once a workspace is at capacity', async () => {
    const { ctx, gateway } = await harness()
    const workspace = await ctx.workspaceRegistry.create(await makeDir('full'))
    for (let index = 0; index < MAX_ENTRIES_PER_SCOPE; index += 1) {
      const result = await gateway.rememberEntry({ workspaceId: workspace.id, text: `entry ${String(index)}` })
      expect(result.ok).toBe(true)
    }
    expect(await gateway.rememberEntry({ workspaceId: workspace.id, text: 'one more' }))
      .toEqual(refusedWrite())
  })

  it('reports a stable failure when overwriting an id from a different workspace', async () => {
    const { ctx, gateway } = await harness()
    const a = await ctx.workspaceRegistry.create(await makeDir('owner'))
    const b = await ctx.workspaceRegistry.create(await makeDir('other'))
    const created = await gateway.rememberEntry({ workspaceId: a.id, text: 'note' })
    if (!created.ok) throw new Error('expected success')
    expect(await gateway.rememberEntry({ workspaceId: b.id, text: 'x', id: created.entry.id }))
      .toEqual(refusedWrite())
  })

  it('re-throws an unexpected store failure instead of swallowing it', async () => {
    const { ctx, gateway } = await harness()
    const workspace = await ctx.workspaceRegistry.create(await makeDir('unexpected'))
    const spy = vi.spyOn(AgentMemoryStore.prototype, 'remember').mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(gateway.rememberEntry({ workspaceId: workspace.id, text: 'x' })).rejects.toThrow('disk unavailable')
    spy.mockRestore()
  })

  it('forgetting an unknown id in a real workspace is a no-op', async () => {
    const { ctx, gateway } = await harness()
    const workspace = await ctx.workspaceRegistry.create(await makeDir('forget'))
    expect(await gateway.forgetEntry({ workspaceId: workspace.id, id: 'does-not-exist' })).toEqual({ deleted: false })
  })

  it.each([
    ['listEntries', (gateway: AgentMemoryManagerGateway, id: string) => gateway.listEntries({ workspaceId: id })],
    ['rememberEntry', (gateway: AgentMemoryManagerGateway, id: string) => gateway.rememberEntry({ workspaceId: id, text: 'x' })],
    ['forgetEntry', (gateway: AgentMemoryManagerGateway, id: string) => gateway.forgetEntry({ workspaceId: id, id: 'x' })],
  ] as const)('%s refuses an unknown workspaceId with workspace/not-found', async (_name, call) => {
    const { gateway } = await harness()
    await expect(call(gateway, 'does-not-exist')).rejects.toMatchObject({ code: 'workspace/not-found' })
  })
})
