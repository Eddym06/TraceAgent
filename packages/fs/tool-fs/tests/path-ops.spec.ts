/**
 * `move_file`, `copy_file`, `make_dir`, and `file_info` over the real local backend in a private
 * temporary directory. Assertions read the directory back rather than trusting tool messages.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { formatInfo, formatTransfer, parseTransferArgs } from '../src/path-ops.ts'
import { mountRealFs, resultText } from './real-fs-harness.ts'
import type { RealFs } from './real-fs-harness.ts'

let fixture: RealFs | undefined

afterEach(async () => {
  await fixture?.dispose()
  fixture = undefined
})

async function exists(path: string): Promise<boolean> {
  return await stat(path).then(() => true, () => false)
}

async function canSymlink(directory: string): Promise<boolean> {
  return await symlink(join(directory, 'probe-target'), join(directory, 'probe-link')).then(() => true, () => false)
}

describe('argument parsing and formatting', () => {
  it('rejects blank and identical paths', () => {
    expect(() => parseTransferArgs({ from: ' ', to: 'b' }, 'move_file')).toThrow('from must be a non-empty string')
    expect(() => parseTransferArgs({ from: 'a', to: '' }, 'move_file')).toThrow('to must be a non-empty string')
    expect(() => parseTransferArgs({ from: 'a', to: 'a' }, 'copy_file')).toThrow('same path')
    expect(parseTransferArgs({ from: 'a', to: 'b' }, 'copy_file')).toEqual({ from: 'a', to: 'b' })
  })

  it('formats transfers and info', () => {
    expect(formatTransfer({ operation: 'move', kind: 'file', from: '/a', to: '/b', files: 1, directories: 0, replaced: true }))
      .toBe('Moved file\nfrom: /a\nto: /b\nan existing file at the destination was replaced')
    expect(formatTransfer({ operation: 'copy', kind: 'directory', from: '/a', to: '/b', files: 1, directories: 1, replaced: false }))
      .toBe('Copied directory (1 file, 1 subdirectory)\nfrom: /a\nto: /b')
    expect(formatInfo({ path: '/x', exists: false, type: 'missing' })).toBe('/x\nDoes not exist')
    expect(formatInfo({ path: '/d', exists: true, type: 'directory', files: 2, directories: 0 })).toBe('/d\nType: directory\nContains: 2 files, 0 subdirectories')
    expect(formatInfo({ path: '/f', exists: true, type: 'file', size: 5 })).toBe('/f\nType: file\nSize: 5 bytes')
    expect(formatInfo({ path: '/l', exists: true, type: 'symlink', linksTo: '/t (file)' })).toBe('/l\nType: symlink\nLinks to: /t (file)')
  })
})

describe('move_file on a file', () => {
  it('renames in place and creates missing parent directories', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'hello\n')

    const renamed = await call('move_file', { from: 'a.txt', to: 'b.txt' })
    expect(renamed.isError).toBe(false)
    expect(resultText(renamed)).toContain('Moved file')
    expect(await exists(join(dir, 'a.txt'))).toBe(false)
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('hello\n')

    const moved = await call('move_file', { from: 'b.txt', to: 'deep/er/c.txt' })
    expect(moved.isError).toBe(false)
    expect(await readFile(join(dir, 'deep', 'er', 'c.txt'), 'utf8')).toBe('hello\n')
  })

  it('moves binary content byte for byte', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    const bytes = Buffer.from([0, 255, 1, 254, 0, 128])
    await writeFile(join(dir, 'blob.bin'), bytes)

    expect((await call('move_file', { from: 'blob.bin', to: 'moved.bin' })).isError).toBe(false)

    expect((await readFile(join(dir, 'moved.bin'))).equals(bytes)).toBe(true)
  })

  it('refuses an existing destination unless overwrite is true', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'new')
    await writeFile(join(dir, 'b.txt'), 'old')

    const refused = await call('move_file', { from: 'a.txt', to: 'b.txt' })
    expect(refused.isError).toBe(true)
    expect(resultText(refused)).toContain('overwrite: true')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('new')
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('old')

    const replaced = await call('move_file', { from: 'a.txt', to: 'b.txt', overwrite: true })
    expect(replaced.isError).toBe(false)
    expect(resultText(replaced)).toContain('was replaced')
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('new')
    expect(await exists(join(dir, 'a.txt'))).toBe(false)
  })

  it('reports a missing source and a destination that is a directory', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')
    await mkdir(join(dir, 'folder'))

    const missing = await call('move_file', { from: 'nope.txt', to: 'x.txt' })
    expect(missing.isError).toBe(true)
    expect(resultText(missing)).toContain('does not exist')

    const into = await call('move_file', { from: 'a.txt', to: 'folder', overwrite: true })
    expect(into.isError).toBe(true)
    expect(resultText(into)).toContain('already exists')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('x')
  })

  it('fires the capture boundary for the destination write and the source removal', async () => {
    fixture = await mountRealFs({})
    const { dir, call, ctx } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')
    const seen: string[] = []
    ctx.on('fs/before-mutate', (target, kind) => { seen.push(`${kind}:${target.displayPath}`) })

    await call('move_file', { from: 'a.txt', to: 'b.txt' })

    expect(seen).toEqual([`write:${join(dir, 'b.txt')}`, `remove:${join(dir, 'a.txt')}`])
  })

  it('refuses a symbolic link as the source', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    if (!await canSymlink(dir)) return
    await writeFile(join(dir, 'real.txt'), 'x')
    await symlink(join(dir, 'real.txt'), join(dir, 'link.txt'))

    const result = await call('move_file', { from: 'link.txt', to: 'moved.txt' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('symbolic link')
    expect(await exists(join(dir, 'link.txt'))).toBe(true)
  })

  it('refuses a file larger than the configured bound', async () => {
    fixture = await mountRealFs({ pathOpsMaxFileBytes: 4 })
    const { dir, call } = fixture
    await writeFile(join(dir, 'big.txt'), '0123456789')

    const result = await call('move_file', { from: 'big.txt', to: 'moved.txt' })

    expect(result.isError).toBe(true)
    expect(await exists(join(dir, 'big.txt'))).toBe(true)
    expect(await exists(join(dir, 'moved.txt'))).toBe(false)
  })
})

describe('move_file and copy_file on a directory', () => {
  async function tree(dir: string): Promise<void> {
    await mkdir(join(dir, 'src', 'sub'), { recursive: true })
    await mkdir(join(dir, 'src', 'empty'))
    await writeFile(join(dir, 'src', 'a.txt'), 'A')
    await writeFile(join(dir, 'src', 'sub', 'b.txt'), 'B')
  }

  it('renames a whole directory tree including empty subdirectories', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await tree(dir)

    const result = await call('move_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(false)
    expect(resultText(result)).toContain('Moved directory (2 files, 2 subdirectories)')
    expect(await exists(join(dir, 'src'))).toBe(false)
    expect(await readFile(join(dir, 'dst', 'a.txt'), 'utf8')).toBe('A')
    expect(await readFile(join(dir, 'dst', 'sub', 'b.txt'), 'utf8')).toBe('B')
    expect(await exists(join(dir, 'dst', 'empty'))).toBe(true)
  })

  it('copies a directory and leaves the original untouched', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await tree(dir)

    const result = await call('copy_file', { from: 'src', to: 'copy' })

    expect(result.isError).toBe(false)
    expect(await readFile(join(dir, 'src', 'sub', 'b.txt'), 'utf8')).toBe('B')
    expect(await readFile(join(dir, 'copy', 'sub', 'b.txt'), 'utf8')).toBe('B')
  })

  it('copies a single file and keeps the source', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    expect((await call('copy_file', { from: 'a.txt', to: 'b.txt' })).isError).toBe(false)

    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('x')
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('x')
  })

  it('refuses an existing destination directory and moving a directory into itself', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await tree(dir)
    await mkdir(join(dir, 'taken'))

    const taken = await call('move_file', { from: 'src', to: 'taken' })
    expect(taken.isError).toBe(true)
    expect(resultText(taken)).toContain('already exists')

    const inside = await call('move_file', { from: 'src', to: 'src/sub/inner' })
    expect(inside.isError).toBe(true)
    expect(resultText(inside)).toContain('into itself')
    expect(await exists(join(dir, 'src', 'a.txt'))).toBe(true)
  })

  it('refuses a tree with more entries than the configured bound and changes nothing', async () => {
    fixture = await mountRealFs({ pathOpsMaxEntries: 2 })
    const { dir, call } = fixture
    await tree(dir)

    const result = await call('move_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('more than 2 entries')
    expect(await exists(join(dir, 'dst'))).toBe(false)
    expect(await exists(join(dir, 'src', 'a.txt'))).toBe(true)
  })

  it('refuses a tree that holds a symbolic link before copying anything', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    if (!await canSymlink(dir)) return
    await tree(dir)
    await symlink(join(dir, 'src', 'a.txt'), join(dir, 'src', 'link.txt'))

    const result = await call('move_file', { from: 'src', to: 'dst' })

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('symbolic link')
    expect(await exists(join(dir, 'dst'))).toBe(false)
    expect(await exists(join(dir, 'src', 'a.txt'))).toBe(true)
  })
})

describe('make_dir', () => {
  it('creates nested directories and is idempotent', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture

    const first = await call('make_dir', { path: 'a/b/c' })
    expect(first.isError).toBe(false)
    expect(resultText(first)).toBe(`Created directory\n${join(dir, 'a', 'b', 'c')}`)
    expect((await stat(join(dir, 'a', 'b', 'c'))).isDirectory()).toBe(true)

    const again = await call('make_dir', { path: 'a/b/c' })
    expect(again.isError).toBe(false)
    expect(resultText(again)).toContain('already exists')
  })

  it('refuses a path that is a file and a blank path', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'f.txt'), 'x')

    const onFile = await call('make_dir', { path: 'f.txt' })
    expect(onFile.isError).toBe(true)
    expect(resultText(onFile)).toContain('already exists')

    const underFile = await call('make_dir', { path: 'f.txt/child' })
    expect(underFile.isError).toBe(true)

    expect((await call('make_dir', { path: '  ' })).isError).toBe(true)
  })
})

describe('file_info', () => {
  it('describes a file, a directory, and a missing path', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'hello')
    await mkdir(join(dir, 'd', 'inner'), { recursive: true })
    await writeFile(join(dir, 'd', 'x.txt'), '1')

    expect(resultText(await call('file_info', { path: 'a.txt' }))).toBe(`${join(dir, 'a.txt')}\nType: file\nSize: 5 bytes`)
    expect(resultText(await call('file_info', { path: 'd' }))).toBe(`${join(dir, 'd')}\nType: directory\nContains: 1 file, 1 subdirectory`)
    expect(resultText(await call('file_info', { path: 'nope' }))).toBe(`${join(dir, 'nope')}\nDoes not exist`)
    expect((await call('file_info', { path: '' })).isError).toBe(true)
  })

  it('names the target of a symbolic link', async () => {
    fixture = await mountRealFs({})
    const { dir, call } = fixture
    if (!await canSymlink(dir)) return
    await writeFile(join(dir, 'real.txt'), 'x')
    await symlink(join(dir, 'real.txt'), join(dir, 'link.txt'))

    const text = resultText(await call('file_info', { path: 'link.txt' }))

    expect(text).toContain('Type: symlink')
    expect(text).toContain('(file)')
  })
})

describe('under a read-only sandbox', () => {
  it('denies every mutating path tool and leaves the tree untouched', async () => {
    fixture = await mountRealFs({ sandbox: 'read-only' })
    const { dir, call } = fixture
    await writeFile(join(dir, 'a.txt'), 'x')

    for (const [name, args] of [
      ['move_file', { from: 'a.txt', to: 'b.txt' }],
      ['copy_file', { from: 'a.txt', to: 'b.txt' }],
      ['make_dir', { path: 'newdir' }],
    ] as const) {
      const result = await call(name, args)
      expect(result.isError, name).toBe(true)
    }
    expect(await exists(join(dir, 'a.txt'))).toBe(true)
    expect(await exists(join(dir, 'b.txt'))).toBe(false)
    expect(await exists(join(dir, 'newdir'))).toBe(false)
  })
})
