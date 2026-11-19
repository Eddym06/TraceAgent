import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import LlmRuntime, { LlmAdapter, createUserMessage, type GenerateOptions, type StreamChunk } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import JsonlSessionPersistence from '@eddym06/traceagent-session-persistence-jsonl'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { createBranchViewRegistry, WorkspaceSymlinkOutsideRootError } from '@eddym06/traceagent-workspace-branch-view'
import { CheckpointInstabilityError, LeaseUnsupportedError, createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import * as checkpointPolicy from '../src/index.ts'

const temporaryPaths: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

class InspectingAdapter extends LlmAdapter {
  constructor(private readonly inspect: (sessionId: string) => Promise<void>) { super() }
  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    await this.inspect(options.sessionId!)
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'ta-turn-checkpoint-'))
  temporaryPaths.push(home)
  const workspace = join(home, 'source')
  await mkdir(workspace)
  const store = await createCheckpointStore({ storePath: join(home, 'checkpoints') })
  const views = createBranchViewRegistry({ viewsRoot: join(home, 'branch-views'), store })
  return { workspace, store, views, runtime: checkpointPolicy.createWorkspaceTurnCheckpointService(store, views) }
}

it('creates an isolated workspace view and holds its checkpoint through the turn', async () => {
  const { workspace, views, runtime } = await fixture()
  await writeFile(join(workspace, 'file.txt'), 'initial')
  const turn = await runtime.beginTurn(SessionId('turn-session'), workspace)
  expect(turn.rewindable).toBe(true)
  expect(turn.manifestId).toBeDefined()
  expect(turn.fileCount).toBe(1)
  const view = await views.get('turn-session')
  expect(view?.physicalRoot).not.toBe(workspace)
  expect(await readFile(join(workspace, 'file.txt'), 'utf8')).toBe('initial')
  expect(await readFile(join(view!.physicalRoot, 'file.txt'), 'utf8')).toBe('initial')
  await writeFile(join(view!.physicalRoot, 'file.txt'), 'changed')
  turn.assertHealthy()
  await turn.release()
  await expect(turn.release()).resolves.toBeUndefined()
  expect(await readFile(join(workspace, 'file.txt'), 'utf8')).toBe('initial')
})

it('marks an isolated turn non-rewindable when an excluded model appears', async () => {
  const { workspace, views, runtime } = await fixture()
  const sessionId = SessionId('excluded-model-turn')
  const turn = await runtime.beginTurn(sessionId, workspace)
  expect(turn.rewindable).toBe(true)
  const view = await views.get(sessionId)
  await writeFile(join(view!.physicalRoot, 'weights.pt'), 'model')
  expect(await turn.auditExcludedPaths?.()).toContain('assets-excluded')
  await turn.release()
  const next = await runtime.beginTurn(sessionId, workspace)
  expect(next.rewindable).toBe(false)
  expect(next.nonRewindableReasons).toContain('assets-excluded')
  await next.release()
})

it('reuses the latest retained branch checkpoint as the next incremental capture base', async () => {
  const { workspace, store, views } = await fixture()
  await writeFile(join(workspace, 'stable.txt'), 'stable')
  const seen: Array<string | undefined> = []
  const beginTurnCapture = store.beginTurnCapture.bind(store)
  const observedStore = {
    ...store,
    async beginTurnCapture(options: Parameters<typeof store.beginTurnCapture>[0]) {
      seen.push(options.previousManifest?.id)
      return await beginTurnCapture(options)
    },
  }
  const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(observedStore, views)
  const sessionId = SessionId('incremental-policy')
  const first = await runtime.beginTurn(sessionId, workspace)
  await first.release()
  const second = await runtime.beginTurn(sessionId, workspace)
  await second.release()
  expect(seen).toEqual([undefined, first.manifestId])
})

it('does not reuse a checkpoint captured with a different dependency policy', async () => {
  const { workspace, store, views } = await fixture()
  const sessionId = SessionId('incremental-policy-mismatch')
  const view = await views.create({ branchId: sessionId, sessionId, logicalRoot: workspace })
  const candidates = [{
    id: 'different-policy', branchId: sessionId, sessionId, capturedAt: 1,
    captureNodeModules: true,
    roots: [{ root: view.physicalRoot, entries: [], generation: 'empty' }],
  }, {
    id: 'different-root', branchId: sessionId, sessionId, capturedAt: 2,
    captureNodeModules: false,
    roots: [{ root: join(view.physicalRoot, 'other'), entries: [], generation: 'empty' }],
  }]
  let previousId: string | undefined
  const observedStore = {
    ...store,
    async list() { return candidates },
    async beginTurnCapture(options: Parameters<typeof store.beginTurnCapture>[0]) {
      previousId = options.previousManifest?.id
      return await store.beginTurnCapture(options)
    },
  }
  const turn = await checkpointPolicy.createWorkspaceTurnCheckpointService(observedStore, views)
    .beginTurn(sessionId, workspace)
  expect(turn.rewindable).toBe(true)
  expect(previousId).toBeUndefined()
  await turn.release()
})

