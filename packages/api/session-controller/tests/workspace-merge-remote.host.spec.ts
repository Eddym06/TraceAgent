import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import { createBranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { createSessionTestRemote } from './test-remote.ts'

it('offers preview, model proposals and approved apply through the Session Remote', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ta-merge-remote-'))
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(AgentRegistry)
    const logical = join(home, 'logical')
    await mkdir(logical)
    await writeFile(join(logical, 'file.txt'), 'base\n')
    const store = await createCheckpointStore({ storePath: join(home, 'checkpoints') })
    const views = createBranchViewRegistry({ viewsRoot: join(home, 'views'), store })
    ctx.provide('workspaceCheckpointStore', store)
    ctx.provide('workspaceBranchViews', views)
    ctx.provide('llm', {
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: 'combined\n' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
      listProviders: () => [{ id: 'test', name: 'test' }],
    } as never)
    const parentId = SessionId('parent')
    const childId = SessionId('child')
    ctx.sessions.create(parentId, { meta: { cwd: logical } })
    ctx.sessions.create(childId, { meta: { cwd: logical, parentSession: parentId } })
    const parent = await views.create({ branchId: parentId, sessionId: parentId, logicalRoot: logical })
    const base = await store.capture({ roots: [parent.physicalRoot], branchId: parentId, sessionId: parentId })
    const child = await views.create({ branchId: childId, sessionId: childId, logicalRoot: logical, manifestId: base.id })
    await writeFile(join(parent.physicalRoot, 'file.txt'), 'dest\n')
    await writeFile(join(child.physicalRoot, 'file.txt'), 'incoming\n')
    const remote = createSessionTestRemote(ctx, {
      defaultModelSelection: () => ({ provider: 'test', model: 'test' }), cwd: logical,
    })
    const preview = await remote.workspaceMergePreview({ childSessionId: childId })
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw preview.error
    expect(preview.value.plan.conflicts).toHaveLength(1)
    const proposed = await remote.workspaceMergePropose({
      childSessionId: childId, plan: preview.value.plan, context: 'merge both',
    })
    expect(proposed.ok).toBe(true)
    if (!proposed.ok) throw proposed.error
    expect(proposed.value.proposals[0]?.mergedText).toBe('combined\n')
    const applied = await remote.workspaceMergeApply({
      childSessionId: childId, plan: preview.value.plan,
      approvedConflicts: [{ path: 'file.txt', mergedText: proposed.value.proposals[0]!.mergedText }],
    })
    expect(applied.ok).toBe(true)
    expect(await readFile(join(parent.physicalRoot, 'file.txt'), 'utf8')).toBe('combined\n')
    expect(await readFile(join(child.physicalRoot, 'file.txt'), 'utf8')).toBe('incoming\n')
  } finally {
    await ctx.fiber.dispose()
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
