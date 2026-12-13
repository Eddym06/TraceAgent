import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { expect, it, vi } from 'vitest'
import { resolveJournalExclusions } from '../src/change-journal.ts'
import { captureExternalSnapshot, changedFiles, externalPathSkipped } from '../src/external-snapshot.ts'

it('reuses unchanged bytes and never captures excluded assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-shell-snapshot-'))
  const ctx = new Context()
  try {
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await mkdir(join(root, '.venv'))
    await writeFile(join(root, '.venv', 'library.py'), 'library')
    await writeFile(join(root, 'weights.pt'), 'model')
    await writeFile(join(root, 'a.txt'), 'a')
    await writeFile(join(root, 'b.txt'), 'b')
    const limits = { maxFiles: 10, maxBytes: 1024, maxFileBytes: 1024 }
    const exclusions = resolveJournalExclusions(undefined)
    const before = await captureExternalSnapshot(ctx.fs, root, limits, exclusions)
    expect([...before.entries.keys()]).toEqual(['a.txt', 'b.txt'])
    await writeFile(join(root, 'a.txt'), 'changed')
    const reads = vi.spyOn(ctx.fs, 'readBytes')
    const after = await captureExternalSnapshot(ctx.fs, root, limits, exclusions, undefined, before)
    expect(reads).toHaveBeenCalledTimes(1)
    expect(after.entries.get('b.txt')?.bytes).toBe(before.entries.get('b.txt')?.bytes)
    expect(after.entries.get('a.txt')?.hash).not.toBe(before.entries.get('a.txt')?.hash)
    expect(changedFiles(before, after)).toEqual([{ path: 'a.txt', change: 'modified' }])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

it('never enters the data home that sits inside the workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-shell-home-'))
  const ctx = new Context()
  try {
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await mkdir(join(root, 'state', 'bin'), { recursive: true })
    await writeFile(join(root, 'state', 'bin', 'tool'), 'x')
    await mkdir(join(root, 'src', 'state'), { recursive: true })
    await writeFile(join(root, 'src', 'state', 'kept.txt'), 'y')
    const limits = { maxFiles: 10, maxBytes: 1024, maxFileBytes: 1024 }
    const taken = await captureExternalSnapshot(ctx.fs, root, limits, resolveJournalExclusions(undefined), undefined, undefined, join(root, 'state'))
    expect([...taken.entries.keys()]).toEqual(['src/state/kept.txt'])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

it('treats a skipped ancestor as unknown', () => {
  expect(externalPathSkipped('folder/file.txt', new Set(['folder']))).toBe(true)
  expect(externalPathSkipped('other/file.txt', new Set(['folder']))).toBe(false)
})

it('names changes to files too large to read, and never to files it could not classify', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-shell-unread-'))
  const ctx = new Context()
  try {
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await writeFile(join(root, 'big.txt'), 'x'.repeat(64))
    await writeFile(join(root, 'gone.txt'), 'g'.repeat(64))
    const limits = { maxFiles: 10, maxBytes: 1024, maxFileBytes: 8 }
    const exclusions = resolveJournalExclusions(undefined)
    const before = await captureExternalSnapshot(ctx.fs, root, limits, exclusions)
    await writeFile(join(root, 'big.txt'), 'y'.repeat(80))
    await rm(join(root, 'gone.txt'))
    await writeFile(join(root, 'new.txt'), 'n'.repeat(64))
    const after = await captureExternalSnapshot(ctx.fs, root, limits, exclusions, undefined, before)
    expect(changedFiles(before, after)).toEqual([
      { path: 'big.txt', change: 'modified' },
      { path: 'gone.txt', change: 'deleted' },
      { path: 'new.txt', change: 'created' },
    ])
    const unknown = { entries: new Map(), unread: new Map(), skipped: new Set(['new.txt']) }
    expect(changedFiles(unknown, after).map(file => file.path)).not.toContain('new.txt')
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
