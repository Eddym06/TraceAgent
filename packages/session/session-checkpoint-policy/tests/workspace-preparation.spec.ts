import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import LlmRuntime from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import SessionPersistence, { type SessionHandle, type SessionPersistenceSnapshot } from '@eddym06/traceagent-session-persistence'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { createBranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import type { BranchView } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import * as checkpointPolicy from '../src/index.ts'

const temporaryPaths: string[] = []
const contexts: Context[] = []

class TestPersistence extends SessionPersistence {
  create(): Promise<SessionHandle> { return Promise.reject(new Error('not used')) }
  open(): Promise<SessionHandle> { return Promise.reject(new Error('not used')) }
  flush(): Promise<void> { return Promise.resolve() }
  stat(): Promise<SessionPersistenceSnapshot | undefined> { return Promise.resolve(undefined) }
  list(): Promise<readonly SessionPersistenceSnapshot[]> { return Promise.resolve([]) }
}

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })))
})

async function home(): Promise<{ home: string; workspace: string; storePath: string; viewsRoot: string }> {
  const root = await mkdtemp(join(tmpdir(), 'ta-preparation-'))
  temporaryPaths.push(root)
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  await writeFile(join(workspace, 'file.txt'), 'initial')
  return { home: root, workspace, storePath: join(root, 'checkpoints'), viewsRoot: join(root, 'branch-views') }
}

async function eventually<T>(read: () => Promise<T | undefined> | T | undefined, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('condition not reached in time')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

describe('standby copy configuration', () => {
  it('defaults to two copies of up to 2 GiB and disappears when disabled', () => {
    expect(checkpointPolicy.resolveSpareConfig(undefined, 'spares')).toEqual({ max: 2, maxBytes: 2 * 1024 ** 3 })
    expect(checkpointPolicy.resolveSpareConfig({ max: 1, maxBytes: 10, root: '/spares' }, 'spares')).toEqual({ max: 1, maxBytes: 10, root: '/spares' })
    expect(checkpointPolicy.resolveSpareConfig({ enabled: false }, 'spares')).toBeUndefined()
  })

  it('names the invalid field', () => {
    expect(() => checkpointPolicy.resolveSpareConfig({ max: 0 }, 'spares')).toThrow('spares.max must be a positive integer')
    expect(() => checkpointPolicy.resolveSpareConfig({ max: 1.5 }, 'spares')).toThrow('spares.max must be a positive integer')
    expect(() => checkpointPolicy.resolveSpareConfig({ maxBytes: 0 }, 'spares')).toThrow('spares.maxBytes must be a positive number')
    expect(() => checkpointPolicy.resolveSpareConfig({ maxBytes: Number.POSITIVE_INFINITY }, 'spares')).toThrow('spares.maxBytes must be a positive number')
  })
})

describe('workspace view preparation', () => {
  it('builds the view ahead of the turn and lets the turn share that work', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const views = createBranchViewRegistry({ viewsRoot, store })
    const created: BranchView[] = []
    let creates = 0
    const counted = {
      ...views,
      create: async (options: Parameters<typeof views.create>[0]) => {
        creates += 1
        return await views.create(options)
      },
    }
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, counted, { viewCreated: (view) => { created.push(view) } })
    const id = SessionId('shared-view')
    const preparing = runtime.prepare(id, workspace)
    const turn = await runtime.beginTurn(id, workspace)
    await preparing
    expect(turn.rewindable).toBe(true)
    expect(creates).toBe(1)
    expect(created).toHaveLength(1)
    expect(created[0]?.sessionId).toBe(id)
    await turn.release()
    // A later turn reuses the stored view and does not announce it again.
    const again = await runtime.beginTurn(id, workspace)
    expect(creates).toBe(1)
    expect(created).toHaveLength(1)
    await again.release()
  })

  it('records the canonical workspace as the hash scope so every session of it shares hashes', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const scopes: Array<string | undefined> = []
    const spying: CheckpointStore = {
      ...store,
      beginTurnCapture: async (options) => {
        scopes.push(options.hashScope)
        return await store.beginTurnCapture(options)
      },
    }
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(spying, createBranchViewRegistry({ viewsRoot, store }))
    await (await runtime.beginTurn(SessionId('scope-one'), workspace)).release()
    await (await runtime.beginTurn(SessionId('scope-two'), workspace)).release()
    expect(scopes).toEqual([await realpath(workspace), await realpath(workspace)])
  })

  it('accepts a cwd that reaches the workspace through a link but still rejects another workspace', async () => {
    const { home: root, workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, createBranchViewRegistry({ viewsRoot, store }))
    const alias = join(root, 'alias')
    await symlink(workspace, alias, 'junction')
    const turn = await runtime.beginTurn(SessionId('aliased'), alias)
    expect(turn.rewindable).toBe(true)
    await turn.release()
    const other = join(root, 'other')
    await mkdir(other)
    const mismatch = await runtime.beginTurn(SessionId('aliased'), other)
    expect(mismatch.rewindable).toBe(false)
    expect(mismatch.failure?.message).toContain('does not match session aliased')
    const missing = join(root, 'missing')
    const unreadable = await runtime.beginTurn(SessionId('aliased'), missing)
    expect(unreadable.rewindable).toBe(false)
  })

  it('leaves a failed preparation to the turn, which reports the failure itself', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const views = createBranchViewRegistry({ viewsRoot, store })
    let failures = 1
    const flaky = { ...views, create: async (options: Parameters<typeof views.create>[0]) => {
      if (failures-- > 0) throw new Error('disk busy')
      return await views.create(options)
    } }
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, flaky)
    await expect(runtime.prepare(SessionId('flaky'), workspace)).resolves.toBeUndefined()
    const turn = await runtime.beginTurn(SessionId('flaky'), workspace)
    expect(turn.rewindable).toBe(true)
    await turn.release()
  })

  it('contains a failing view-created callback', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const runtime = checkpointPolicy.createWorkspaceTurnCheckpointService(store, createBranchViewRegistry({ viewsRoot, store }), {
      viewCreated: () => { throw new Error('observer failed') },
    })
    const turn = await runtime.beginTurn(SessionId('observer'), workspace)
    expect(turn.rewindable).toBe(true)
    await turn.release()
  })
})

