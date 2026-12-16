import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import type { ExecutionSafety as ExecutionSafetyService } from '@eddym06/traceagent-execution-safety'

const roots: string[] = []

afterEach(async () => {
  // Windows can hold a directory briefly after a spawned `git` used it as its cwd.
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** Mount the real filesystem, subprocess, and execution-safety stack over one temp workspace. */
async function setup(config: Record<string, number> = {}): Promise<{ root: string; ctx: Context; safety: ExecutionSafetyService }> {
  // Windows may report the temp dir by its 8.3 short name; the checkpoint reports canonical paths.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-execution-safety-')))
  roots.push(root)
  const ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety, config)
  return { root, ctx, safety: ctx.executionSafety }
}

describe('execution-safety file transactions', () => {
  it('restores existing files and removes files created after the snapshot', async () => {
    const { root, ctx, safety } = await setup()
    const existing = join(root, 'existing.ts')
    const created = join(root, 'created.ts')
    await writeFile(existing, 'before\n')

    const transaction = await safety.begin([
      await ctx.fs.resolve(existing),
      await ctx.fs.resolve(created),
    ])
    await writeFile(existing, 'broken\n')
    await writeFile(created, 'partial\n')

    const outcome = await transaction.rollback()

    expect(outcome).toMatchObject({ state: 'rolled_back', restored: 1, removed: 1, failures: [] })
    await expect(readFile(existing, 'utf8')).resolves.toBe('before\n')
    await expect(readFile(created, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('counts an already-absent creation as unchanged instead of a failure', async () => {
    const { root, ctx, safety } = await setup()
    const neverCreated = join(root, 'never.ts')
    const transaction = await safety.begin([await ctx.fs.resolve(neverCreated)])

    const outcome = await transaction.rollback()

    expect(outcome).toMatchObject({ state: 'rolled_back', restored: 0, removed: 0, unchanged: 1, failures: [] })
  })

  it('restores binary content byte for byte', async () => {
    const { root, ctx, safety } = await setup()
    const binary = join(root, 'image.bin')
    const original = Buffer.from([0x00, 0xff, 0x10, 0x80, 0x0a])
    await writeFile(binary, original)

    const transaction = await safety.begin([await ctx.fs.resolve(binary)])
    await writeFile(binary, Buffer.from([0x01, 0x02]))
    await transaction.rollback()

    await expect(readFile(binary)).resolves.toEqual(original)
  })

  it('refuses a non-regular target before capturing anything', async () => {
    const { root, ctx, safety } = await setup()
    const directory = join(root, 'folder')
    await mkdir(directory)

    await expect(safety.begin([await ctx.fs.resolve(directory)]))
      .rejects.toThrow(/not a regular file/)
  })

  it('rejects a capture that exceeds the configured file limit', async () => {
    const { root, ctx, safety } = await setup({ maxFiles: 1 })
    await writeFile(join(root, 'a.ts'), 'a\n')
    await writeFile(join(root, 'b.ts'), 'b\n')

    await expect(safety.begin([
      await ctx.fs.resolve(join(root, 'a.ts')),
      await ctx.fs.resolve(join(root, 'b.ts')),
    ])).rejects.toThrow(/exceed the 1-file transaction limit/)
  })

  it('rejects a capture that exceeds the configured byte limit', async () => {
    const { root, ctx, safety } = await setup({ maxFileBytes: 4, maxTotalBytes: 4 })
    await writeFile(join(root, 'big.ts'), 'much longer than four bytes\n')

    await expect(safety.begin([await ctx.fs.resolve(join(root, 'big.ts'))]))
      .rejects.toThrow(/per-file limit/)
  })

  it('captures one target once when a caller passes it twice', async () => {
    const { root, ctx, safety } = await setup()
    await writeFile(join(root, 'a.ts'), 'a\n')
    const target = await ctx.fs.resolve(join(root, 'a.ts'))

    const transaction = await safety.begin([target, target])

    expect(transaction.files).toHaveLength(1)
    transaction.commit()
  })
})

describe('execution-safety transaction lifecycle', () => {
  it('commits once and refuses a second commit', async () => {
    const { root, ctx, safety } = await setup()
    const file = join(root, 'a.ts')
    await writeFile(file, 'before\n')
    const transaction = await safety.begin([await ctx.fs.resolve(file)])
    await writeFile(file, 'after\n')

    expect(transaction.commit()).toBe(true)
    expect(transaction.commit()).toBe(false)
    expect(transaction.state).toBe('committed')
    expect(safety.pending()).toEqual([])
    await expect(readFile(file, 'utf8')).resolves.toBe('after\n')
  })

  it('never rolls back a committed transaction', async () => {
    const { root, ctx, safety } = await setup()
    const file = join(root, 'a.ts')
    await writeFile(file, 'before\n')
    const transaction = await safety.begin([await ctx.fs.resolve(file)])
    await writeFile(file, 'after\n')
    transaction.commit()

    const outcome = await transaction.rollback()

    expect(outcome).toMatchObject({ state: 'committed', restored: 0, failures: [] })
    await expect(readFile(file, 'utf8')).resolves.toBe('after\n')
  })

  it('shares one restoration across repeated and concurrent rollbacks', async () => {
    const { root, ctx, safety } = await setup()
    const file = join(root, 'a.ts')
    await writeFile(file, 'before\n')
    const transaction = await safety.begin([await ctx.fs.resolve(file)])
    await writeFile(file, 'broken\n')

    const [first, second] = await Promise.all([transaction.rollback(), transaction.rollback()])

    expect(first).toMatchObject({ state: 'rolled_back', restored: 1 })
    expect(second).toMatchObject({ state: 'rolled_back', restored: 1 })
    expect(transaction.state).toBe('rolled_back')
    await expect(readFile(file, 'utf8')).resolves.toBe('before\n')
  })

  it('rolls back every unfinished transaction when the plugin is disposed', async () => {
    const { root, ctx, safety } = await setup()
    const file = join(root, 'a.ts')
    await writeFile(file, 'before\n')
    const transaction = await safety.begin([await ctx.fs.resolve(file)])
    await writeFile(file, 'broken\n')

    await transaction.rollback()

    await expect(readFile(file, 'utf8')).resolves.toBe('before\n')
    expect(safety.pending()).toEqual([])
  })
})

describe('execution-safety Git observation', () => {
  it('reports an unreadable repository as unavailable instead of failing', async () => {
    const { root, safety } = await setup()

    const observation = await safety.observeGit()

    // The temp workspace is not a repository, so the observation degrades honestly
    // rather than throwing at the caller.
    expect(observation.available).toBe(false)
    expect(observation).toMatchObject({ status: '', diff: '' })
    const checkpoint = await safety.checkpoint()
    expect(checkpoint.root).toBe(root)
    expect(checkpoint.available).toBe(false)
  })
})

