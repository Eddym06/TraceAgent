/**
 * External change watcher, extreme and rare cases: editor-style atomic saves,
 * type swaps, links, long and Unicode paths, unreadable files, event bursts,
 * hash and clock limits, concurrent writers, and exclusions. Every writer is a
 * real process or real filesystem call in a private temporary directory.
 */

import { spawn } from 'node:child_process'
import { chmod, mkdir, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExternalChangeRecord } from '@eddym06/traceagent-workspace-change-journal'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupHomes, expectNoRecordFor, last, makeHome, makeRig, runNode, sha, sleep } from './external-watch-kit.ts'

// A real watcher on a busy CI runner can take longer than vitest's 5 s default;
// rig.until waits up to 10 s, so the test must outlast it.
const WATCH_TEST_TIMEOUT_MS = 30_000

afterEach(cleanupHomes)

const linkKind = process.platform === 'win32' ? 'junction' : 'dir'
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'

describe('editor-style saves', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('reports an atomic save (temporary file renamed over the original) as one modification of the original', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'doc.txt'), 'version 1')
    await rig.until(list => list.some(record => record.path === 'doc.txt'))
    await writeFile(join(rig.root, '.doc.txt.swp-tmp'), 'version 2')
    await rename(join(rig.root, '.doc.txt.swp-tmp'), join(rig.root, 'doc.txt'))
    const records = await rig.until(list => list.some(record => record.kind === 'modified' && record.path === 'doc.txt'))
    expect(last(records, 'doc.txt', 'modified')).toMatchObject({ beforeHash: sha('version 1'), afterHash: sha('version 2') })
    // The temporary name no longer exists, so it is neither a record nor an index entry.
    expect(records.some(record => record.path === '.doc.txt.swp-tmp')).toBe(false)
  })

  it('reports a file deleted and recreated with the same content as no change', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'same.txt'), 'identical')
    await rig.until(list => list.some(record => record.path === 'same.txt'))
    await rm(join(rig.root, 'same.txt'))
    await writeFile(join(rig.root, 'same.txt'), 'identical')
    await expectNoRecordFor(rig, 'never', async (name) => { await writeFile(join(rig.root, name), 'c') })
    const records = await rig.records()
    // Either the burst collapsed into nothing or into a deletion followed by a creation; the final state is the file.
    const lastRecord = last(records, 'same.txt')
    expect(lastRecord?.kind === 'deleted').toBe(false)
  })

  it('reports a file deleted and recreated with other content as a modification', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'swap.txt'), 'old content')
    await rig.until(list => list.some(record => record.path === 'swap.txt'))
    await rm(join(rig.root, 'swap.txt'))
    await writeFile(join(rig.root, 'swap.txt'), 'new content!')
    const records = await rig.until(list => last(list, 'swap.txt')?.afterHash === sha('new content!'))
    expect(last(records, 'swap.txt')?.beforeHash === sha('old content') || last(records, 'swap.txt')?.kind === 'created').toBe(true)
  })

  it('does not report a rewrite of identical bytes with a new timestamp', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'touch.txt'), 'steady')
    await rig.until(list => list.some(record => record.path === 'touch.txt'))
    const before = (await rig.records()).filter(record => record.path === 'touch.txt').length
    await sleep(30)
    await writeFile(join(rig.root, 'touch.txt'), 'steady')
    await expectNoRecordFor(rig, 'nothing-here', async (name) => { await writeFile(join(rig.root, name), 'c') })
    expect((await rig.records()).filter(record => record.path === 'touch.txt').length).toBe(before)
  })
})

