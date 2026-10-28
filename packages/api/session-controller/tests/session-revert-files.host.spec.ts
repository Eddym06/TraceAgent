/** Restoring chosen files of one completed Turn through the Session Remote. */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import SessionStore from '@eddym06/traceagent-session'
import type { SessionId } from '@eddym06/traceagent-session'
import { createBranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { createSessionTestRemote, installSessionReadTestServices } from './test-remote.ts'

const sid = (id: string): SessionId => id as SessionId
const temporaryPaths: string[] = []
const originalHome = process.env.TA_HOME

afterEach(async () => {
  if (originalHome === undefined) delete process.env.TA_HOME
  else process.env.TA_HOME = originalHome
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, {
    recursive: true, force: true, maxRetries: 10, retryDelay: 50,
  })))
})

async function composed(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  installSessionReadTestServices(ctx)
  return ctx
}

const remote = (ctx: Context) => createSessionTestRemote(ctx, {
  defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/tmp',
})

/** One session whose first turn edited a file in its branch view. */
async function sessionWithEditedFile(options: { open?: boolean; rewindable?: boolean } = {}) {
  const parent = await mkdtemp(join(tmpdir(), 'ta-revert-remote-'))
  temporaryPaths.push(parent)
  // Backups land under the TraceAgent home; keep them inside the temporary directory.
  process.env.TA_HOME = join(parent, 'home')
  const ctx = await composed()
  const logicalRoot = join(parent, 'logical')
  await mkdir(logicalRoot)
  await writeFile(join(logicalRoot, 'file.txt'), 'before')
  const store = await createCheckpointStore({ storePath: join(parent, 'checkpoints') })
  const views = createBranchViewRegistry({ viewsRoot: join(parent, 'views'), store })
  ctx.provide('workspaceCheckpointStore' as never, store as never)
  ctx.provide('workspaceBranchViews', views)
  const session = ctx.sessions.create(sid('revert-source'), { meta: { cwd: logicalRoot } })
  const view = await views.create({ branchId: session.id, sessionId: session.id, logicalRoot })
  const baseline = await store.capture({ roots: [view.physicalRoot], branchId: session.id, sessionId: session.id })
  session.append('turn/start', { turn: 1, checkpointManifestId: baseline.id, rewindable: options.rewindable ?? true })
  await writeFile(join(view.physicalRoot, 'file.txt'), 'after')
  if (options.open !== true) session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  ctx.agents.register({ id: session.id, session, status: 'idle', ctx } as Agent)
  return { ctx, session, view }
}

describe('sessions.revertFiles', () => {
  it('restores the file to its state at turn start and reports it', async () => {
    const { ctx, session, view } = await sessionWithEditedFile()
    const result = await remote(ctx).revertFiles({ sessionId: session.id, turn: 1, paths: ['file.txt'] })
    expect(result).toEqual({ ok: true, value: { reverted: ['file.txt'], failed: [] } })
    expect(await readFile(join(view.physicalRoot, 'file.txt'), 'utf8')).toBe('before')
    await ctx.fiber.dispose()
  })

  it('refuses while a later turn is still running, and for turns without a restorable checkpoint', async () => {
    const running = await sessionWithEditedFile({ open: true })
    await expect(remote(running.ctx).revertFiles({ sessionId: running.session.id, turn: 1, paths: ['file.txt'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/revert-unavailable', details: { reason: 'turn-running' } } })
    expect(await readFile(join(running.view.physicalRoot, 'file.txt'), 'utf8')).toBe('after')
    await running.ctx.fiber.dispose()

    const plain = await sessionWithEditedFile({ rewindable: false })
    await expect(remote(plain.ctx).revertFiles({ sessionId: plain.session.id, turn: 1, paths: ['file.txt'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/revert-unavailable', details: { reason: 'turn-not-rewindable' } } })
    await expect(remote(plain.ctx).revertFiles({ sessionId: plain.session.id, turn: 9, paths: ['file.txt'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/revert-unavailable', details: { reason: 'turn-not-rewindable' } } })
    await plain.ctx.fiber.dispose()
  })

  it('rejects malformed requests, unknown sessions, and hosts without checkpoints', async () => {
    const { ctx, session } = await sessionWithEditedFile()
    for (const bad of [
      { turn: 0, paths: ['a'] }, { turn: 1.5, paths: ['a'] }, { turn: 1, paths: [] },
      { turn: 1, paths: Array.from({ length: 501 }, (_, index) => `f${String(index)}`) },
    ]) {
      await expect(remote(ctx).revertFiles({ sessionId: session.id, ...bad }))
        .resolves.toMatchObject({ ok: false, error: { code: 'gateway/bad-request' } })
    }
    await expect(remote(ctx).revertFiles({ sessionId: sid('missing'), turn: 1, paths: ['a'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/not-found' } })
    await ctx.fiber.dispose()

    const bare = await composed()
    await expect(remote(bare).revertFiles({ sessionId: sid('x'), turn: 1, paths: ['a'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/revert-unavailable', details: { reason: 'checkpoints-unavailable' } } })
    await bare.fiber.dispose()
  })

  it('reports an internal error when the checkpoint cannot be read and when the session has no branch view', async () => {
    const stubbed = async (view: { physicalRoot: string; logicalRoot: string } | undefined) => {
      const ctx = await composed()
      ctx.provide('workspaceCheckpointStore' as never, {
        get: async () => { throw new Error('store offline') }, blob: async () => Buffer.alloc(0),
      } as never)
      ctx.provide('workspaceBranchViews', { get: async () => view, create: async () => undefined, drop: async () => undefined } as never)
      const session = ctx.sessions.create(sid('stubbed'), { meta: { cwd: '/proj' } })
      session.append('turn/start', { turn: 1, checkpointManifestId: 'm-1', rewindable: true })
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      ctx.agents.register({ id: session.id, session, status: 'idle', ctx } as Agent)
      return { ctx, id: session.id }
    }
    const offline = await stubbed({ physicalRoot: '/views/stubbed', logicalRoot: '/proj' })
    await expect(remote(offline.ctx).revertFiles({ sessionId: offline.id, turn: 1, paths: ['file.txt'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'gateway/internal' } })
    await offline.ctx.fiber.dispose()
    const viewless = await stubbed(undefined)
    await expect(remote(viewless.ctx).revertFiles({ sessionId: viewless.id, turn: 1, paths: ['file.txt'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/revert-unavailable', details: { reason: 'checkpoints-unavailable' } } })
    await viewless.ctx.fiber.dispose()
  })
})
