/**
 * `makeDir` and `removeDir` on the local backend in a private temporary directory: creation is
 * idempotent, links and files are refused, and removal accepts only an empty directory.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { FileSystem } from '@eddym06/traceagent-fs'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'

let dir: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let fs: LocalFileSystem

beforeEach(async () => {
  dir = await mkdtemp(join(await realpath(tmpdir()), 'ta-fs-dirs-'))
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

describe('FileSystem defaults', () => {
  it('report directory operations as unsupported on a backend that does not override them', async () => {
    const bare = Object.create(FileSystem.prototype) as FileSystem
    const at = { targetKey: '/x', displayPath: '/x' } as unknown as FsTarget

    await expect(bare.makeDir(at)).rejects.toMatchObject({ code: 'FS_UNSUPPORTED' })
    await expect(bare.removeDir(at)).rejects.toMatchObject({ code: 'FS_UNSUPPORTED' })
  })
})

describe('makeDir', () => {
  it('creates nested directories once and reports an existing one as unchanged', async () => {
    expect(await fs.makeDir(await target('a/b/c'))).toBe(true)
    expect((await stat(join(dir, 'a', 'b', 'c'))).isDirectory()).toBe(true)
    expect(await fs.makeDir(await target('a/b/c'))).toBe(false)
  })

  it('refuses a path that is a file, a path below a file, and an aborted call', async () => {
    await writeFile(join(dir, 'f.txt'), 'x')

    await expect(fs.makeDir(await target('f.txt'))).rejects.toMatchObject({ code: 'FS_EXISTS' })
    // Resolution refuses a path below a file first; a target built behind its back still gets a typed error.
    await expect(target('f.txt/child')).rejects.toThrow('a parent path segment is not a directory')
    const below = join(dir, 'f.txt', 'child')
    await expect(fs.makeDir({ targetKey: below, displayPath: below } as unknown as FsTarget)).rejects.toMatchObject({ code: 'FS_IO_ERROR' })
    const aborted = AbortSignal.abort()
    await expect(fs.makeDir(await target('later'), aborted)).rejects.toMatchObject({ code: 'FS_ABORTED' })
  })

  it('refuses a symbolic link at the path', async () => {
    await mkdir(join(dir, 'real'))
    const linked = await symlink(join(dir, 'real'), join(dir, 'link'), 'junction').then(() => true, () => false)
    if (!linked) return

    await expect(fs.makeDir({ targetKey: join(dir, 'link'), displayPath: join(dir, 'link') } as unknown as FsTarget))
      .rejects.toMatchObject({ code: 'FS_EXISTS' })
  })
})

describe('removeDir', () => {
  it('removes an empty directory', async () => {
    await mkdir(join(dir, 'empty'))

    await fs.removeDir(await target('empty'))

    expect(await stat(join(dir, 'empty')).then(() => true, () => false)).toBe(false)
  })

  it('refuses a missing path, a file, a populated directory, and an aborted call', async () => {
    await writeFile(join(dir, 'f.txt'), 'x')
    await mkdir(join(dir, 'full'))
    await writeFile(join(dir, 'full', 'inner.txt'), 'x')

    await expect(fs.removeDir(await target('nope'))).rejects.toMatchObject({ code: 'FS_NOT_FOUND' })
    await expect(fs.removeDir(await target('f.txt'))).rejects.toMatchObject({ code: 'FS_NOT_DIRECTORY' })
    await expect(fs.removeDir(await target('full'))).rejects.toMatchObject({ code: 'FS_NOT_EMPTY' })
    await expect(fs.removeDir(await target('full'), AbortSignal.abort())).rejects.toMatchObject({ code: 'FS_ABORTED' })
    expect(await stat(join(dir, 'full', 'inner.txt')).then(() => true, () => false)).toBe(true)
  })
})