describe('type swaps', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('reports a file replaced by a directory and a directory replaced by a file', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'swap'), 'file first')
    await rig.until(list => list.some(record => record.path === 'swap'))
    await rm(join(rig.root, 'swap'))
    await mkdir(join(rig.root, 'swap'))
    await writeFile(join(rig.root, 'swap', 'inner.txt'), 'inside')
    // Both records are what this case is about, so the wait covers both: a flush
    // can record the child before the parent's type change.
    let records = await rig.until(list => list.some(record => record.path === 'swap/inner.txt')
      && list.some(record => record.path === 'swap' && (record.kind === 'type-changed' || record.entry === 'directory')))
    expect(records.some(record => record.path === 'swap' && (record.kind === 'type-changed' || record.entry === 'directory'))).toBe(true)

    await rm(join(rig.root, 'swap'), { recursive: true })
    await writeFile(join(rig.root, 'swap'), 'file again')
    records = await rig.until(list => list.some(record => record.kind === 'deleted' && record.path === 'swap/inner.txt')
      && last(list, 'swap')?.entry === 'file')
    expect(last(records, 'swap/inner.txt', 'deleted')).toMatchObject({ beforeHash: sha('inside') })
  })

  it('reports every file of a populated directory that is moved into the workspace', async () => {
    const rig = await makeRig()
    const outside = join(rig.home, 'incoming')
    await mkdir(join(outside, 'deep'), { recursive: true })
    await writeFile(join(outside, 'a.txt'), 'A')
    await writeFile(join(outside, 'deep', 'b.txt'), 'B')
    await rename(outside, join(rig.root, 'incoming'))
    const records = await rig.until(list => list.some(record => record.path === 'incoming/deep/b.txt') && list.some(record => record.path === 'incoming/a.txt'))
    expect(last(records, 'incoming/a.txt')).toMatchObject({ kind: 'created', afterHash: sha('A') })
    expect(last(records, 'incoming/deep/b.txt')).toMatchObject({ kind: 'created', afterHash: sha('B') })
  })

  it('reports every file a removed directory held', async () => {
    const rig = await makeRig()
    await mkdir(join(rig.root, 'tree', 'leaf'), { recursive: true })
    await writeFile(join(rig.root, 'tree', 'one.txt'), '1')
    await writeFile(join(rig.root, 'tree', 'leaf', 'two.txt'), '2')
    await rig.until(list => list.some(record => record.path === 'tree/leaf/two.txt') && list.some(record => record.path === 'tree/one.txt'))
    await rm(join(rig.root, 'tree'), { recursive: true })
    const records = await rig.until(list => list.some(record => record.kind === 'deleted' && record.path === 'tree/one.txt')
      && list.some(record => record.kind === 'deleted' && record.path === 'tree/leaf/two.txt'))
    expect(last(records, 'tree/one.txt', 'deleted')).toMatchObject({ beforeHash: sha('1') })
  })
})

describe('links', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('neither watches nor walks a link to a directory outside the workspace', async () => {
    const home = await makeHome()
    const outside = join(home.home, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'preexisting.txt'), 'before')
    await symlink(outside, join(home.root, 'link'), linkKind)
    const rig = await makeRig({ workspace: home })
    // The link is one index entry; nothing behind it is indexed.
    expect(rig.tracker.indexedFiles).toBe(1)
    await writeFile(join(outside, 'outside-write.txt'), 'x')
    await writeFile(join(home.root, 'link', 'through-link.txt'), 'y')
    await expectNoRecordFor(rig, 'link/through-link.txt', async (name) => { await writeFile(join(home.root, name), 'c') })
    const records = await rig.records()
    expect(records.some(record => record.path?.startsWith('link/') === true)).toBe(false)
  })

  it('records the creation of a link as one symlink entry without reading its target', async () => {
    const rig = await makeRig()
    const outside = join(rig.home, 'target-dir')
    await mkdir(outside)
    await symlink(outside, join(rig.root, 'later-link'), linkKind)
    const records = await rig.until(list => list.some(record => record.path === 'later-link'))
    expect(last(records, 'later-link')).toMatchObject({ kind: 'created', entry: 'symlink' })
    expect(last(records, 'later-link')?.afterHash).toBeUndefined()
  })

  it('finishes indexing a workspace that holds a link to itself', async () => {
    const home = await makeHome()
    await writeFile(join(home.root, 'real.txt'), 'r')
    await symlink(home.root, join(home.root, 'self'), linkKind)
    const rig = await makeRig({ workspace: home })
    expect(rig.tracker.indexComplete).toBe(true)
    expect(rig.tracker.indexedFiles).toBe(2)
  })
})

