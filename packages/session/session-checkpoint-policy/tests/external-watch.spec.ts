/**
 * External change watcher, ordinary cases: a real worker-thread watcher, real
 * files in private temporary directories, and separate processes as the
 * external writers.
 */

import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupHomes, expectNoRecordFor, last, makeRig, runNode, sha } from './external-watch-kit.ts'

// A real watcher on a busy CI runner can take longer than vitest's 5 s default;
// rig.until waits up to 10 s, so the test must outlast it.
const WATCH_TEST_TIMEOUT_MS = 30_000

afterEach(cleanupHomes)

describe('external changes by another process', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('records a file created, modified, and deleted by a separate process', async () => {
    const rig = await makeRig()
    const script = `
      const fs = require('node:fs'); const path = require('node:path'); const [root] = process.argv.slice(1)
      fs.writeFileSync(path.join(root, 'a.txt'), 'one')
    `
    await runNode(script, [rig.root])
    let records = await rig.until(list => list.some(record => record.path === 'a.txt'))
    expect(last(records, 'a.txt')).toMatchObject({ kind: 'created', entry: 'file', afterHash: sha('one'), size: 3, source: 'watch', phase: 'idle' })

    await runNode('require("node:fs").writeFileSync(require("node:path").join(process.argv[1], "a.txt"), "two!")', [rig.root])
    records = await rig.until(list => list.some(record => record.kind === 'modified' && record.path === 'a.txt'))
    expect(last(records, 'a.txt', 'modified')).toMatchObject({ beforeHash: sha('one'), afterHash: sha('two!'), size: 4 })

    await runNode('require("node:fs").unlinkSync(require("node:path").join(process.argv[1], "a.txt"))', [rig.root])
    records = await rig.until(list => list.some(record => record.kind === 'deleted' && record.path === 'a.txt'))
    expect(last(records, 'a.txt', 'deleted')).toMatchObject({ beforeHash: sha('two!'), entry: 'file' })
  })

  it('records a rename as a deletion plus a creation', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'old.txt'), 'payload')
    await rig.until(list => list.some(record => record.path === 'old.txt'))
    await rename(join(rig.root, 'old.txt'), join(rig.root, 'new.txt'))
    const records = await rig.until(list => list.some(record => record.kind === 'deleted' && record.path === 'old.txt')
      && list.some(record => record.path === 'new.txt'))
    expect(last(records, 'new.txt')).toMatchObject({ afterHash: sha('payload') })
    expect(last(records, 'old.txt', 'deleted')).toMatchObject({ beforeHash: sha('payload') })
  })

  it('records a file moved into a subdirectory', async () => {
    const rig = await makeRig()
    await mkdir(join(rig.root, 'sub'))
    await writeFile(join(rig.root, 'm.txt'), 'moved')
    await rig.until(list => list.some(record => record.path === 'm.txt'))
    await rename(join(rig.root, 'm.txt'), join(rig.root, 'sub', 'm.txt'))
    const records = await rig.until(list => list.some(record => record.path === 'sub/m.txt'))
    expect(last(records, 'sub/m.txt')).toMatchObject({ afterHash: sha('moved') })
    expect(last(records, 'm.txt', 'deleted')).toBeDefined()
  })

  it('records a change that happens between turns as idle and without a turn', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'between.txt'), 'x')
    const records = await rig.until(list => list.some(record => record.path === 'between.txt'))
    const record = last(records, 'between.txt')
    expect(record?.phase).toBe('idle')
    expect(record?.turn).toBeUndefined()
    expect(record?.tools).toBeUndefined()
  })

  it('attributes a change that lands while a shell command runs, and names the tool', async () => {
    const rig = await makeRig({ turn: 4 })
    const end = rig.activity.begin('bash', true, true)
    await writeFile(join(rig.root, 'from-shell.txt'), 'x')
    const records = await rig.until(list => list.some(record => record.path === 'from-shell.txt'))
    end()
    expect(last(records, 'from-shell.txt')).toMatchObject({ phase: 'shell', turn: 4, tools: ['bash'] })
  })

  it('attributes a change that lands while another tool runs as a tool phase', async () => {
    const rig = await makeRig({ turn: 2 })
    const end = rig.activity.begin('read', false, false)
    await writeFile(join(rig.root, 'during-read.txt'), 'x')
    const records = await rig.until(list => list.some(record => record.path === 'during-read.txt'))
    end()
    expect(last(records, 'during-read.txt')).toMatchObject({ phase: 'tool', turn: 2 })
    expect(last(records, 'during-read.txt')?.tools).toBeUndefined()
  })

  it('still attributes a write to a command that finished just before the watcher reported it', async () => {
    const rig = await makeRig({ turn: 1 })
    const end = rig.activity.begin('pwsh', true, true)
    await writeFile(join(rig.root, 'late.txt'), 'x')
    end()
    const records = await rig.until(list => list.some(record => record.path === 'late.txt'))
    expect(last(records, 'late.txt')?.phase).toBe('shell')
  })
})

