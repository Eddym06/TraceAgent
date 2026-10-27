/**
 * Tests for the local backend's awaited `fs/before-mutate` boundary: one event
 * per mutation with the right kind, after validation and before the filesystem
 * changes, ambient actor forwarding, and fail-closed rejection.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { runWithFsMutationActor } from '@eddym06/traceagent-fs'
import type { FsMutationKind, FsTarget } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'

let dir: string
let ctx: Context
let fs: LocalFileSystem
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-fs-before-'))
  ctx = new Context()
  fiber = await ctx.plugin(LocalFileSystem, { cwd: dir })
  fs = ctx.fs as LocalFileSystem
})
afterEach(async () => {
  await fiber.dispose()
  await rm(dir, { recursive: true, force: true })
})

function target(path: string): Promise<FsTarget> {
  return fs.resolve(path)
}

describe('fs/before-mutate emission', () => {
  it('reports a create after validation and before the file exists', async () => {
    const path = join(dir, 'created.txt')
    const seen: { kind: FsMutationKind; exists: boolean }[] = []
    ctx.on('fs/before-mutate', (_target, kind) => { seen.push({ kind, exists: existsSync(path) }) })

    await fs.writeText(await target(path), 'new')

    expect(seen).toEqual([{ kind: 'write', exists: false }])
    expect(await readFile(path, 'utf8')).toBe('new')
  })

  it('reports an update while the previous content is still on disk', async () => {
    const path = join(dir, 'existing.txt')
    await writeFile(path, 'old')
    const seen: { kind: FsMutationKind; content: string }[] = []
    ctx.on('fs/before-mutate', async (_target, kind) => { seen.push({ kind, content: await readFile(path, 'utf8') }) })

    await fs.writeText(await target(path), 'new')

    expect(seen).toEqual([{ kind: 'write', content: 'old' }])
    expect(await readFile(path, 'utf8')).toBe('new')
  })

  it('reports a raw-byte write as kind write, once', async () => {
    const path = join(dir, 'bytes.bin')
    let calls = 0
    ctx.on('fs/before-mutate', () => { calls += 1 })

    await fs.writeBytes(await target(path), new Uint8Array([1, 2, 3]))

    expect(calls).toBe(1)
    expect((await readFile(path)).equals(Buffer.from([1, 2, 3]))).toBe(true)
  })

  it('reports an edit with the original content still present', async () => {
    const path = join(dir, 'edit.txt')
    await writeFile(path, 'hello world')
    const seen: { kind: FsMutationKind; content: string }[] = []
    ctx.on('fs/before-mutate', async (_target, kind) => { seen.push({ kind, content: await readFile(path, 'utf8') }) })

    await fs.editText(await target(path), { oldString: 'world', newString: 'there', replaceAll: false })

    expect(seen).toEqual([{ kind: 'edit', content: 'hello world' }])
    expect(await readFile(path, 'utf8')).toBe('hello there')
  })

  it('reports a removal while the file still exists', async () => {
    const path = join(dir, 'remove.txt')
    await writeFile(path, 'gone')
    const seen: { kind: FsMutationKind; exists: boolean }[] = []
    ctx.on('fs/before-mutate', (_target, kind) => { seen.push({ kind, exists: existsSync(path) }) })

    await fs.remove(await target(path))

    expect(seen).toEqual([{ kind: 'remove', exists: true }])
    expect(existsSync(path)).toBe(false)
  })

  it('skips the event when validation rejects the mutation', async () => {
    const directory = join(dir, 'folder')
    await mkdir(directory)
    let calls = 0
    ctx.on('fs/before-mutate', () => { calls += 1 })

    await expect(fs.writeText(await target(directory), 'x')).rejects.toMatchObject({ code: 'FS_NOT_REGULAR_FILE' })
    await expect(fs.remove(await target(directory))).rejects.toMatchObject({ code: 'FS_NOT_REGULAR_FILE' })
    await expect(fs.editText(await target(join(dir, 'missing.txt')), { oldString: 'a', newString: 'b', replaceAll: false }))
      .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })

    expect(calls).toBe(0)
  })

  it('skips the event when the removal signal is already aborted', async () => {
    const path = join(dir, 'aborted.txt')
    await writeFile(path, 'x')
    const controller = new AbortController()
    controller.abort()
    let calls = 0
    ctx.on('fs/before-mutate', () => { calls += 1 })

    await expect(fs.remove(await target(path), undefined, controller.signal))
      .rejects.toMatchObject({ code: 'FS_ABORTED' })

    expect(calls).toBe(0)
    expect(await readFile(path, 'utf8')).toBe('x')
  })

  it('forwards the ambient actor', async () => {
    const path = join(dir, 'actor.txt')
    const actor = { tool: 'write' }
    const actors: (object | undefined)[] = []
    ctx.on('fs/before-mutate', (_target, _kind, seen) => { actors.push(seen) })

    await runWithFsMutationActor(actor, async () => fs.writeText(await target(path), 'x'))

    expect(actors).toEqual([actor])
  })
})

describe('fail-closed rejection', () => {
  it('does not create a file when a listener rejects', async () => {
    const path = join(dir, 'blocked.txt')
    ctx.on('fs/before-mutate', async () => { throw new Error('journal write failed') })

    await expect(fs.writeText(await target(path), 'x')).rejects.toThrow(/capture boundary rejected/)
    expect(existsSync(path)).toBe(false)
  })

  it('does not replace existing content when a listener rejects', async () => {
    const path = join(dir, 'blocked-update.txt')
    await writeFile(path, 'keep')
    ctx.on('fs/before-mutate', () => { throw new Error('journal write failed') })

    await expect(fs.writeText(await target(path), 'lost')).rejects.toThrow(/capture boundary rejected/)
    await expect(fs.writeBytes(await target(path), new Uint8Array([1]))).rejects.toThrow(/capture boundary rejected/)
    await expect(fs.editText(await target(path), { oldString: 'keep', newString: 'lost', replaceAll: false }))
      .rejects.toThrow(/capture boundary rejected/)
    expect(await readFile(path, 'utf8')).toBe('keep')
  })

  it('does not remove a file when a listener rejects', async () => {
    const path = join(dir, 'blocked-remove.txt')
    await writeFile(path, 'keep')
    ctx.on('fs/before-mutate', () => { throw new Error('journal write failed') })

    await expect(fs.remove(await target(path))).rejects.toThrow(/capture boundary rejected/)
    expect(await readFile(path, 'utf8')).toBe('keep')
  })
})