it('audits a symlink added during a leased turn and remains safe to abandon after release', async () => {
  const { workspace, store, views } = await fixture()
  let hasExternalLink = false
  const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, views, {
    async hasExternalWorkspaceSymlink() { return hasExternalLink },
  })
  const turn = await runtime.beginTurn(SessionId('audit-external-symlink'), workspace)
  expect(turn.rewindable).toBe(true)
  hasExternalLink = true
  expect(await turn.auditExcludedPaths?.()).toEqual(['workspace-symlink-outside-root'])
  await turn.release()
  await turn.abandon?.()
  await turn.abandon?.()
})

it('abandons a captured baseline if no turn references it', async () => {
  const { workspace, store, runtime } = await fixture()
  await writeFile(join(workspace, 'file.txt'), 'initial')
  const turn = await runtime.beginTurn(SessionId('abandoned-turn'), workspace)
  const manifestId = turn.manifestId!
  await turn.abandon?.()
  await store.gc()
  await expect(store.get(manifestId)).rejects.toThrow('not retained')
})

it('invalidates an in-flight turn when node_modules appears and disables later checkpoints', async () => {
  const { workspace, views, runtime } = await fixture()
  const first = await runtime.beginTurn(SessionId('dependencies'), workspace)
  const view = await views.get('dependencies')
  expect(await first.auditExcludedPaths?.()).toEqual([])
  await mkdir(join(view!.physicalRoot, 'node_modules'))
  expect(await first.auditExcludedPaths?.()).toEqual(['node-modules-excluded'])
  await first.release()
  const second = await runtime.beginTurn(SessionId('dependencies'), workspace)
  expect(second).toMatchObject({ rewindable: false, nonRewindableReasons: ['node-modules-excluded'] })
  second.assertHealthy()
  await second.release()
})

it('invalidates rewind when a branch symlink escapes its physical workspace', async () => {
  const { workspace, views, runtime } = await fixture()
  const first = await runtime.beginTurn(SessionId('external-symlink'), workspace)
  const view = await views.get('external-symlink')
  const outside = join(temporaryPaths.at(-1)!, 'outside.txt')
  await writeFile(outside, 'outside')
  try {
    await symlink(outside, join(view!.physicalRoot, 'outside-link'), 'file')
  } catch { return }
  expect(await first.auditExcludedPaths?.()).toEqual(['workspace-symlink-outside-root'])
  await first.release()
  const second = await runtime.beginTurn(SessionId('external-symlink'), workspace)
  expect(second).toMatchObject({ rewindable: false, nonRewindableReasons: ['workspace-symlink-outside-root'] })
  await second.release()
})

it('refuses to materialize a new rewindable branch from a workspace with an escaping symlink', async () => {
  const { workspace, runtime } = await fixture()
  const outside = join(temporaryPaths.at(-1)!, 'outside.txt')
  await writeFile(outside, 'outside')
  try {
    await symlink(outside, join(workspace, 'outside-link'), 'file')
  } catch { return }
  const result = await runtime.beginTurn(SessionId('source-external-symlink'), workspace)
  expect(result).toMatchObject({ rewindable: false, nonRewindableReasons: ['workspace-symlink-outside-root'] })
  expect(result.failure?.message).toContain('symlink escapes its root')
  await result.release()
})

it('marks a branch non-rewindable when the symlink audit detects an escaping target', async () => {
  const { workspace, store, views } = await fixture()
  const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, views, {
    async hasExternalWorkspaceSymlink() { return true },
  })
  const result = await runtime.beginTurn(SessionId('simulated-external-symlink'), workspace)
  expect(result).toMatchObject({
    rewindable: false, nonRewindableReasons: ['workspace-symlink-outside-root'],
  })
  expect(result.manifestId).toBeUndefined()
  result.assertHealthy()
  await result.release()
})

it('classifies a branch creation rejected by the escaping-symlink guard', async () => {
  const { workspace, store, views } = await fixture()
  const guardedViews = {
    ...views,
    async create() { throw new WorkspaceSymlinkOutsideRootError(join(workspace, 'link'), join(workspace, '..', 'outside')) },
  }
  const result = await checkpointPolicy.createWorkspaceTurnCheckpointService(store, guardedViews)
    .beginTurn(SessionId('creation-symlink-guard'), workspace)
  expect(result).toMatchObject({
    rewindable: false, nonRewindableReasons: ['workspace-symlink-outside-root'],
  })
  expect(result.failure).toBeInstanceOf(WorkspaceSymlinkOutsideRootError)
})

