/**
 * Failure paths of `move_file`, `copy_file`, and `file_info`: partial copies, a source that cannot be
 * removed after its copy, and metadata the backend cannot report. Faults are injected on the
 * mounted filesystem service so each branch runs against the real tree.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { FsError } from '@eddym06/traceagent-fs'
import { formatInfo } from '../src/path-ops.ts'
import { mountRealFs, resultText } from './real-fs-harness.ts'
import type { RealFs } from './real-fs-harness.ts'

let fixture: RealFs | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  await fixture?.dispose()
  fixture = undefined
})

async function exists(path: string): Promise<boolean> {
  return await stat(path).then(() => true, () => false)
}

async function tree(dir: string): Promise<void> {
  await mkdir(join(dir, 'src', 'sub'), { recursive: true })
  await mkdir(join(dir, 'src', 'empty'))
  await writeFile(join(dir, 'src', 'a.txt'), 'A')
  await writeFile(join(dir, 'src', 'sub', 'b.txt'), 'B')
}

describe('move_file on a file when the source cannot be removed', () => {
  it('deletes the fresh copy so no duplicate remains', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')
    const remove = ctx.fs.remove.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'remove').mockImplementation(async (target, expected, signal, policy) => {
      if (target.displayPath === join(dir, 'a.txt')) throw new FsError('source is locked', 'FS_IO_ERROR')
      return await remove(target, expected, signal, policy)
    })

    const result = await call('move_file', { from: 'a.txt', to: 'b.txt' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('source is locked')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('x')
    expect(await exists(join(dir, 'b.txt'))).toBe(false)
  })

  it('keeps a replaced destination and ignores a failing cleanup', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'a.txt'), 'new')
    await writeFile(join(dir, 'b.txt'), 'old')
    vi.spyOn(ctx.fs, 'remove').mockRejectedValue(new FsError('source is locked', 'FS_IO_ERROR'))

    const replaced = await call('move_file', { from: 'a.txt', to: 'b.txt', overwrite: true })
    expect(replaced.isError).toBe(true)
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('new')

    await writeFile(join(dir, 'c.txt'), 'c')
    const unremovable = await call('move_file', { from: 'c.txt', to: 'd.txt' })
    expect(unremovable.isError).toBe(true)
    expect(resultText(unremovable)).toContain('source is locked')
  })

  it('refuses a source and destination that resolve to the same path', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    const result = await call('move_file', { from: 'a.txt', to: './a.txt' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('resolve to the same path')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('x')
  })
})

describe('directory transfers that fail part way', () => {
  it('removes the partial copy and leaves the source untouched', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await tree(dir)
    const writeBytes = ctx.fs.writeBytes.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'writeBytes').mockImplementation(async (target, content, intent, signal, policy) => {
      if (target.displayPath.endsWith('b.txt')) throw new FsError('disk full', 'FS_IO_ERROR')
      return await writeBytes(target, content, intent, signal, policy)
    })

    const result = await call('copy_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('disk full')
    expect(await exists(join(dir, 'dst'))).toBe(false)
    expect(await readFile(join(dir, 'src', 'sub', 'b.txt'), 'utf8')).toBe('B')
  })

  it('reports the original error when the cleanup also fails', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await tree(dir)
    const writeBytes = ctx.fs.writeBytes.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'writeBytes').mockImplementation(async (target, content, intent, signal, policy) => {
      if (target.displayPath.endsWith('b.txt')) throw new FsError('disk full', 'FS_IO_ERROR')
      return await writeBytes(target, content, intent, signal, policy)
    })
    vi.spyOn(ctx.fs, 'remove').mockRejectedValue(new Error('locked'))
    vi.spyOn(ctx.fs, 'removeDir').mockRejectedValue(new Error('locked'))

    const result = await call('copy_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('disk full')
    expect(await readFile(join(dir, 'dst', 'a.txt'), 'utf8')).toBe('A')
  })

  it('says both trees exist when the source cannot be fully removed after a move', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await tree(dir)
    vi.spyOn(ctx.fs, 'removeDir').mockRejectedValue(new FsError('directory busy', 'FS_IO_ERROR'))

    const result = await call('move_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('Both trees now exist')
    expect(resultText(result)).toContain('directory busy')
    expect(await readFile(join(dir, 'dst', 'sub', 'b.txt'), 'utf8')).toBe('B')
  })

  it('renders a non-Error removal failure by its string form', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await tree(dir)
    vi.spyOn(ctx.fs, 'removeDir').mockRejectedValue('plain failure')

    const result = await call('move_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('plain failure')
  })

  it('copies entries whose backend reports no version', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await tree(dir)
    const listDir = ctx.fs.listDir.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'listDir').mockImplementation(async (target, signal) => {
      return (await listDir(target, signal)).map(({ version: _version, ...entry }) => entry)
    })

    const result = await call('copy_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(false)
    expect(await readFile(join(dir, 'dst', 'sub', 'b.txt'), 'utf8')).toBe('B')
  })
})

describe('presentation of the path tools', () => {
  it('titles each call with its paths', async () => {
    fixture = await mountRealFs({})
    const { ctx } = fixture
    const present = (name: string, args: unknown) => ctx.tools.get(name)?.presentCall?.(args)

    expect(present('move_file', { from: 'a', to: 'b' })).toEqual({ card: 'generic', title: 'Move a → b', kind: 'move', locations: [{ path: 'a' }, { path: 'b' }] })
    expect(present('copy_file', { from: 'a', to: 'b' })).toEqual({ card: 'generic', title: 'Copy a → b', kind: 'copy', locations: [{ path: 'a' }, { path: 'b' }] })
    expect(present('make_dir', { path: 'd' })).toEqual({ card: 'generic', title: 'Create directory d', kind: 'edit', locations: [{ path: 'd' }] })
    expect(present('file_info', { path: 'p' })).toEqual({ card: 'generic', title: 'Inspect p', kind: 'read', locations: [{ path: 'p' }] })
  })
})

describe('file_info metadata edge cases', () => {
  it('resolves relative paths against the calling session workspace', async () => {
    fixture = await mountRealFs({})
    const { dir, ctx } = fixture
    await writeFile(join(dir, 'a.txt'), 'hello')
    const agent = { session: { header: { cwd: dir } } } as never

    const result = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: ToolCallId('path-ops-faults-1'),
      name: 'file_info',
      arguments: { path: 'a.txt' },
      agent,
    })

    expect(resultText(result)).toBe(`${join(dir, 'a.txt')}\nType: file\nSize: 5 bytes`)
  })

  it('omits the size when the backend does not report one', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'a.txt'), 'hello')
    const lstat = ctx.fs.lstat.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'lstat').mockImplementation(async (path, options, signal) => {
      const info = await lstat(path, options, signal)
      if (info === undefined) return info
      const { size: _size, ...rest } = info
      return rest
    })

    expect(resultText(await call('file_info', { path: 'a.txt' }))).toBe(`${join(dir, 'a.txt')}\nType: file`)
  })

  it('reports a link whose target is gone as missing', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    const lstat = ctx.fs.lstat.bind(ctx.fs)
    vi.spyOn(ctx.fs, 'lstat').mockImplementation(async (path, options, signal) => {
      if (path === 'dangling') return { type: 'symlink' } as never
      return await lstat(path, options, signal)
    })

    const text = resultText(await call('file_info', { path: 'dangling' }))

    expect(text).toBe(`${join(dir, 'dangling')}\nType: symlink\nLinks to: ${join(dir, 'dangling')} (missing)`)
  })

  it('renders a directory count without a subdirectory count', () => {
    expect(formatInfo({ path: '/d', exists: true, type: 'directory', files: 1 })).toBe('/d\nType: directory\nContains: 1 file, 0 subdirectories')
  })
})
