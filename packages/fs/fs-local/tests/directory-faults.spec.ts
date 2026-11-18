/**
 * Operating-system failures inside `makeDir` and `removeDir`: a permission refusal and an
 * unexpected fault between the probe and the system call. The system calls are replaced because
 * these states cannot be arranged portably on a real tree.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'

const calls = vi.hoisted(() => ({ failure: undefined as unknown }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const failing = <A extends unknown[], R>(real: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    const failure = calls.failure
    calls.failure = undefined
    if (failure !== undefined) throw failure
    return await real(...args)
  }
  return { ...actual, mkdir: failing(actual.mkdir), rmdir: failing(actual.rmdir) }
})

let dir: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  dir = await mkdtemp(join(await realpath(tmpdir()), 'ta-fs-dir-faults-'))
  ctx = new Context()
  fiber = await ctx.plugin(LocalFileSystem, { cwd: dir })
})

afterEach(async () => {
  calls.failure = undefined
  await fiber.dispose()
  await rm(dir, { recursive: true, force: true })
})

function fault(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

describe('makeDir', () => {
  it.each([['EACCES', 'FS_PERMISSION_DENIED'], ['EPERM', 'FS_PERMISSION_DENIED'], ['EIO', 'FS_IO_ERROR']])('maps %s to %s', async (code, kind) => {
    const target = await ctx.fs.resolve('a/b')
    calls.failure = fault(code, 'refused')

    await expect(ctx.fs.makeDir(target)).rejects.toMatchObject({ code: kind })
  })

  it('describes a thrown non-Error by its string form', async () => {
    const target = await ctx.fs.resolve('a/b')
    calls.failure = 'plain failure'

    await expect(ctx.fs.makeDir(target)).rejects.toThrow('plain failure')
  })
})

describe('removeDir', () => {
  it('maps a fault other than a populated directory to FS_IO_ERROR', async () => {
    await ctx.fs.makeDir(await ctx.fs.resolve('empty'))
    const target = await ctx.fs.resolve('empty')
    calls.failure = fault('EBUSY', 'busy')

    await expect(ctx.fs.removeDir(target)).rejects.toMatchObject({ code: 'FS_IO_ERROR' })
  })

  it('describes a thrown non-Error by its string form', async () => {
    await ctx.fs.makeDir(await ctx.fs.resolve('empty'))
    const target = await ctx.fs.resolve('empty')
    calls.failure = 'plain failure'

    await expect(ctx.fs.removeDir(target)).rejects.toThrow('plain failure')
  })
})