describe('background workspace preparer', () => {
  function fakes(roots: string[][]) {
    const calls: string[] = []
    const background = { run: async <T>(task: () => Promise<T>): Promise<T> => await task() }
    return {
      calls,
      background,
      views: {
        prepareSpares: async (options?: { logicalRoot?: string }) => {
          calls.push(`spares:${options?.logicalRoot ?? '*'}`)
          return roots.shift() ?? []
        },
      },
      store: {
        seedHashIndex: async (options: { root: string; hashScope: string; io?: unknown }) => {
          calls.push(`seed:${options.root}:${options.hashScope}:${options.io === background}`)
        },
      },
    }
  }

  it('waits for a calm machine, refreshes the standby copy, then hashes it in the background', async () => {
    const f = fakes([['/w']])
    let calm = false
    const preparer = checkpointPolicy.createWorkspacePreparer({ ...f, whenCalm: async () => { f.calls.push('calm'); calm = true } })
    await preparer.prepare('/w')
    expect(calm).toBe(true)
    expect(f.calls).toEqual(['calm', 'spares:/w', 'seed:/w:/w:true'])
  })

  it('prepares every recent workspace when none is named and skips seeding when nothing was prepared', async () => {
    const f = fakes([['/a', '/b'], []])
    const preparer = checkpointPolicy.createWorkspacePreparer({ ...f, whenCalm: async () => {} })
    await preparer.prepare()
    expect(f.calls).toEqual(['spares:*', 'seed:/a:/a:true', 'seed:/b:/b:true'])
    f.calls.length = 0
    await preparer.prepare('/c')
    expect(f.calls).toEqual(['spares:/c'])
  })

  it('joins a request for a workspace that is already queued, and runs different ones one at a time', async () => {
    const f = fakes([['/a'], ['/b'], ['/a']])
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    let waits = 0
    const whenCalm = async (): Promise<void> => {
      waits += 1
      if (waits === 1) await gate.promise
    }
    const preparer = checkpointPolicy.createWorkspacePreparer({ ...f, whenCalm })
    const first = preparer.prepare('/a')
    const duplicate = preparer.prepare('/a')
    const other = preparer.prepare('/b')
    expect(duplicate).toBe(first)
    await Promise.resolve()
    expect(f.calls).toEqual([])
    gate.resolve()
    await Promise.all([first, other])
    expect(f.calls).toEqual(['spares:/a', 'seed:/a:/a:true', 'spares:/b', 'seed:/b:/b:true'])
    // Once finished, the same workspace can be prepared again.
    await preparer.prepare('/a')
    expect(f.calls.slice(-2)).toEqual(['spares:/a', 'seed:/a:/a:true'])
  })

  it('reports a failure to its caller and keeps serving later requests', async () => {
    const f = fakes([])
    let failing = true
    const views = { prepareSpares: async () => { if (failing) throw new Error('copy failed'); return ['/ok'] } }
    const preparer = checkpointPolicy.createWorkspacePreparer({ ...f, views, whenCalm: async () => {} })
    await expect(preparer.prepare('/x')).rejects.toThrow('copy failed')
    failing = false
    await preparer.prepare('/x')
    expect(f.calls).toEqual(['seed:/ok:/ok:true'])
  })
})