describe('writes made by the agent itself', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('does not count a tool write that was absorbed', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'own.txt')
    rig.tracker.mutating(target)
    await writeFile(target, 'agent wrote this')
    rig.tracker.absorb(target)
    await expectNoRecordFor(rig, 'own.txt', async (name) => { await writeFile(join(rig.root, name), 'c') })
  })

  it('does not count a tool write whose events arrive before the tool reports completion', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'slow-own.txt')
    rig.tracker.mutating(target)
    await writeFile(target, 'agent wrote this')
    // The watcher batch is delivered while the mutation is still marked in flight.
    await rig.tracker.flush()
    rig.tracker.absorb(target)
    await expectNoRecordFor(rig, 'slow-own.txt', async (name) => { await writeFile(join(rig.root, name), 'c') })
  })

  it('does count an external write that follows the agent write', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'shared.txt')
    rig.tracker.mutating(target)
    await writeFile(target, 'agent')
    rig.tracker.absorb(target)
    await rig.tracker.flush()
    await sleepForAbsorb(rig)
    await writeFile(target, 'someone else')
    const records = await rig.until(list => list.some(record => record.path === 'shared.txt'))
    expect(last(records, 'shared.txt')).toMatchObject({ kind: 'modified', afterHash: sha('someone else') })
  })

  it('reports the hash the journal read at seal as the before hash of a later overwrite', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'sealed.txt')
    rig.tracker.mutating(target)
    await writeFile(target, 'agent version')
    rig.tracker.absorb(target)
    await sleepForAbsorb(rig)
    rig.tracker.noteHash('sealed.txt', sha('agent version'))
    await sleepForAbsorb(rig)
    await writeFile(target, 'external version')
    const records = await rig.until(list => list.some(record => record.path === 'sealed.txt'))
    expect(last(records, 'sealed.txt')).toMatchObject({ kind: 'modified', beforeHash: sha('agent version'), afterHash: sha('external version') })
  })

  it('does not replace a hash the tracker read itself with the journal hash', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'own-hash.txt'), 'first')
    await rig.until(list => list.some(record => record.path === 'own-hash.txt'))
    rig.tracker.noteHash('own-hash.txt', sha('stale'))
    await sleepForAbsorb(rig)
    await writeFile(join(rig.root, 'own-hash.txt'), 'second')
    const records = await rig.until(list => list.some(record => record.kind === 'modified' && record.path === 'own-hash.txt'))
    expect(last(records, 'own-hash.txt', 'modified')?.beforeHash).toBe(sha('first'))
  })

  it('ignores paths outside the workspace', async () => {
    const rig = await makeRig()
    rig.tracker.mutating(join(rig.home, 'elsewhere.txt'))
    rig.tracker.absorb(join(rig.home, 'elsewhere.txt'))
    await rig.tracker.flush()
    expect(rig.tracker.coverage()).toBe('complete')
  })

  it('treats a removed own file as absorbed', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'gone.txt')
    await writeFile(target, 'x')
    await rig.until(list => list.some(record => record.path === 'gone.txt'))
    rig.tracker.mutating(target)
    await unlink(target)
    rig.tracker.absorb(target)
    const canary = join(rig.root, 'canary-after-delete.txt')
    await writeFile(canary, 'c')
    const records = await rig.until(list => list.some(record => record.path === 'canary-after-delete.txt'))
    expect(records.some(record => record.kind === 'deleted' && record.path === 'gone.txt')).toBe(false)
  })

  it('settles a path whose mutation never reported completion', async () => {
    const rig = await makeRig({ config: { ownWriteSettleMs: 250 } })
    const target = join(rig.root, 'failed-tool.txt')
    rig.tracker.mutating(target)
    // The tool failed after announcing the mutation, then another process wrote the file.
    await writeFile(target, 'after the failure')
    const records = await rig.until(list => list.some(record => record.path === 'failed-tool.txt'), 15_000)
    expect(last(records, 'failed-tool.txt')).toMatchObject({ afterHash: sha('after the failure') })
  })
})

/** Let the tracker's serialized queue run an absorb or hash note before the next step. */
async function sleepForAbsorb(rig: { tracker: { flush(): Promise<unknown> } }): Promise<void> {
  await rig.tracker.flush()
  await new Promise<void>((resolve) => { setTimeout(resolve, 60) })
  await rig.tracker.flush()
}