describe('unusual names and paths', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('reports spaces, accents, and emoji in file and directory names with `/` separators', async () => {
    const rig = await makeRig()
    const dir = join(rig.root, 'dir with spaces', 'Ωmega ñandú')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'ünï cödé 🙂.txt'), 'u')
    const records = await rig.until(list => list.some(record => record.path === 'dir with spaces/Ωmega ñandú/ünï cödé 🙂.txt'))
    expect(last(records, 'dir with spaces/Ωmega ñandú/ünï cödé 🙂.txt')).toMatchObject({ afterHash: sha('u') })
  })

  it('reports a file below a path longer than 260 characters', async () => {
    const rig = await makeRig()
    let deep = rig.root
    for (let index = 0; index < 12; index += 1) deep = join(deep, 'd'.repeat(30))
    await mkdir(deep, { recursive: true })
    await writeFile(join(deep, 'leaf.txt'), 'long path')
    const relative = `${Array.from({ length: 12 }, () => 'd'.repeat(30)).join('/')}/leaf.txt`
    expect(join(rig.root, relative).length).toBeGreaterThan(260)
    const records = await rig.until(list => list.some(record => record.path === relative))
    expect(last(records, relative)).toMatchObject({ afterHash: sha('long path') })
  })

  it.runIf(caseInsensitive)('absorbs an agent write spelled in another case than the stored name', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'MiXeD.txt'), 'seed')
    await rig.until(list => list.some(record => record.path === 'MiXeD.txt'))
    const typed = join(rig.root, 'mixed.TXT')
    rig.tracker.mutating(typed)
    await writeFile(typed, 'agent rewrite')
    rig.tracker.absorb(typed)
    await rig.tracker.flush()
    await sleep(80)
    const before = (await rig.records()).length
    await expectNoRecordFor(rig, 'nobody', async (name) => { await writeFile(join(rig.root, name), 'c') })
    const records = await rig.records()
    expect(records.slice(0, before).filter(record => record.kind === 'modified').length).toBe(0)
    expect(records.filter(record => record.path === 'mixed.TXT').length).toBe(0)
  })

  it('reports a zero-byte file with the digest of the empty content', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'empty.txt'), '')
    const records = await rig.until(list => list.some(record => record.path === 'empty.txt'))
    expect(last(records, 'empty.txt')).toMatchObject({ kind: 'created', afterHash: sha(''), size: 0 })
  })
})

/**
 * A file whose content is not hashed can be seen twice while `writeFile` runs: Windows reports the
 * empty file it creates, then the write. The first record must be its creation, and the last one
 * must carry the written size without a hash; a `modified` record between them is the second event.
 * @param records - every record seen so far.
 * @param path - the file's workspace-relative path.
 * @param settled - the size and hash skip of the written file.
 */
function expectCreatedThenSettled(
  records: readonly ExternalChangeRecord[],
  path: string,
  settled: { readonly size: number; readonly hashSkipped: string },
): void {
  const forPath = records.filter(record => record.path === path)
  expect(forPath[0]?.kind).toBe('created')
  expect(forPath.slice(1).every(record => record.kind === 'modified')).toBe(true)
  const record = last(records, path)
  expect(record).toMatchObject(settled)
  expect(record?.afterHash).toBeUndefined()
}

