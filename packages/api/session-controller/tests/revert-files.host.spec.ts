import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { revertFiles, type RevertFilesPlan } from '../src/revert-files.ts'

const temporaryPaths: string[] = []

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, {
    recursive: true, force: true, maxRetries: 10, retryDelay: 50,
  })))
})

/** A workspace captured at "turn start" and then edited, the way an Agent turn leaves it. */
async function scenario() {
  const parent = await mkdtemp(join(tmpdir(), 'ta-revert-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(join(root, 'src'), { recursive: true })
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1\n')
  await writeFile(join(root, 'run.sh'), '#!/bin/sh\n')
  await chmod(join(root, 'run.sh'), 0o755)
  const store = await createCheckpointStore({ storePath: join(parent, 'store') })
  const manifest = await store.capture({ roots: [root], branchId: 's', sessionId: 's' })
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 2\nexport const b = 3\n')
  await writeFile(join(root, 'run.sh'), 'changed\n')
  await chmod(join(root, 'run.sh'), 0o644)
  await writeFile(join(root, 'src', 'new.ts'), 'created by the turn\n')
  const plan: RevertFilesPlan = {
    store, manifestId: manifest.id, physicalRoot: root, logicalRoot: '/home/user/project', backupDir: join(parent, 'backup'),
  }
  return { parent, root, plan }
}

describe('revertFiles', () => {
  it('restores edited files, keeps the executable bit, and deletes files the turn created', async () => {
    const { root, plan } = await scenario()
    const result = await revertFiles(plan, ['src/a.ts', join(root, 'run.sh'), 'src/new.ts'])
    expect(result).toEqual({ reverted: ['src/a.ts', join(root, 'run.sh'), 'src/new.ts'], failed: [] })
    expect(await readFile(join(root, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1\n')
    expect(await readFile(join(root, 'run.sh'), 'utf8')).toBe('#!/bin/sh\n')
    // NTFS has no POSIX mode bits, so only a POSIX host can prove the bit survived.
    if (process.platform !== 'win32') {
      expect((await stat(join(root, 'run.sh'))).mode & 0o111).not.toBe(0)
    }
    await expect(stat(join(root, 'src', 'new.ts'))).rejects.toThrow()
  })

  it('copies each file to the backup directory before changing it', async () => {
    const { plan } = await scenario()
    await revertFiles(plan, ['src/a.ts', 'src/new.ts'])
    expect(await readFile(join(plan.backupDir, 'src', 'a.ts'), 'utf8')).toBe('export const a = 2\nexport const b = 3\n')
    expect(await readFile(join(plan.backupDir, 'src', 'new.ts'), 'utf8')).toBe('created by the turn\n')
  })

  it('accepts absolute paths under the logical root and treats an already-missing created file as restored', async () => {
    const { root, plan } = await scenario()
    await rm(join(root, 'src', 'new.ts'))
    const result = await revertFiles(plan, ['/home/user/project/src/new.ts'])
    expect(result.reverted).toEqual(['/home/user/project/src/new.ts'])
  })

  it('restores a file whose directory the turn deleted', async () => {
    const { root, plan } = await scenario()
    await rm(join(root, 'src'), { recursive: true })
    const result = await revertFiles(plan, ['src/a.ts'])
    expect(result.failed).toEqual([])
    expect(await readFile(join(root, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1\n')
  })

  it('refuses paths outside the workspace, directories, and links that lead out of the root', async () => {
    const { parent, root, plan } = await scenario()
    const outside = join(parent, 'outside')
    await mkdir(outside)
    await symlink(outside, join(root, 'linked'))
    const result = await revertFiles(plan, ['../escape.txt', '/etc/passwd', '', 'linked/x.txt', 'src'])
    expect(result.reverted).toEqual([])
    expect(result.failed).toEqual([
      { path: '../escape.txt', reason: 'outside-workspace' },
      { path: '/etc/passwd', reason: 'outside-workspace' },
      { path: '', reason: 'outside-workspace' },
      { path: 'linked/x.txt', reason: 'outside-workspace' },
      { path: 'src', reason: 'unsupported-entry' },
    ])
  })

  it('reports a write failure for one file without stopping the others', async () => {
    const { plan } = await scenario()
    const broken: RevertFilesPlan = { ...plan, store: { get: plan.store.get.bind(plan.store), blob: async () => { throw new Error('missing blob') } } }
    const result = await revertFiles(broken, ['src/a.ts', 'src/new.ts'])
    expect(result.failed).toEqual([{ path: 'src/a.ts', reason: 'write-failed' }])
    expect(result.reverted).toEqual(['src/new.ts'])
  })

  it('refuses a directory that appeared where the checkpoint had no entry', async () => {
    const { root, plan } = await scenario()
    await mkdir(join(root, 'sub'))
    const result = await revertFiles(plan, ['sub'])
    expect(result.failed).toEqual([{ path: 'sub', reason: 'unsupported-entry' }])
  })

  it('finds the captured root when the caller spells it through another path to the same directory', async () => {
    const { parent, root, plan } = await scenario()
    const alias = join(parent, 'workspace-alias')
    await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir')
    const result = await revertFiles({ ...plan, physicalRoot: alias }, ['src/a.ts'])
    expect(result).toEqual({ reverted: ['src/a.ts'], failed: [] })
    expect(await readFile(join(root, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1\n')
  })

  it.runIf(process.platform === 'win32')('refuses an absolute path on another drive', async () => {
    const { plan } = await scenario()
    const result = await revertFiles(plan, ['Z:/escape.txt'])
    expect(result).toEqual({ reverted: [], failed: [{ path: 'Z:/escape.txt', reason: 'outside-workspace' }] })
  })

  it('refuses a checkpoint that does not cover the workspace root', async () => {
    const { parent, plan } = await scenario()
    await expect(revertFiles({ ...plan, physicalRoot: join(parent, 'elsewhere') }, ['src/a.ts']))
      .rejects.toThrow(/does not cover/)
  })
})