describe('background workspace preparer shutdown', () => {
  it('drops a queued request that reaches the front after stop, and ignores later ones', async () => {
    const calls: string[] = []
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const preparer = checkpointPolicy.createWorkspacePreparer({
      views: { prepareSpares: async () => { calls.push('spares'); return [] } },
      store: { seedHashIndex: async () => { calls.push('seed') } },
      background: { run: async task => await task() },
      whenCalm: async () => { await gate.promise },
    })
    const waiting = preparer.prepare('/w')
    const stopping = preparer.stop()
    gate.resolve()
    await waiting
    await stopping
    expect(calls).toEqual([])
    await expect(preparer.prepare('/later')).resolves.toBeUndefined()
    expect(calls).toEqual([])
  })
})

describe('plugin wiring', () => {
  async function mount(config: checkpointPolicy.Config): Promise<Context> {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(TestPersistence)
    await ctx.plugin(checkpointPolicy, { ...config, isolation: { mode: 'auto', ...config.isolation } })
    return ctx
  }

  async function sparePrepared(viewsRoot: string): Promise<string | undefined> {
    try {
      const names = (await readdir(join(viewsRoot, '.spares'), { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      return names.length === 0 ? undefined : names[0]?.name
    } catch {
      return undefined
    }
  }

  it('rejects invalid tuning when the plugin loads', async () => {
    const { storePath, viewsRoot } = await home()
    const base = { storePath, viewsRoot }
    await expect(mount({ ...base, prewarmDelayMs: -1 })).rejects.toThrow('prewarmDelayMs must be zero or a positive number')
    await expect(mount({ ...base, prewarmDelayMs: Number.NaN })).rejects.toThrow('prewarmDelayMs must be zero or a positive number')
    await expect(mount({ ...base, resources: { maxConcurrency: 0 } })).rejects.toThrow('resources.maxConcurrency must be a positive integer')
    await expect(mount({ ...base, spares: { max: 0 } })).rejects.toThrow('spares.max must be a positive integer')
  })

  it('builds a new session view on creation, then refreshes the standby copy and seeds hashes in the background', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const ctx = await mount({ storePath, viewsRoot, spares: { max: 1, maxBytes: 1_000_000 }, prewarmDelayMs: 60_000 })
    const views = ctx.get('workspaceBranchViews')!
    ctx.sessions.create(SessionId('first'), { meta: { cwd: workspace } })
    const view = await eventually(() => views.get('first'))
    expect(await readFile(join(view.physicalRoot, 'file.txt'), 'utf8')).toBe('initial')
    const spare = await eventually(() => sparePrepared(viewsRoot))
    expect(spare).toBeDefined()
    expect(await eventually(async () => {
      try { return (await readdir(join(storePath, 'hash-index'))).length > 0 ? true : undefined } catch { return undefined }
    })).toBe(true)

    // The next session claims the standby copy and sees the workspace as it is now.
    await writeFile(join(workspace, 'file.txt'), 'edited since')
    ctx.sessions.create(SessionId('second'), { meta: { cwd: workspace } })
    const second = await eventually(() => views.get('second'))
    expect(await readFile(join(second.physicalRoot, 'file.txt'), 'utf8')).toBe('edited since')
  })

  it('prepares recently used workspaces shortly after startup', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    await mkdir(join(viewsRoot, '.spares'), { recursive: true })
    await writeFile(join(viewsRoot, '.spares', 'recent-roots.json'), JSON.stringify({ roots: [workspace] }))
    await mount({ storePath, viewsRoot, spares: { max: 1, maxBytes: 1_000_000 }, prewarmDelayMs: 0 })
    expect(await eventually(() => sparePrepared(viewsRoot))).toBeDefined()
  })

  it('does no preparation when standby copies are disabled or new sessions are not warmed', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const ctx = await mount({ storePath, viewsRoot, spares: { enabled: false }, warmNewSessions: false, prewarmDelayMs: 0 })
    ctx.sessions.create(SessionId('idle'), { meta: { cwd: workspace } })
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(await ctx.get('workspaceBranchViews')!.get('idle')).toBeUndefined()
    expect(await sparePrepared(viewsRoot)).toBeUndefined()
  })

  it('warms only sessions that have a workspace and have not begun a turn', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const ctx = await mount({ storePath, viewsRoot, spares: { enabled: false }, prewarmDelayMs: 0 })
    const views = ctx.get('workspaceBranchViews')!
    ctx.sessions.create(SessionId('no-workspace'))
    const resumed = ctx.sessions.prepare(SessionId('resumed'), { meta: { cwd: workspace } })
    resumed.append('turn/start', { turn: 1 })
    ctx.effect(function* (this: unknown) {
      yield ctx.sessions.enter(resumed)
      ctx.sessions.announce(resumed)
    }, 'test.announce')
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(await views.get('no-workspace')).toBeUndefined()
    expect(await views.get('resumed')).toBeUndefined()
  })

  it('warns instead of failing when background preparation cannot run, and logs governor mode changes', async () => {
    const { home: root, workspace, storePath, viewsRoot } = await home()
    const blocker = join(root, 'blocker')
    await writeFile(blocker, 'a file where a directory is needed')
    const ctx = await mount({
      storePath,
      viewsRoot,
      spares: { max: 1, maxBytes: 1_000_000, root: join(blocker, 'spares') },
      prewarmDelayMs: 60_000,
      // Thresholds every reading exceeds, so the governor changes mode on its first samples.
      resources: { sampleMs: 10, lowMemoryFraction: 0.99, backgroundYieldMs: 0 },
    })
    ctx.sessions.create(SessionId('blocked'), { meta: { cwd: workspace } })
    const view = await eventually(() => ctx.get('workspaceBranchViews')!.get('blocked'))
    expect(await readFile(join(view.physicalRoot, 'file.txt'), 'utf8')).toBe('initial')
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(await sparePrepared(viewsRoot)).toBeUndefined()
  })

  it('keeps starting when the orphan scan cannot list sessions', async () => {
    const { storePath, viewsRoot } = await home()
    class FailingList extends TestPersistence {
      override list(): Promise<readonly SessionPersistenceSnapshot[]> { return Promise.reject(new Error('listing failed')) }
    }
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(FailingList)
    await ctx.plugin(checkpointPolicy, { storePath, viewsRoot, spares: { enabled: false } })
    expect(ctx.get('workspaceBranchViews')).toBeDefined()
    await new Promise(resolve => setTimeout(resolve, 50))
  })

  it('stops background preparation and waits for running work when the plugin is disposed', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    for (let index = 0; index < 120; index += 1) await writeFile(join(workspace, `bulk-${index}.txt`), `content ${index}`)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(TestPersistence)
    const fiber = await ctx.plugin(checkpointPolicy, {
      storePath,
      viewsRoot,
      spares: { max: 1, maxBytes: 1_000_000 },
      isolation: { mode: 'auto' },
      prewarmDelayMs: 0,
      resources: { maxConcurrency: 2, minConcurrency: 1 },
    })
    ctx.sessions.create(SessionId('disposing'), { meta: { cwd: workspace } })
    await eventually(() => ctx.get('workspaceBranchViews')!.get('disposing'))
    await fiber.dispose()
    // Nothing is still writing: the whole tree can be removed at once.
    await rm(viewsRoot, { recursive: true, force: true })
    await rm(storePath, { recursive: true, force: true })
    expect(await readdir(workspace)).toContain('file.txt')
  })

  it('creates views without standby preparation when standby copies are disabled', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const ctx = await mount({ storePath, viewsRoot, spares: { enabled: false }, prewarmDelayMs: 0 })
    ctx.sessions.create(SessionId('plain'), { meta: { cwd: workspace } })
    const view = await eventually(() => ctx.get('workspaceBranchViews')!.get('plain'))
    expect(await readFile(join(view.physicalRoot, 'file.txt'), 'utf8')).toBe('initial')
    expect(await sparePrepared(viewsRoot)).toBeUndefined()
  })

  it('removes views of sessions that no longer exist when it starts', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const orphan = await createBranchViewRegistry({ viewsRoot, store }).create({ branchId: 'orphan', sessionId: 'orphan', logicalRoot: workspace })
    const ctx = await mount({ storePath, viewsRoot, spares: { enabled: false } })
    await eventually(async () => await ctx.get('workspaceBranchViews')!.get('orphan') === undefined ? true : undefined)
    expect(orphan.branchId).toBe('orphan')
  })

  it('releases the governor when loading fails before the plugin is fully set up', async () => {
    await expect(mount({ storePath: 'relative/checkpoints' })).rejects.toThrow('checkpoint store path must be absolute')
  })

  it('keeps the views of sessions the persistence layer still lists', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    await createBranchViewRegistry({ viewsRoot, store }).create({ branchId: 'listed', sessionId: 'listed', logicalRoot: workspace })
    class Listing extends TestPersistence {
      override list(): Promise<readonly SessionPersistenceSnapshot[]> {
        return Promise.resolve([{ header: { id: 'listed' } }] as unknown as readonly SessionPersistenceSnapshot[])
      }
    }
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(Listing)
    await ctx.plugin(checkpointPolicy, { storePath, viewsRoot, spares: { enabled: false } })
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(await ctx.get('workspaceBranchViews')!.get('listed')).toBeDefined()
  })

  it('ends the orphan scan between views when the plugin is disposed instead of waiting for it', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    const store = await createCheckpointStore({ storePath })
    const registry = createBranchViewRegistry({ viewsRoot, store })
    for (const id of ['stale-a', 'stale-b']) await registry.create({ branchId: id, sessionId: id, logicalRoot: workspace })
    const listing: PromiseWithResolvers<readonly SessionPersistenceSnapshot[]> = Promise.withResolvers()
    class Gated extends TestPersistence {
      override list(): Promise<readonly SessionPersistenceSnapshot[]> { return listing.promise }
    }
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(Gated)
    const fiber = await ctx.plugin(checkpointPolicy, { storePath, viewsRoot, spares: { enabled: false } })
    const disposal = fiber.dispose()
    listing.resolve([])
    await disposal
    // The scan found no live session, yet it stopped before dropping anything.
    expect(await registry.get('stale-a')).toBeDefined()
    expect(await registry.get('stale-b')).toBeDefined()
  })

  it('leaves a large workspace unisolated in auto mode, and honours always and never', async () => {
    const { workspace, storePath, viewsRoot } = await home()
    for (let index = 0; index < 4; index += 1) await writeFile(join(workspace, `extra-${index}.txt`), 'x')
    const start = async (mode: 'auto' | 'always' | 'never', name: string) => {
      const ctx = await mount({ storePath, viewsRoot, spares: { enabled: false }, isolation: { mode, maxFiles: 2 } })
      ctx.sessions.create(SessionId(name), { meta: { cwd: workspace } })
      return ctx.get('workspaceBranchViews')!
    }
    // Absence can only be observed after a pause; the forced view is polled,
    // because a loaded Windows runner can take well over the pause to build it.
    const notIsolated = async (mode: 'auto' | 'never', name: string) => {
      const views = await start(mode, name)
      await new Promise(resolve => setTimeout(resolve, 250))
      return await views.get(name)
    }
    expect(await notIsolated('auto', 'too-large')).toBeUndefined()
    expect(await notIsolated('never', 'disabled')).toBeUndefined()
    const forced = await start('always', 'forced')
    await vi.waitFor(async () => { expect(await forced.get('forced')).toBeDefined() }, { timeout: 15_000, interval: 50 })
  })

  it('keeps its data under the TraceAgent home when no directories are configured', async () => {
    const { home: root, workspace } = await home()
    const previous = process.env.TA_HOME
    process.env.TA_HOME = join(root, 'ta-home')
    try {
      const ctx = await mount({ spares: { enabled: false } })
      ctx.sessions.create(SessionId('default-home'), { meta: { cwd: workspace } })
      await eventually(() => ctx.get('workspaceBranchViews')!.get('default-home'))
      expect(await readdir(join(root, 'ta-home', 'branch-views'))).toContain('default-home')
    } finally {
      if (previous === undefined) delete process.env.TA_HOME
      else process.env.TA_HOME = previous
    }
  })

  it('rejects invalid isolation settings when the plugin loads', async () => {
    const { storePath, viewsRoot } = await home()
    await expect(mount({ storePath, viewsRoot, isolation: { maxBytes: 0 } })).rejects.toThrow('isolation.maxBytes must be a positive number')
  })
})