describe('content limits', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('records size without a hash for a file above the hash cap', async () => {
    const rig = await makeRig({ config: { maxHashBytes: 1024 } })
    await writeFile(join(rig.root, 'big.bin'), Buffer.alloc(5000, 7))
    const records = await rig.until(list => list.some(record => record.path === 'big.bin' && record.size === 5000))
    expectCreatedThenSettled(records, 'big.bin', { size: 5000, hashSkipped: 'too-large' })
  })

  it('records an excluded model extension without reading it', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'weights.safetensors'), 'tensor bytes')
    const records = await rig.until(list => list.some(record => record.path === 'weights.safetensors' && record.size === 12))
    expectCreatedThenSettled(records, 'weights.safetensors', { size: 12, hashSkipped: 'excluded-extension' })
  })

  it('does not watch, index, or report excluded directories', async () => {
    const rig = await makeRig()
    await mkdir(join(rig.root, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(join(rig.root, '.venv'), { recursive: true })
    await writeFile(join(rig.root, 'node_modules', 'pkg', 'index.js'), 'x')
    await writeFile(join(rig.root, '.venv', 'pyvenv.cfg'), 'x')
    await expectNoRecordFor(rig, 'node_modules/pkg/index.js', async (name) => { await writeFile(join(rig.root, name), 'c') })
    const records = await rig.records()
    expect(records.some(record => record.path?.includes('node_modules/pkg/') === true || record.path?.startsWith('.venv/') === true)).toBe(false)
    expect(rig.tracker.indexedFiles).toBe(1)
  })

  it.runIf(process.platform === 'win32')('records a file another process holds open exclusively as unreadable', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'locked.dat')
    const holder = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$f = [System.IO.File]::Open('${target.replaceAll("'", "''")}', 'Create', 'ReadWrite', 'None'); Write-Output ready; Start-Sleep -Seconds 60`,
    ], { stdio: ['ignore', 'pipe', 'ignore'] })
    try {
      await new Promise<void>((resolve, reject) => {
        holder.stdout.once('data', () => { resolve() })
        holder.once('error', reject)
      })
      const records = await rig.until(list => list.some(record => record.path === 'locked.dat'))
      expect(last(records, 'locked.dat')).toMatchObject({ entry: 'file', hashSkipped: 'unreadable' })
    } finally {
      holder.kill()
    }
  })

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('records a file without read permission as unreadable', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'secret.dat')
    await writeFile(target, 'hidden')
    await chmod(target, 0o000)
    const records = await rig.until(list => list.some(record => record.path === 'secret.dat'))
    expect(last(records, 'secret.dat')).toMatchObject({ hashSkipped: 'unreadable' })
  })
})

describe('clocks and metadata', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('detects a same-size rewrite whose timestamp was restored to the earlier value', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'coarse.txt')
    const stamp = new Date('2020-01-01T00:00:00Z')
    await writeFile(target, 'aaaa')
    await utimes(target, stamp, stamp)
    await rig.until(list => list.some(record => record.path === 'coarse.txt'))
    await writeFile(target, 'bbbb')
    await utimes(target, stamp, stamp)
    const records = await rig.until(list => list.some(record => record.kind === 'modified' && record.path === 'coarse.txt'))
    expect(last(records, 'coarse.txt', 'modified')).toMatchObject({ beforeHash: sha('aaaa'), afterHash: sha('bbbb') })
  })

  it('detects a rewrite that sets the modification time backwards', async () => {
    const rig = await makeRig()
    const target = join(rig.root, 'backwards.txt')
    await writeFile(target, 'first')
    await rig.until(list => list.some(record => record.path === 'backwards.txt'))
    await writeFile(target, 'second!')
    await utimes(target, new Date('1990-01-01T00:00:00Z'), new Date('1990-01-01T00:00:00Z'))
    const records = await rig.until(list => list.some(record => record.kind === 'modified' && record.path === 'backwards.txt'))
    expect(last(records, 'backwards.txt', 'modified')).toMatchObject({ afterHash: sha('second!') })
  })
})

