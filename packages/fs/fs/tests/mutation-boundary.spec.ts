/**
 * Tests for the awaited `fs/before-mutate` boundary: listener fan-out, ambient
 * actor propagation, and fail-closed rejection. The provider mechanics live in
 * `dsh-fs-local`; this file uses a minimal backend to isolate the seam.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import {
  FileSystem,
  FsError,
  FsTargetKey,
  FsVersion,
  currentFsMutationActor,
  runWithFsMutationActor,
} from '@eddym06/traceagent-fs'
import type {
  FsBytesWriteOutcome,
  FsDirEntry,
  FsEditOutcome,
  FsEditRequest,
  FsInfo,
  FsMutationKind,
  FsPathInfo,
  FsTarget,
  FsWriteIntent,
  FsWriteOutcome,
} from '@eddym06/traceagent-fs'

class BoundaryFileSystem extends FileSystem {
  mutations = 0

  override async resolve(path: string): Promise<FsTarget> {
    return { targetKey: FsTargetKey(path), displayPath: path }
  }
  override processPath(target: FsTarget): string { return String(target.targetKey) }
  override fileUrl(target: FsTarget): string { return `file:///${encodeURIComponent(String(target.targetKey))}` }
  override contains(parent: FsTarget, child: FsTarget): boolean { return parent.targetKey === child.targetKey }
  override async stat(): Promise<FsInfo | undefined> { return undefined }
  override async lstat(): Promise<FsPathInfo | undefined> { return undefined }
  override async readText(): Promise<string> { throw new FsError('unused', 'FS_NOT_FOUND') }
  override async streamText(): Promise<AsyncIterable<string>> { throw new FsError('unused', 'FS_NOT_FOUND') }
  override async readBytes(): Promise<Uint8Array> { throw new FsError('unused', 'FS_NOT_FOUND') }
  override async readByteRange(): Promise<Uint8Array> { throw new FsError('unused', 'FS_NOT_FOUND') }
  override async listDir(): Promise<FsDirEntry[]> { return [] }
  override async writeText(_target: FsTarget, _content: string, _expected?: FsWriteIntent): Promise<FsWriteOutcome> {
    this.mutations += 1
    return { operation: 'create', version: FsVersion('v'), before: null, after: '' }
  }
  override async writeBytes(): Promise<FsBytesWriteOutcome> {
    this.mutations += 1
    return { operation: 'create', version: FsVersion('v') }
  }
  override async editText(_target: FsTarget, _edit: FsEditRequest): Promise<FsEditOutcome> {
    this.mutations += 1
    return { version: FsVersion('v'), before: '', after: '' }
  }
  override async remove(): Promise<void> {
    this.mutations += 1
  }

  /** Exercise the protected boundary exactly where a backend would call it. */
  async boundary(kind: FsMutationKind): Promise<void> {
    await this.beforeMutate({ targetKey: FsTargetKey('file.txt'), displayPath: 'file.txt' }, kind)
  }
}

async function boot(): Promise<{ ctx: Context; fs: BoundaryFileSystem; dispose: () => Promise<void> }> {
  const ctx = new Context()
  const fiber = await ctx.plugin(BoundaryFileSystem)
  return { ctx, fs: ctx.fs as BoundaryFileSystem, dispose: async () => { await fiber.dispose() } }
}

describe('fs/before-mutate', () => {
  it('returns immediately when no listener is registered', async () => {
    const { fs, dispose } = await boot()

    await expect(fs.boundary('write')).resolves.toBeUndefined()
    expect(fs.mutations).toBe(0)
    await dispose()
  })

  it('awaits every listener and forwards the kind and target', async () => {
    const { ctx, fs, dispose } = await boot()
    const seen: { kind: FsMutationKind; path: string }[] = []
    ctx.on('fs/before-mutate', async (target, kind) => {
      await Promise.resolve()
      seen.push({ kind, path: target.displayPath })
    })
    ctx.on('fs/before-mutate', (_target, kind) => { seen.push({ kind, path: 'second' }) })

    await fs.boundary('edit')

    expect(seen).toHaveLength(2)
    expect(new Set(seen.map(entry => entry.path))).toEqual(new Set(['file.txt', 'second']))
    expect(seen.every(entry => entry.kind === 'edit')).toBe(true)
    await dispose()
  })

  it('rejects the mutation when any listener rejects', async () => {
    const { ctx, fs, dispose } = await boot()
    ctx.on('fs/before-mutate', async () => { throw new Error('journal unavailable') })

    const failure: unknown = await fs.boundary('write').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(FsError)
    expect((failure as FsError).cause).toBeInstanceOf(AggregateError)
    await dispose()
  })

  it('invokes a listener registered after an earlier mutation and stops after its plugin disposes', async () => {
    const { ctx, fs, dispose } = await boot()
    const dispatch = vi.spyOn(ctx.events, 'parallel')
    let calls = 0

    await fs.boundary('write')
    expect(dispatch).not.toHaveBeenCalled()

    const listener = (inner: Context): void => {
      inner.on('fs/before-mutate', () => { calls += 1 })
    }
    const listenerFiber = await ctx.plugin(listener)
    await fs.boundary('edit')
    expect(calls).toBe(1)
    expect(dispatch).toHaveBeenCalledTimes(1)

    await listenerFiber.dispose()
    expect(ctx.events._hooks['fs/before-mutate']?.length ?? 0).toBe(0)
    await fs.boundary('remove')
    expect(calls).toBe(1)
    expect(dispatch).toHaveBeenCalledTimes(1)
    await dispose()
  })

  it('passes the actor installed on the ambient async chain', async () => {
    const { ctx, fs, dispose } = await boot()
    const actor = { tool: 'write' }
    const actors: (object | undefined)[] = []
    ctx.on('fs/before-mutate', (_target, _kind, seen) => { actors.push(seen) })

    await fs.boundary('write')
    await runWithFsMutationActor(actor, async () => {
      await Promise.resolve()
      await fs.boundary('remove')
    })

    expect(actors).toEqual([undefined, actor])
    await dispose()
  })
})

describe('mutation actor scope', () => {
  it('inherits through asynchronous work and nests', async () => {
    const outer = { scope: 'outer' }
    const inner = { scope: 'inner' }
    expect(currentFsMutationActor()).toBeUndefined()

    const seen = await runWithFsMutationActor(outer, async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
      const before = currentFsMutationActor()
      const nested = runWithFsMutationActor(inner, () => currentFsMutationActor())
      return { before, nested, after: currentFsMutationActor() }
    })

    expect(seen).toEqual({ before: outer, nested: inner, after: outer })
    expect(currentFsMutationActor()).toBeUndefined()
  })

  it('returns synchronous work results', () => {
    expect(runWithFsMutationActor({ tool: 'sync' }, () => 42)).toBe(42)
    expect(runWithFsMutationActor(undefined, () => currentFsMutationActor())).toBeUndefined()
  })
})