it('marks sessions without a workspace non-rewindable and blocks mismatched persisted views', async () => {
  const { workspace, runtime } = await fixture()
  const missing = await runtime.beginTurn(SessionId('no-workspace'), undefined)
  expect(missing).toMatchObject({ rewindable: false, nonRewindableReasons: ['workspace-not-configured'] })
  missing.assertHealthy()
  await missing.release()
  const first = await runtime.beginTurn(SessionId('mismatch'), workspace)
  await first.release()
  const resumed = await runtime.beginTurn(SessionId('mismatch'), workspace)
  expect(resumed.rewindable).toBe(true)
  await resumed.release()
  const mismatch = await runtime.beginTurn(SessionId('mismatch'), join(workspace, 'different'))
  expect(mismatch).toMatchObject({ rewindable: false, nonRewindableReasons: ['capture-failed'] })
  expect(mismatch.failure).toBeInstanceOf(Error)
  mismatch.assertHealthy()
  await mismatch.release()
})

it('classifies unstable workspaces, unsupported leases, and opaque capture failures', async () => {
  const { workspace, store, views } = await fixture()
  const cases: Array<{ failure: unknown; reason: string }> = [
    { failure: new CheckpointInstabilityError(workspace), reason: 'workspace-unstable' },
    { failure: new LeaseUnsupportedError('hard links unavailable'), reason: 'lease-unavailable' },
    { failure: 'disk write failed', reason: 'capture-failed' },
  ]
  for (const [index, { failure, reason }] of cases.entries()) {
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService({
      ...store,
      async beginTurnCapture() { throw failure },
    }, views)
    const result = await runtime.beginTurn(SessionId(`failure-${index}`), workspace)
    expect(result.rewindable).toBe(false)
    expect(result.nonRewindableReasons).toEqual([reason])
    expect(result.failure).toBeInstanceOf(Error)
    result.assertHealthy()
    await result.release()
  }
})

it('blocks a turn when capture runs out of space before publishing a manifest', async () => {
  const { workspace } = await fixture()
  await writeFile(join(workspace, 'file.txt'), 'before')
  const home = temporaryPaths.at(-1)!
  const store = await createCheckpointStore({ storePath: join(home, 'full-store') }, {
    afterBlobPersist: async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) },
  })
  const views = createBranchViewRegistry({ viewsRoot: join(home, 'full-views'), store })
  const turn = await checkpointPolicy.createWorkspaceTurnCheckpointService(store, views)
    .beginTurn(SessionId('full-disk-turn'), workspace)
  expect(turn.rewindable).toBe(false)
  expect(turn.nonRewindableReasons).toEqual(['capture-failed'])
  expect(turn.failure).toMatchObject({ code: 'ENOSPC' })
  expect(await store.list('full-disk-turn')).toEqual([])
})

it('persists the manifest reference before model dispatch and reads it after reopening JSONL', async () => {
  const { workspace } = await fixture()
  await writeFile(join(workspace, 'file.txt'), 'baseline')
  const home = temporaryPaths.at(-1)!
  const storePath = join(home, 'checkpoints')
  const viewsRoot = join(home, 'branch-views')
  const sessionsRoot = join(home, 'sessions')
  const sessionId = SessionId('durable-turn')
  const store = await createCheckpointStore({ storePath })
  let observedBeforeModel = false

  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(JsonlSessionPersistence, { root: sessionsRoot, compression: 'none' })
  await ctx.plugin(checkpointPolicy, { storePath, viewsRoot, isolation: { mode: 'auto' } })
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], new InspectingAdapter(async (id) => {
    const handle = await ctx.sessionPersistence.open(SessionId(id), 'read')
    try {
      const start = (await handle.read()).events.find(event => event.type === 'turn/start')
      if (start?.type !== 'turn/start' || start.data.checkpointManifestId === undefined) throw new Error('turn baseline was not durable before model dispatch')
      await store.get(start.data.checkpointManifestId)
      observedBeforeModel = true
    } finally {
      await handle.close()
    }
  }))
  const agent = await ctx.agentLoop.create(sessionId, { provider: 'mock', model: 'mock' }, { cwd: workspace })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  expect(observedBeforeModel).toBe(true)
  await ctx.sessions.flush(agent.session)
  const manifestId = agent.session.snapshotEvents().find(event => event.type === 'turn/start')?.data.checkpointManifestId
  expect(manifestId).toBeDefined()
  await ctx.fiber.dispose()

  const reopened = new Context()
  contexts.push(reopened)
  await reopened.plugin(SessionStore)
  await reopened.plugin(JsonlSessionPersistence, { root: sessionsRoot, compression: 'none' })
  const handle = await reopened.sessionPersistence.open(sessionId, 'read')
  try {
    const start = (await handle.read()).events.find(event => event.type === 'turn/start')
    expect(start?.type === 'turn/start' && start.data.checkpointManifestId).toBe(manifestId)
  } finally {
    await handle.close()
  }
})

