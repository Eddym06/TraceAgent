/**
 * Crash in the middle of an undo: a real child process restores one file and
 * kills itself, then the parent recovers the plan it left behind.
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { readFileState } from '../src/change-journal.ts'
import { createWorkspaceUndo } from '../src/undo.ts'

const homes: string[] = []
const childScript = fileURLToPath(new URL('./fixtures/undo-crash-child.ts', import.meta.url))
// `--import` accepts a file URL on every platform; a raw Windows path is rejected as an unknown scheme.
const tsxLoader = import.meta.resolve('tsx')
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))

afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

describe('undo crash recovery', () => {
  it('recovers the plan a killed process left behind', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-undo-crash-'))
    homes.push(home)
    const workspace = join(home, 'ws')
    await mkdir(workspace)
    const journalRoot = join(home, 'journal')
    await writeFile(join(workspace, 'a.txt'), 'a0\n')
    await writeFile(join(workspace, 'b.txt'), 'b0\n')

    const ctx = new Context()
    await ctx.plugin(LocalFileSystem, { cwd: workspace })
    const journal = await createChangeJournal({ root: journalRoot })
    const turn = await journal.begin('s1', 1, workspace)
    for (const [path, text] of [['a.txt', 'a1\n'], ['b.txt', 'b1\n']] as const) {
      const target = await ctx.fs.resolve(path, { cwd: workspace })
      await turn.capture(path, await readFileState(ctx.fs, target, 4096))
      await ctx.fs.writeText(target, text)
    }
    await turn.seal({
      read: async path => await readFileState(ctx.fs, await ctx.fs.resolve(path, { cwd: workspace }), 4096),
    })
    await ctx.fiber.dispose()

    const marker = join(home, 'marker')
    const child = spawn(process.execPath, ['--import', tsxLoader, childScript, workspace, journalRoot, 's1', marker], {
      cwd: repoRoot,
      env: { ...process.env, TSX_TSCONFIG_PATH: join(repoRoot, 'tsconfig.json') },
      stdio: 'ignore',
    })
    const exitCode = await new Promise<number | null>((resolve) => { child.on('exit', (code) => { resolve(code) }) })
    expect(await readFile(marker, 'utf8')).toBe('one-file-restored')
    expect(exitCode).not.toBe(0)

    // Exactly one path was restored before the kill: the recovery plan stays on disk.
    const restored = await Promise.all(['a.txt', 'b.txt'].map(async path =>
      createHash('sha256').update(await readFile(join(workspace, path))).digest('hex')))
    expect(restored).toEqual([
      createHash('sha256').update(Buffer.from('a0\n')).digest('hex'),
      createHash('sha256').update(Buffer.from('b1\n')).digest('hex'),
    ])
    await expect(readFile(join(journalRoot, 's1', 'undo.json'), 'utf8')).resolves.toContain('"version":1')

    const resumed = new Context()
    await resumed.plugin(LocalFileSystem, { cwd: workspace })
    const undo = createWorkspaceUndo({ journal: await createChangeJournal({ root: journalRoot }), files: () => resumed.get('fs'), maxFileBytes: 4096, hasOpenTurn: () => false })
    expect(await undo.recoverPending()).toBe(1)

    expect(await readFile(join(workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect((await (await createChangeJournal({ root: journalRoot })).read('s1', 1))?.undone).toMatchObject({ mode: 'all' })
    await expect(readFile(join(journalRoot, 's1', 'undo.json'), 'utf8')).rejects.toThrow()
    await resumed.fiber.dispose()
  }, 60_000)

  it('marks the turn a killed process left open as interrupted', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-turn-crash-'))
    homes.push(home)
    const workspace = join(home, 'ws')
    await mkdir(workspace)
    const journalRoot = join(home, 'journal')
    await writeFile(join(workspace, 'a.txt'), 'a0\n')

    const marker = join(home, 'marker')
    const child = spawn(process.execPath, [
      '--import', tsxLoader, fileURLToPath(new URL('./fixtures/interrupted-turn-child.ts', import.meta.url)),
      workspace, journalRoot, 's1', marker,
    ], {
      cwd: repoRoot,
      env: { ...process.env, TSX_TSCONFIG_PATH: join(repoRoot, 'tsconfig.json') },
      stdio: 'ignore',
    })
    const exitCode = await new Promise<number | null>((resolve) => { child.on('exit', (code) => { resolve(code) }) })
    expect(await readFile(marker, 'utf8')).toBe('turn-open')
    expect(exitCode).not.toBe(0)

    const ctx = new Context()
    await ctx.plugin(LocalFileSystem, { cwd: workspace })
    const journal = await createChangeJournal({ root: journalRoot })
    const undo = createWorkspaceUndo({ journal, files: () => ctx.get('fs'), maxFileBytes: 4096, hasOpenTurn: () => false })
    expect(await journal.read('s1', 1)).toMatchObject({ sealed: false, limits: [] })

    expect(await undo.recoverPending()).toBe(0)
    expect(await journal.read('s1', 1)).toMatchObject({ sealed: false, limits: ['interrupted'] })
    // The sweep is idempotent: a second start adds nothing.
    expect(await journal.sweepInterrupted()).toBe(0)
    await expect(undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'turn-interrupted' })

    // An interrupted turn has no recorded after state, so restoring it also needs force.
    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, allowLimited: true, force: true })
    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    await ctx.fiber.dispose()
  }, 60_000)
})