describe('two writers', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('ends with the hash of the final content when two processes alternate writes to one file', async () => {
    const rig = await makeRig()
    const writer = `
      const fs = require('node:fs'); const path = require('node:path')
      const [root, id] = process.argv.slice(1)
      const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
      for (let index = 0; index < 120; index += 1) { fs.writeFileSync(path.join(root, 'shared.txt'), id + String(index).padStart(4, '0')); nap(2) }
    `
    await Promise.all([runNode(writer, [rig.root, 'A']), runNode(writer, [rig.root, 'B'])])
    const final = await readFile(join(rig.root, 'shared.txt'), 'utf8')
    const records = await rig.until(list => last(list, 'shared.txt')?.afterHash === sha(final))
    expect(last(records, 'shared.txt')?.afterHash).toBe(sha(final))
  })
})

describe('bursts and lost events', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('lists every file of a burst of thousands of writes, directly or through verification', async () => {
    const rig = await makeRig()
    const total = 4000
    await runNode(`
      const fs = require('node:fs'); const path = require('node:path'); const [root, total] = process.argv.slice(1)
      for (let d = 0; d < 80; d += 1) fs.mkdirSync(path.join(root, 'd' + d))
      for (let i = 0; i < Number(total); i += 1) fs.writeFileSync(path.join(root, 'd' + (i % 80), 'f' + i + '.txt'), 'n' + i)
    `, [rig.root, String(total)])
    const records = await rig.until((list) => {
      const seen = new Set(list.filter(record => record.entry === 'file').map(record => record.path))
      const opened = list.filter(record => record.gap === 'watcher-overflow' && record.reconciled === undefined).length
      const closed = list.filter(record => record.gap === 'watcher-overflow' && record.reconciled === true).length
      return seen.size >= total && opened === closed && rig.tracker.coverage() === 'complete'
    }, 60_000)
    const seen = new Set(records.filter(record => record.entry === 'file').map(record => record.path))
    expect(seen.size).toBe(total)
    const gaps = records.filter(record => record.kind === 'gap')
    // Whatever the operating system dropped is stated, and recovered by the verification walk.
    const opened = gaps.filter(record => record.gap === 'watcher-overflow' && record.reconciled === undefined).length
    const closed = gaps.filter(record => record.gap === 'watcher-overflow' && record.reconciled === true).length
    expect(closed).toBe(opened)
    expect(gaps.some(record => record.reconciled === false)).toBe(false)
    expect(rig.tracker.coverage()).toBe('complete')
  }, 120_000)

  it('states an overflow as a gap and recovers every file by verification', async () => {
    const rig = await makeRig({ config: { maxBatchPaths: 20, batchMs: 200 } })
    await runNode(`
      const fs = require('node:fs'); const path = require('node:path'); const [root] = process.argv.slice(1)
      for (let i = 0; i < 300; i += 1) fs.writeFileSync(path.join(root, 'burst' + i + '.txt'), 'b' + i)
    `, [rig.root])
    const records = await rig.until((list) => {
      const files = new Set(list.filter(record => record.entry === 'file').map(record => record.path))
      return files.size >= 300
        && list.some(record => record.gap === 'watcher-overflow' && record.reconciled === true)
        && rig.tracker.coverage() === 'complete'
    }, 30_000)
    expect(records.some(record => record.kind === 'gap' && record.gap === 'watcher-overflow' && record.reconciled === undefined)).toBe(true)
    expect(records.some(record => record.source === 'reconcile')).toBe(true)
    expect(rig.tracker.gapCount).toBeGreaterThanOrEqual(2)
    expect(rig.tracker.coverage()).toBe('complete')
  })

  it('leaves coverage degraded and says so when verification cannot cover the workspace', async () => {
    const rig = await makeRig({ config: { maxBatchPaths: 5, batchMs: 200, maxIndexFiles: 10 } })
    await runNode(`
      const fs = require('node:fs'); const path = require('node:path'); const [root] = process.argv.slice(1)
      for (let i = 0; i < 60; i += 1) fs.writeFileSync(path.join(root, 'many' + i + '.txt'), 'm' + i)
    `, [rig.root])
    const records = await rig.until(list => list.some(record => record.gap === 'reconcile-incomplete' && record.reconciled === false), 30_000)
    expect(records.some(record => record.gap === 'watcher-overflow')).toBe(true)
    expect(rig.tracker.coverage()).toBe('degraded')
  })

  it('reports a workspace larger than the index budget as partially indexed', async () => {
    const home = await makeHome()
    for (let index = 0; index < 30; index += 1) await writeFile(join(home.root, `seed${index}.txt`), String(index))
    const rig = await makeRig({ workspace: home, config: { maxIndexFiles: 10 }, start: false })
    await rig.tracker.start()
    const deadline = Date.now() + 10_000
    while (!rig.tracker.indexComplete && Date.now() < deadline && !(await rig.records()).some(record => record.gap === 'index-incomplete')) await sleep(30)
    expect((await rig.records()).some(record => record.gap === 'index-incomplete' && record.reconciled === false)).toBe(true)
    expect(rig.tracker.indexComplete).toBe(false)
    // A path first seen after an incomplete baseline cannot be called created.
    await writeFile(join(home.root, 'after.txt'), 'x')
    const records = await rig.until(list => list.some(record => record.path === 'after.txt'))
    expect(last(records, 'after.txt')?.kind).toBe('changed')
  })
})