it('runs a large workspace in place: no view, no checkpoint, and the model is still called', async () => {
  const { workspace } = await fixture()
  for (let index = 0; index < 5; index += 1) await writeFile(join(workspace, `file-${index}.txt`), 'content')
  const home = temporaryPaths.at(-1)!
  const viewsRoot = join(home, 'branch-views')
  const captures: unknown[] = []
  let modelCalls = 0
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(JsonlSessionPersistence, { root: join(home, 'sessions'), compression: 'none' })
  await ctx.plugin(checkpointPolicy, {
    storePath: join(home, 'checkpoints'), viewsRoot, spares: { enabled: false }, isolation: { mode: 'auto', maxFiles: 3 },
  })
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.on('session/flush', () => { captures.push('flush') })
  ctx.llm.registerAdapter(['mock'], new InspectingAdapter(async () => { modelCalls += 1 }))
  const agent = await ctx.agentLoop.create(SessionId('in-place'), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  expect(modelCalls).toBe(1)
  const start = agent.session.snapshotEvents().find(event => event.type === 'turn/start')
  expect(start?.type === 'turn/start' && start.data.rewindable).toBe(false)
  expect(start?.type === 'turn/start' && start.data.nonRewindableReasons).toEqual(['workspace-too-large'])
  expect(start?.type === 'turn/start' && start.data.checkpointManifestId).toBeUndefined()
  await expect(ctx.get('workspaceBranchViews')!.get('in-place')).resolves.toBeUndefined()
  expect(captures.length).toBeGreaterThan(0)
})

describe('isolation decision in the turn service', () => {
  it('skips the view and the capture when told to, deciding once per session', async () => {
    const { workspace, store, views } = await fixture()
    let decisions = 0
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, views, {
      isolate: async () => { decisions += 1; return 'workspace-too-large' },
    })
    const id = SessionId('skipped')
    await runtime.prepare(id, workspace)
    for (let turn = 0; turn < 3; turn += 1) {
      const checkpoint = await runtime.beginTurn(id, workspace)
      expect(checkpoint).toMatchObject({ rewindable: false, nonRewindableReasons: ['workspace-too-large'] })
      checkpoint.assertHealthy()
      await checkpoint.release()
    }
    expect(decisions).toBe(1)
    await expect(views.get(id)).resolves.toBeUndefined()
  })

  it('isolates when the decision is to isolate, and keeps an existing view without asking again', async () => {
    const { workspace, store, views } = await fixture()
    let decisions = 0
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, views, {
      isolate: async () => { decisions += 1; return undefined },
    })
    const id = SessionId('isolated')
    const first = await runtime.beginTurn(id, workspace)
    expect(first.rewindable).toBe(true)
    await first.release()
    const second = await runtime.beginTurn(id, workspace)
    expect(second.rewindable).toBe(true)
    await second.release()
    expect(decisions).toBe(1)
  })
})

describe('isolation settings', () => {
  it('defaults to working in place with 256 MiB and 20,000 files as the automatic limits, and rejects bad values', () => {
    expect(checkpointPolicy.resolveIsolationConfig(undefined, 'isolation')).toEqual({ mode: 'never', maxBytes: 256 * 1024 ** 2, maxFiles: 20_000 })
    expect(checkpointPolicy.resolveIsolationConfig({ mode: 'always', maxFiles: 5 }, 'isolation')).toMatchObject({ mode: 'always', maxFiles: 5 })
    expect(() => checkpointPolicy.resolveIsolationConfig({ mode: 'sometimes' as never }, 'isolation')).toThrow('isolation.mode must be')
    expect(() => checkpointPolicy.resolveIsolationConfig({ maxBytes: 0 }, 'isolation')).toThrow('isolation.maxBytes must be a positive number')
    expect(() => checkpointPolicy.resolveIsolationConfig({ maxFiles: -1 }, 'isolation')).toThrow('isolation.maxFiles must be a positive number')
    expect(() => checkpointPolicy.resolveIsolationConfig({ maxFiles: Number.NaN }, 'isolation')).toThrow('isolation.maxFiles must be a positive number')
  })
})
