import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { countChangedLines, createCheckpointStore, diffManifests } from '../src/index.ts'

const temporaryPaths: string[] = []

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('reports additions, modifications, deletions, exact line deltas, and unambiguous renames', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-diff-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(root)
  await writeFile(join(root, 'edit.txt'), 'one\ntwo\nthree\n')
  await writeFile(join(root, 'delete.txt'), 'gone\n')
  await writeFile(join(root, 'rename.txt'), 'same\n')
  const store = await createCheckpointStore({ storePath: join(parent, 'store') })
  const base = await store.capture({ roots: [root], branchId: 'branch', sessionId: 'session' })

  await writeFile(join(root, 'edit.txt'), 'one\nchanged\nthree\n')
  await rm(join(root, 'delete.txt'))
  await rm(join(root, 'rename.txt'))
  await writeFile(join(root, 'added.txt'), 'new\n')
  await writeFile(join(root, 'moved.txt'), 'same\n')
  const head = await store.capture({ roots: [root], branchId: 'branch', sessionId: 'session' })

  await expect(diffManifests(store, base, head)).resolves.toEqual({
    entries: [
      { rootIndex: 0, path: 'added.txt', status: 'added', linesAdded: 1 },
      { rootIndex: 0, path: 'delete.txt', status: 'deleted', linesRemoved: 1 },
      { rootIndex: 0, path: 'edit.txt', status: 'modified', linesAdded: 1, linesRemoved: 1 },
      { rootIndex: 0, path: 'moved.txt', oldPath: 'rename.txt', status: 'renamed' },
    ],
    totalLinesAdded: 2,
    totalLinesRemoved: 2,
  })
})

it('omits line counts for binary and files above the line-diff limit', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-diff-limit-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(root)
  await writeFile(join(root, 'large.txt'), 'a'.repeat(600 * 1024))
  await writeFile(join(root, 'image.bin'), Buffer.from([0, 1, 2]))
  const store = await createCheckpointStore({ storePath: join(parent, 'store') })
  const base = await store.capture({ roots: [root], branchId: 'branch', sessionId: 'session' })

  await writeFile(join(root, 'large.txt'), 'b'.repeat(600 * 1024))
  await writeFile(join(root, 'image.bin'), Buffer.from([0, 1, 3]))
  const head = await store.capture({ roots: [root], branchId: 'branch', sessionId: 'session' })
  const result = await diffManifests(store, base, head)
  expect(result.entries).toEqual([
    { rootIndex: 0, path: 'image.bin', status: 'modified' },
    { rootIndex: 0, path: 'large.txt', status: 'modified' },
  ])
  expect(result.totalLinesAdded).toBe(0)
  expect(result.totalLinesRemoved).toBe(0)
})

it('counts the lines between two versions and refuses to guess', () => {
  const utf8 = (text: string): Uint8Array => Buffer.from(text, 'utf8')
  expect(countChangedLines(utf8('one\ntwo\n'), utf8('one\nTWO\nthree\n'))).toEqual({ added: 2, removed: 1 })
  // A side that is absent counts as empty: a created or deleted file has one side only.
  expect(countChangedLines(undefined, utf8('a\nb\n'))).toEqual({ added: 2, removed: 0 })
  expect(countChangedLines(utf8('a\nb\n'), undefined)).toEqual({ added: 0, removed: 2 })
  // Identical content is a real measurement of nothing.
  expect(countChangedLines(utf8('same\n'), utf8('same\n'))).toEqual({ added: 0, removed: 0 })
  // Binary or oversized sides are unmeasurable, never zero.
  expect(countChangedLines(utf8('text'), Buffer.from([0, 1, 2]))).toBeUndefined()
  expect(countChangedLines(utf8('a'.repeat(600 * 1024)), utf8('b'))).toBeUndefined()
})