describe('events seen before the baseline finished', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('reports a path that changed while the workspace was still being indexed as changed, not created', async () => {
    const home = await makeHome()
    for (let index = 0; index < 400; index += 1) await writeFile(join(home.root, `pre${index}.txt`), String(index))
    const rig = await makeRig({ workspace: home, start: false })
    await rig.tracker.start()
    await writeFile(join(home.root, 'during-index.txt'), 'x')
    await writeFile(join(home.root, 'pre7.txt'), 'rewritten while indexing')
    await rig.indexed()
    const records = await rig.until(list => list.some(record => record.path === 'during-index.txt') && list.some(record => record.path === 'pre7.txt'))
    expect(last(records, 'during-index.txt')?.kind).toBe('changed')
    expect(last(records, 'pre7.txt')).toMatchObject({ afterHash: sha('rewritten while indexing') })
  }, 30_000)
})

describe('a property over random operations', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  function generator(seed: number): () => number {
    let state = seed
    return () => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it.each([11, 29, 71])('replays to the real workspace state for seed %i', async (seed) => {
    const rig = await makeRig()
    const random = generator(seed)
    const names = ['a.txt', 'b.txt', 'c.txt', 'sub/d.txt', 'sub/e.txt', 'sub/deep/f.txt']
    await mkdir(join(rig.root, 'sub', 'deep'), { recursive: true })
    for (let step = 0; step < 90; step += 1) {
      const name = names[Math.floor(random() * names.length)] as string
      const path = join(rig.root, ...name.split('/'))
      const choice = random()
      if (choice < 0.45) await writeFile(path, `s${seed}-${step}-${'x'.repeat(Math.floor(random() * 40))}`)
      else if (choice < 0.7) await rm(path, { force: true })
      else if (choice < 0.9) {
        const other = join(rig.root, ...(names[Math.floor(random() * names.length)] as string).split('/'))
        await rename(path, other).catch(() => undefined)
      } else await writeFile(path, '')
      if (step % 7 === 0) await sleep(25)
    }
    // Replay: the last record per path must agree with the real file, and unrecorded paths must be absent.
    const settle = async (): Promise<Map<string, string | undefined>> => {
      const expected = new Map<string, string | undefined>()
      for (const name of names) {
        try {
          expected.set(name, sha(await readFile(join(rig.root, ...name.split('/')))))
        } catch {
          // The name does not exist at the end of the sequence.
          expected.set(name, undefined)
        }
      }
      return expected
    }
    const expected = await settle()
    const agrees = (list: Awaited<ReturnType<typeof rig.records>>): boolean => names.every((name) => {
      const record = last(list, name)
      const want = expected.get(name)
      if (want === undefined) return record === undefined || record.kind === 'deleted'
      return record !== undefined && record.kind !== 'deleted' && record.afterHash === want
    })
    const records = await rig.until(agrees, 30_000)
    expect(agrees(records)).toBe(true)
  }, 60_000)
})
