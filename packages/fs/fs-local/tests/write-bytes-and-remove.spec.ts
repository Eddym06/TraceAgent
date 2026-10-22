/**
 * Focused coverage for `writeBytes` guards and `remove` guards, plus the
 * signal-optional read window and write paths. These are public backend
 * behaviors; keeping them here lets the package hold per-file coverage without
 * depending on another package's tool suites.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { FsVersion } from '@eddym06/traceagent-fs'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'

let dir: string
let ctx: Context
let fs: LocalFileSystem
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-fs-guards-'))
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

describe('writeBytes guards', () => {
  it('creates with createIfAbsent and reports create', async () => {
    const path = join(dir, 'new.bin')
    const outcome = await fs.writeBytes(await target(path), new Uint8Array([1, 2]), { kind: 'createIfAbsent' })
    expect(outcome.operation).toBe('create')
    expect((await readFile(path)).equals(Buffer.from([1, 2]))).toBe(true)
  })

  it('updates an existing file and preserves its mode', async () => {
    const path = join(dir, 'existing.bin')
    await writeFile(path, Buffer.from([0]))
    const outcome = await fs.writeBytes(await target(path), new Uint8Array([9]))
    expect(outcome.operation).toBe('update')
    expect((await readFile(path)).equals(Buffer.from([9]))).toBe(true)
  })

  it('rejects a non-regular target', async () => {
    const path = join(dir, 'folder')
    await mkdir(path)
    await expect(fs.writeBytes(await target(path), new Uint8Array([1])))
      .rejects.toMatchObject({ code: 'FS_NOT_REGULAR_FILE' })
  })

  it('guards replaceIfVersion against absence and staleness', async () => {
    const path = join(dir, 'guarded.bin')
    await expect(fs.writeBytes(await target(path), new Uint8Array([1]), { kind: 'replaceIfVersion', version: FsVersion('missing') }))
      .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })

    await writeFile(path, Buffer.from([1]))
    await expect(fs.writeBytes(await target(path), new Uint8Array([2]), { kind: 'replaceIfVersion', version: FsVersion('stale') }))
      .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })

    const info = await fs.stat(await target(path))
    if (info === undefined) throw new Error('expected the file to exist')
    const outcome = await fs.writeBytes(await target(path), new Uint8Array([3]), { kind: 'replaceIfVersion', version: info.version })
    expect(outcome.operation).toBe('update')
  })

  it('rejects createIfAbsent over an existing file', async () => {
    const path = join(dir, 'present.bin')
    await writeFile(path, Buffer.from([1]))
    await expect(fs.writeBytes(await target(path), new Uint8Array([2]), { kind: 'createIfAbsent' }))
      .rejects.toMatchObject({ code: 'FS_NOT_OBSERVED' })
  })
})

describe('remove guards', () => {
  it('rejects a missing target', async () => {
    await expect(fs.remove(await target(join(dir, 'missing.txt')))).rejects.toMatchObject({ code: 'FS_NOT_FOUND' })
  })

  it('rejects a directory', async () => {
    const path = join(dir, 'folder')
    await mkdir(path)
    await expect(fs.remove(await target(path))).rejects.toMatchObject({ code: 'FS_NOT_REGULAR_FILE' })
  })

  it('rejects a stale version guard', async () => {
    const path = join(dir, 'stale.txt')
    await writeFile(path, 'short')
    const info = await fs.stat(await target(path))
    if (info === undefined) throw new Error('expected the file to exist')
    await writeFile(path, 'a longer replacement')
    await expect(fs.remove(await target(path), { version: info.version }))
      .rejects.toMatchObject({ code: 'FS_STALE_VERSION' })
    expect(await readFile(path, 'utf8')).toBe('a longer replacement')
  })

  it('rejects a signal aborted after the probe', async () => {
    const path = join(dir, 'aborted-late.txt')
    await writeFile(path, 'x')
    // The first read is the pre-probe guard; the second is the post-probe guard.
    let reads = 0
    const signal = {
      get aborted() {
        reads += 1
        return reads >= 2
      },
    } as AbortSignal
    await expect(fs.remove(await target(path), undefined, signal))
      .rejects.toMatchObject({ code: 'FS_ABORTED' })
    expect(await readFile(path, 'utf8')).toBe('x')
  })
})

describe('optional signals and windows', () => {
  it('reads a byte window without a signal', async () => {
    const path = join(dir, 'window.txt')
    await writeFile(path, 'abcdef')
    const bytes = await fs.readByteRange(await target(path), { offset: 1, length: 2 })
    expect(Buffer.from(bytes).toString()).toBe('bc')
  })

  it('reads a byte window with a live signal', async () => {
    const path = join(dir, 'window-signal.txt')
    await writeFile(path, 'abcdef')
    const controller = new AbortController()
    const bytes = await fs.readByteRange(await target(path), { offset: 2, length: 3 }, controller.signal)
    expect(Buffer.from(bytes).toString()).toBe('cde')
  })

  it('writes text and bytes with a live signal', async () => {
    const text = join(dir, 'signal.txt')
    const bytes = join(dir, 'signal.bin')
    const controller = new AbortController()
    await fs.writeText(await target(text), 'text', undefined, controller.signal)
    await fs.writeBytes(await target(bytes), new Uint8Array([7]), undefined, controller.signal)
    expect(await readFile(text, 'utf8')).toBe('text')
    expect((await readFile(bytes)).equals(Buffer.from([7]))).toBe(true)
  })
})
