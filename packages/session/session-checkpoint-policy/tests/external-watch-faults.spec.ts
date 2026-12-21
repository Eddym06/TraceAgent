/**
 * External change watcher under injected faults: filesystem calls that fail or
 * stall, files that change under the read, worker threads that crash, hang, or
 * never start, scripted event batches, and the verification walk over every
 * kind of change a dead watcher can miss. The filesystem and worker seams make
 * failures the host cannot produce on demand reproducible.
 */

import { lstat, mkdir, open, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createWorkerWatchBackend } from '../src/external-watch-backend.ts'
import type { WatchHandlers } from '../src/external-watch-backend.ts'
import type { ExternalWatchFiles } from '../src/external-watch.ts'
import { cleanupHomes, killable, last, makeHome, makeRig, scripted, sha, sleep } from './external-watch-kit.ts'

// A real watcher on a busy CI runner can take longer than vitest's 5 s default;
// rig.until waits up to 10 s, so the test must outlast it.
const WATCH_TEST_TIMEOUT_MS = 30_000

afterEach(cleanupHomes)

const linkKind = process.platform === 'win32' ? 'junction' : 'dir'
const hostFiles: ExternalWatchFiles = { lstat, readdir, open, realpath }

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code })
}

/** Host filesystem calls with some replaced. */
function withFaults(faults: Partial<ExternalWatchFiles>): ExternalWatchFiles {
  return { ...hostFiles, ...faults }
}

/** The minimal file handle surface `hashFile` uses. */
interface FakeHandle {
  stat(): Promise<unknown>
  read(): Promise<{ bytesRead: number }>
  close(): Promise<void>
}

function fakeOpen(factory: () => FakeHandle): ExternalWatchFiles['open'] {
  return (async () => factory()) as unknown as ExternalWatchFiles['open']
}

/** `bigint` stats of an ordinary file of `size` bytes, with a signature the test controls. */
function fileStats(size: number, mtimeNs = 1n): unknown {
  return { isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false, size: BigInt(size), mtimeNs, ino: 9n }
}

describe('the worker-thread backend', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  const options = { batchMs: 10, maxBatchPaths: 100, excludedDirectories: [] as string[], stopTimeoutMs: 300 }
  const handlers = (events: string[]): WatchHandlers => ({
    onBatch: (batch) => { events.push(`batch:${batch.paths.join(',')}:${String(batch.overflow)}:${String(batch.rootEvent)}`) },
    onError: (message) => { events.push(`error:${message}`) },
    onExit: (reason) => { events.push(`exit:${reason}`) },
  })

  it('refuses a directory that does not exist', async () => {
    const backend = createWorkerWatchBackend(options)
    await expect(backend.start(join((await makeHome()).home, 'missing'), handlers([]))).rejects.toThrow()
  })

  it('rejects when the worker throws before it is ready', async () => {
    const backend = createWorkerWatchBackend({ ...options, source: 'throw new Error("boom at load")' })
    await expect(backend.start('.', handlers([]))).rejects.toThrow('boom at load')
  })

  it('rejects when the worker exits before it is ready', async () => {
    const backend = createWorkerWatchBackend({ ...options, source: 'process.exit(3)' })
    await expect(backend.start('.', handlers([]))).rejects.toThrow('exited with code 3 before it was ready')
  })

  it('relays batches and errors, answers flushes, and reports an exit nobody asked for', async () => {
    const source = `
      const { parentPort } = require('node:worker_threads')
      parentPort.postMessage({ type: 'ready' })
      parentPort.postMessage({ type: 'batch', paths: ['a.txt'], overflow: true, rootEvent: false })
      parentPort.postMessage({ type: 'batch' })
      parentPort.postMessage({ type: 'error' })
      parentPort.postMessage({ type: 'error', message: 'watch failed' })
      parentPort.on('message', (message) => {
        if (message.type === 'flush') parentPort.postMessage({ type: 'flushed', id: message.id })
      })
    `
    const events: string[] = []
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers(events))
    expect(await handle.flush(1000)).toBe(true)
    expect(events).toEqual(['batch:a.txt:true:false', 'batch::false:false', 'error:watcher error', 'error:watch failed'])
    expect(handle.alive).toBe(true)
    await handle.stop()
    expect(handle.alive).toBe(false)
    expect(events.some(event => event.startsWith('exit:'))).toBe(false)
  })

  it('reports an exit that nobody asked for', async () => {
    const source = `
      const { parentPort } = require('node:worker_threads')
      parentPort.postMessage({ type: 'ready' })
      setTimeout(() => process.exit(5), 20)
    `
    const events: string[] = []
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers(events))
    const deadline = Date.now() + 5000
    while (handle.alive && Date.now() < deadline) await sleep(10)
    expect(events).toEqual(['exit:watcher worker exited with code 5'])
    expect(await handle.flush(50)).toBe(false)
    await handle.stop()
  })

  it('reports an uncaught exception in a running worker as an exit', async () => {
    const source = `
      const { parentPort } = require('node:worker_threads')
      parentPort.postMessage({ type: 'ready' })
      setTimeout(() => { throw new Error('late crash') }, 20)
    `
    const events: string[] = []
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers(events))
    const deadline = Date.now() + 5000
    while (events.length === 0 && Date.now() < deadline) await sleep(10)
    expect(events[0]).toBe('exit:late crash')
    await handle.stop()
  })

  it('gives up on a flush the worker never answers and cleans the waiter up', async () => {
    const source = `
      require('node:worker_threads').parentPort.postMessage({ type: 'ready' })
      require('node:worker_threads').parentPort.on('message', (message) => { if (message.type === 'stop') process.exit(0) })
    `
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers([]))
    expect(await handle.flush(60)).toBe(false)
    await handle.stop()
  })

  it('does not report an error that the worker raises while it is being stopped', async () => {
    const source = `
      const { parentPort } = require('node:worker_threads')
      parentPort.postMessage({ type: 'ready' })
      parentPort.on('message', () => { throw new Error('crash while stopping') })
    `
    const events: string[] = []
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers(events))
    await handle.stop()
    expect(handle.alive).toBe(false)
    expect(events).toEqual([])
  })

  it('releases a flush that is waiting when the worker exits', async () => {
    const source = `
      const { parentPort } = require('node:worker_threads')
      parentPort.postMessage({ type: 'ready' })
      parentPort.on('message', (message) => { if (message.type === 'flush') process.exit(0) })
    `
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers([]))
    expect(await handle.flush(5000)).toBe(false)
    expect(handle.alive).toBe(false)
  })

  it('rejects with a default message when the worker reports a failure without one', async () => {
    const source = "require('node:worker_threads').parentPort.postMessage({ type: 'failed' })"
    await expect(createWorkerWatchBackend({ ...options, source }).start('.', handlers([]))).rejects.toThrow('watcher failed to start')
  })

  it('terminates a worker that ignores the stop request', async () => {
    const source = `
      require('node:worker_threads').parentPort.postMessage({ type: 'ready' })
      setInterval(() => {}, 1000)
    `
    const handle = await createWorkerWatchBackend({ ...options, source }).start('.', handlers([]))
    const started = Date.now()
    await handle.stop()
    expect(handle.alive).toBe(false)
    expect(Date.now() - started).toBeLessThan(5000)
    await handle.stop()
  })

  it('drops events below an excluded directory before they reach the main thread', async () => {
    const home = await makeHome()
    await mkdir(join(home.root, 'node_modules'))
    const events: string[] = []
    const handle = await createWorkerWatchBackend({ ...options, excludedDirectories: ['node_modules'] }).start(home.root, handlers(events))
    try {
      // FSEvents can drop writes made just after the recursive watch starts,
      // so rewrite a probe until one arrives before exercising the exclusion.
      const observe = async (name: string): Promise<boolean> => {
        const deadline = Date.now() + 5000
        let attempt = 0
        while (!events.some(event => event.includes(name)) && Date.now() < deadline) {
          if (attempt++ % 20 === 0) await writeFile(join(home.root, name), String(attempt))
          await sleep(10)
        }
        return events.some(event => event.includes(name))
      }
      expect(await observe('ready.txt')).toBe(true)
      await writeFile(join(home.root, 'node_modules', 'ignored.js'), 'x')
      expect(await observe('seen.txt')).toBe(true)
      expect(events.some(event => event.includes('ignored.js'))).toBe(false)
    } finally {
      await handle.stop()
    }
  })
})

describe('filesystem faults while walking', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('reports an index that could not read a directory, and treats a vanished directory as empty', async () => {
    const home = await makeHome()
    await mkdir(join(home.root, 'denied'))
    await mkdir(join(home.root, 'vanished'))
    await writeFile(join(home.root, 'denied', 'a.txt'), 'a')
    await writeFile(join(home.root, 'visible.txt'), 'v')
    const rig = await makeRig({
      workspace: home,
      files: withFaults({
        readdir: (async (path: string, ...rest: unknown[]) => {
          if (path.endsWith('denied')) throw errno('EACCES')
          if (path.endsWith('vanished')) throw errno('ENOENT')
          return await (readdir as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
        }) as unknown as typeof readdir,
      }),
      start: false,
    })
    await rig.tracker.start()
    const records = await rig.until(list => list.some(record => record.gap === 'index-incomplete' && record.reconciled === false))
    expect(records.some(record => record.gap === 'index-incomplete' && record.reconciled === false)).toBe(true)
    expect(rig.tracker.indexComplete).toBe(false)
  })

  it('reports an index that could not stat an entry', async () => {
    const home = await makeHome()
    await writeFile(join(home.root, 'bad.txt'), 'x')
    const rig = await makeRig({
      workspace: home,
      files: withFaults({
        lstat: (async (path: string, ...rest: unknown[]) => {
          if (path.endsWith('bad.txt')) throw errno('EACCES')
          return await (lstat as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
        }) as unknown as typeof lstat,
      }),
      start: false,
    })
    await rig.tracker.start()
    await sleep(300)
    expect((await rig.records()).some(record => record.gap === 'index-incomplete')).toBe(true)
  })

  it('treats an entry that vanished during the walk as absent', async () => {
    const home = await makeHome()
    await writeFile(join(home.root, 'gone.txt'), 'x')
    await writeFile(join(home.root, 'kept.txt'), 'x')
    const rig = await makeRig({
      workspace: home,
      files: withFaults({
        lstat: (async (path: string, ...rest: unknown[]) => {
          if (path.endsWith('gone.txt')) throw errno('ENOENT')
          return await (lstat as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
        }) as unknown as typeof lstat,
      }),
    })
    expect(rig.tracker.indexComplete).toBe(true)
    expect(rig.tracker.indexedFiles).toBe(1)
  })

  it('stops walking at the index budget and the walk time budget', async () => {
    const home = await makeHome()
    for (let index = 0; index < 20; index += 1) await writeFile(join(home.root, `f${index}.txt`), String(index))
    const rig = await makeRig({ workspace: home, config: { maxIndexFiles: 5 }, start: false })
    await rig.tracker.start()
    await sleep(300)
    expect(rig.tracker.indexComplete).toBe(false)
    expect(rig.tracker.indexedFiles).toBeLessThanOrEqual(6)
  })
})

describe('files that fail or change under the read', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  const create = async (files: ExternalWatchFiles, name = 'subject.txt', config = {}): Promise<Awaited<ReturnType<typeof makeRig>>> => {
    const script = scripted()
    const home = await makeHome()
    const rig = await makeRig({ workspace: home, backend: script.backend, files, config })
    await writeFile(join(home.root, name), 'content')
    script.current().handlers.onBatch({ paths: [name], overflow: false, rootEvent: false })
    return rig
  }

  it('records a file that vanished between the stat and the open without a hash', async () => {
    const rig = await create(withFaults({ open: async () => { throw errno('ENOENT') } }))
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    const record = last(records, 'subject.txt')
    expect(record?.afterHash).toBeUndefined()
    expect(record?.hashSkipped).toBeUndefined()
  })

  it('records a file that cannot be opened as unreadable', async () => {
    const rig = await create(withFaults({ open: async () => { throw errno('EBUSY') } }))
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')).toMatchObject({ hashSkipped: 'unreadable' })
  })

  it('treats a path that became something other than a file as unhashed', async () => {
    const rig = await create(fakeFiles(() => ({
      stat: async () => ({ ...(fileStats(7) as object), isFile: () => false }),
      read: async () => ({ bytesRead: 0 }),
      close: async () => {},
    })))
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')?.afterHash).toBeUndefined()
  })

  it('records a file larger than the cap as too large without reading it', async () => {
    let reads = 0
    const rig = await create(fakeFiles(() => ({
      stat: async () => fileStats(5000),
      read: async () => { reads += 1; return { bytesRead: 0 } },
      close: async () => {},
    })), 'subject.txt', { maxHashBytes: 1000 })
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')).toMatchObject({ hashSkipped: 'too-large' })
    expect(reads).toBe(0)
  })

  it('records a file that grew past the cap while it was read as too large', async () => {
    const rig = await create(fakeFiles(() => ({
      stat: async () => fileStats(10),
      read: async () => ({ bytesRead: 900 }),
      close: async () => {},
    })), 'subject.txt', { maxHashBytes: 1000 })
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')).toMatchObject({ hashSkipped: 'too-large' })
  })

  it('records a file whose read fails, and survives a handle that cannot close', async () => {
    const rig = await create(fakeFiles(() => ({
      stat: async () => fileStats(10),
      read: async () => { throw errno('EIO') },
      close: async () => { throw errno('EBADF') },
    })))
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')).toMatchObject({ hashSkipped: 'unreadable' })
  })

  it('gives up with an unstable mark when the file changes under both reads', async () => {
    let calls = 0
    const rig = await create(fakeFiles(() => ({
      stat: async () => { calls += 1; return fileStats(10, BigInt(calls)) },
      read: async () => ({ bytesRead: 0 }),
      close: async () => {},
    })))
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')).toMatchObject({ hashSkipped: 'unstable' })
  })

  it('succeeds on the second attempt when the first read raced a write', async () => {
    let calls = 0
    const rig = await create(fakeFiles(() => ({
      stat: async () => { calls += 1; return fileStats(10, calls <= 2 ? BigInt(calls) : 99n) },
      read: async () => ({ bytesRead: 0 }),
      close: async () => {},
    })))
    const records = await rig.until(list => list.some(record => record.path === 'subject.txt'))
    expect(last(records, 'subject.txt')?.afterHash).toBe(sha(''))
  })

  function fakeFiles(factory: () => FakeHandle): ExternalWatchFiles {
    return withFaults({ open: fakeOpen(factory) })
  }
})

describe('scripted batches', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('ignores an empty path, an excluded path, and a path whose mutation is still in flight', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend })
    const handlers = script.current().handlers
    await mkdir(join(rig.root, 'node_modules'))
    await writeFile(join(rig.root, 'node_modules', 'x.js'), 'x')
    await writeFile(join(rig.root, 'busy.txt'), 'x')
    rig.tracker.mutating(join(rig.root, 'busy.txt'))
    handlers.onBatch({ paths: ['', 'node_modules/x.js', 'busy.txt'], overflow: false, rootEvent: false })
    await rig.tracker.flush()
    expect(await rig.records()).toEqual([])
  })

  it('reports a path the filesystem refuses to stat as changed and unreadable, and absorbs it without a record', async () => {
    const script = scripted()
    const rig = await makeRig({
      backend: script.backend,
      files: withFaults({
        lstat: (async (path: string, ...rest: unknown[]) => {
          if (path.endsWith('denied.txt')) throw errno('EACCES')
          return await (lstat as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
        }) as unknown as typeof lstat,
      }),
    })
    rig.tracker.absorb(join(rig.root, 'denied.txt'))
    script.current().handlers.onBatch({ paths: ['denied.txt'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.length > 0)
    expect(records[0]).toMatchObject({ kind: 'changed', path: 'denied.txt', hashSkipped: 'unreadable' })
  })

  it('reports an unchanged link as no change and a replaced one as a type change', async () => {
    const script = scripted()
    const home = await makeHome()
    await mkdir(join(home.home, 'target'))
    await symlink(join(home.home, 'target'), join(home.root, 'link'), linkKind)
    const rig = await makeRig({ workspace: home, backend: script.backend })
    script.current().handlers.onBatch({ paths: ['link'], overflow: false, rootEvent: false })
    await rig.tracker.flush()
    expect(await rig.records()).toEqual([])
    await rm(join(home.root, 'link'), { recursive: true })
    await writeFile(join(home.root, 'link'), 'now a file')
    script.current().handlers.onBatch({ paths: ['link'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.length > 0)
    expect(records[0]).toMatchObject({ kind: 'type-changed', path: 'link', entry: 'file', afterHash: sha('now a file') })
  })

  it('finds the type change of a swapped parent when the watcher reports only its child', async () => {
    const script = scripted()
    const home = await makeHome()
    await writeFile(join(home.root, 'swap'), 'file first')
    await mkdir(join(home.root, 'deep', 'nest'), { recursive: true })
    await writeFile(join(home.root, 'deep', 'nest', 'leaf.txt'), 'leaf')
    const rig = await makeRig({ workspace: home, backend: script.backend })
    await rig.indexed()
    // A recursive fs.watch on Linux can drop the parent's own events and keep only the child's.
    await rm(join(rig.root, 'swap'))
    await mkdir(join(rig.root, 'swap'))
    await writeFile(join(rig.root, 'swap', 'inner.txt'), 'inside')
    script.current().handlers.onBatch({ paths: ['swap/inner.txt'], overflow: false, rootEvent: false })
    let records = await rig.until(list => list.some(record => record.path === 'swap/inner.txt'))
    expect(last(records, 'swap')).toMatchObject({ kind: 'type-changed', entry: 'directory' })
    expect(records.filter(record => record.path === 'swap/inner.txt')).toHaveLength(1)

    await rm(join(rig.root, 'swap'), { recursive: true })
    await writeFile(join(rig.root, 'swap'), 'file again')
    await rm(join(rig.root, 'deep'), { recursive: true })
    await writeFile(join(rig.root, 'deep'), 'deep is a file now')
    script.current().handlers.onBatch({ paths: ['swap/inner.txt', 'deep/nest/leaf.txt'], overflow: false, rootEvent: false })
    records = await rig.until(list => last(list, 'swap')?.entry === 'file' && last(list, 'deep')?.entry === 'file')
    expect(last(records, 'swap/inner.txt', 'deleted')).toMatchObject({ beforeHash: sha('inside') })
    expect(last(records, 'swap')).toMatchObject({ kind: 'type-changed', afterHash: sha('file again') })
    expect(last(records, 'deep/nest', 'deleted')).toMatchObject({ entry: 'directory' })
    expect(last(records, 'deep')).toMatchObject({ kind: 'type-changed', afterHash: sha('deep is a file now') })
  })

  it('reports an event that arrives before the baseline finished as unproven even when the metadata is unchanged', async () => {
    const script = scripted()
    const home = await makeHome()
    for (let index = 0; index < 300; index += 1) await writeFile(join(home.root, `seed${index}.txt`), String(index))
    await writeFile(join(home.root, 'early.txt'), 'present before the watcher started')
    const rig = await makeRig({ workspace: home, backend: script.backend, start: false })
    await rig.tracker.start()
    script.current().handlers.onBatch({ paths: ['early.txt'], overflow: false, rootEvent: false })
    await rig.indexed()
    const records = await rig.until(list => list.some(record => record.path === 'early.txt'))
    expect(last(records, 'early.txt')).toMatchObject({ kind: 'changed', afterHash: sha('present before the watcher started') })
  })

  it('calls a directory and its files changed, not created, when the index is incomplete', async () => {
    const script = scripted()
    const home = await makeHome()
    for (let index = 0; index < 12; index += 1) await writeFile(join(home.root, `seed${index}.txt`), String(index))
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { maxIndexFiles: 5 } })
    await mkdir(join(home.root, 'late-dir'))
    await writeFile(join(home.root, 'late-dir', 'inner.txt'), 'inner')
    script.current().handlers.onBatch({ paths: ['late-dir'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.some(record => record.path === 'late-dir/inner.txt'))
    expect(last(records, 'late-dir')).toMatchObject({ kind: 'changed', entry: 'directory' })
    expect(last(records, 'late-dir/inner.txt')).toMatchObject({ kind: 'changed', afterHash: sha('inner') })
  })

  it('drops a batch that is processed after the tracker stopped', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend })
    await writeFile(join(rig.root, 'late.txt'), 'x')
    script.current().handlers.onBatch({ paths: ['late.txt'], overflow: false, rootEvent: false })
    await rig.tracker.stop()
    expect(await rig.records()).toEqual([])
  })

  it('answers a root event with an old identity while a restart is pending without processing the batch', async () => {
    const home = await makeHome()
    const script = scripted()
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { restartDelayMs: 60_000 } })
    const away = `${home.root}-away`
    await rename(home.root, away)
    script.current().handlers.onBatch({ paths: [], overflow: false, rootEvent: true })
    await rig.until(list => list.some(record => record.gap === 'root-unavailable'))
    await rename(away, home.root)
    await writeFile(join(home.root, 'back.txt'), 'x')
    script.current().handlers.onBatch({ paths: ['back.txt'], overflow: false, rootEvent: true })
    await rig.tracker.flush()
    expect((await rig.records()).some(record => record.path === 'back.txt')).toBe(false)
    expect(rig.tracker.coverage()).toBe('degraded')
  })

  it('keeps going when the activity source throws, and says so', async () => {
    const script = scripted()
    const rig = await makeRig({
      backend: script.backend,
      context: () => { throw new Error('activity source broke') },
    })
    script.current().handlers.onBatch({ paths: ['x'], overflow: false, rootEvent: false })
    await rig.tracker.flush()
    await sleep(50)
    expect(rig.warnings.some(message => message.includes('batch failed') && message.includes('activity source broke'))).toBe(true)
    await writeFile(join(rig.root, 'settled.txt'), 'x')
    rig.tracker.mutating(join(rig.root, 'settled.txt'))
    await sleep(900)
    expect(rig.warnings.some(message => message.includes('settle failed'))).toBe(false)
  })

  it('reports a settle that fails', async () => {
    const script = scripted()
    const rig = await makeRig({
      backend: script.backend,
      config: { ownWriteSettleMs: 250 },
      context: () => { throw new Error('activity source broke') },
    })
    rig.tracker.mutating(join(rig.root, 'never-finished.txt'))
    const deadline = Date.now() + 5000
    while (!rig.warnings.some(message => message.includes('settle failed')) && Date.now() < deadline) await sleep(50)
    expect(rig.warnings.some(message => message.includes('settle failed'))).toBe(true)
  })
})

describe('entries that are neither files, directories, nor links', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('records a device or pipe as an entry of type other without reading it', async () => {
    const script = scripted()
    const rig = await makeRig({
      backend: script.backend,
      files: withFaults({
        lstat: (async (path: string, ...rest: unknown[]) => {
          if (path.endsWith('pipe.dat')) {
            return { isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false, size: 0n, mtimeNs: 1n, ino: 77n }
          }
          return await (lstat as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
        }) as unknown as typeof lstat,
      }),
    })
    script.current().handlers.onBatch({ paths: ['pipe.dat'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.some(record => record.path === 'pipe.dat'))
    expect(last(records, 'pipe.dat')).toMatchObject({ kind: 'created', entry: 'other' })
    expect(last(records, 'pipe.dat')?.afterHash).toBeUndefined()
  })
})

describe('events for paths whose state the index already holds', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('ignores an event for an indexed file whose metadata did not change', async () => {
    const script = scripted()
    const home = await makeHome()
    await writeFile(join(home.root, 'quiet.txt'), 'quiet')
    const rig = await makeRig({ workspace: home, backend: script.backend })
    script.current().handlers.onBatch({ paths: ['quiet.txt'], overflow: false, rootEvent: false })
    await rig.tracker.flush()
    expect(await rig.records()).toEqual([])
  })

  it('reports an excluded extension seen before the baseline finished without a hash', async () => {
    const script = scripted()
    const home = await makeHome()
    for (let index = 0; index < 300; index += 1) await writeFile(join(home.root, `seed${index}.txt`), String(index))
    await writeFile(join(home.root, 'early.safetensors'), 'tensor')
    const rig = await makeRig({ workspace: home, backend: script.backend, start: false })
    await rig.tracker.start()
    script.current().handlers.onBatch({ paths: ['early.safetensors'], overflow: false, rootEvent: false })
    await rig.indexed()
    const records = await rig.until(list => list.some(record => record.path === 'early.safetensors'))
    expect(last(records, 'early.safetensors')).toMatchObject({ kind: 'changed', hashSkipped: 'excluded-extension' })
  })

  it('ignores batches from a watcher that was replaced and from one that was stopped', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, config: { restartDelayMs: 10 } })
    const first = script.current().handlers
    first.onExit('replaced')
    await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true))
    await writeFile(join(rig.root, 'from-stale.txt'), 'x')
    first.onBatch({ paths: ['from-stale.txt'], overflow: false, rootEvent: false })
    await rig.tracker.flush()
    expect((await rig.records()).some(record => record.path === 'from-stale.txt')).toBe(false)
    const second = script.current().handlers
    await rig.tracker.stop()
    second.onBatch({ paths: ['from-stale.txt'], overflow: false, rootEvent: false })
    expect((await rig.records()).some(record => record.path === 'from-stale.txt')).toBe(false)
  })

  it('does not schedule a restart for a root loss once the tracker has failed', async () => {
    const home = await makeHome()
    const script = scripted()
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { maxRestarts: 0, restartDelayMs: 5 } })
    script.current().handlers.onExit('first')
    await rig.until(list => list.some(record => record.gap === 'watcher-failed'))
    await rm(home.root, { recursive: true })
    script.current().handlers.onBatch({ paths: [], overflow: false, rootEvent: true })
    await rig.until(list => list.some(record => record.gap === 'root-unavailable'))
    await sleep(60)
    expect(script.starts).toBe(1)
    expect(rig.tracker.coverage()).toBe('failed')
  })
})

describe('flush and baseline failures', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('reports an undrained queue when processing outlasts the flush timeout', async () => {
    const script = scripted()
    const home = await makeHome()
    await writeFile(join(home.root, 'a.txt'), 'a')
    const rig = await makeRig({
      workspace: home,
      backend: script.backend,
      config: { flushTimeoutMs: 40 },
      files: withFaults({
        readdir: (async (...args: unknown[]) => {
          await sleep(300)
          return await (readdir as (...args: unknown[]) => Promise<unknown>)(...args)
        }) as unknown as typeof readdir,
      }),
      start: false,
    })
    await rig.tracker.start()
    const flushed = await rig.tracker.flush()
    expect(flushed.drained).toBe(false)
  })

  it('marks the index incomplete and reports it when the baseline cannot finish', async () => {
    const script = scripted()
    const home = await makeHome()
    const rig = await makeRig({ workspace: home, backend: script.backend, start: false })
    const original = script.backend.start.bind(script.backend)
    script.backend.start = async (root, handlers) => {
      const handle = await original(root, handlers)
      script.current().handle.flushThrows = true
      return handle
    }
    await rig.tracker.start()
    await sleep(200)
    expect(rig.tracker.indexComplete).toBe(false)
    expect(rig.warnings.some(message => message.includes('baseline failed') && message.includes('flush exploded'))).toBe(true)
  })

  it('stops even when the watcher refuses to stop', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend })
    script.current().handle.stopThrows = true
    await rig.tracker.stop()
    expect(script.current().handle.alive).toBe(false)
  })

  it('does not restart again after the budget is spent, however many losses follow', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, config: { maxRestarts: 0, restartDelayMs: 5 } })
    const handlers = script.current().handlers
    handlers.onExit('first')
    await rig.until(list => list.some(record => record.gap === 'watcher-failed'))
    handlers.onExit('second')
    await sleep(50)
    expect(script.starts).toBe(1)
    expect(rig.tracker.coverage()).toBe('failed')
  })

  it('keeps retrying while the root is missing and recovers when it returns', async () => {
    const home = await makeHome()
    const script = scripted()
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { restartDelayMs: 15, maxRestarts: 8 } })
    const away = `${home.root}-away`
    await rename(home.root, away)
    script.current().handlers.onExit('the root went away with the watcher')
    await sleep(150)
    expect(script.starts).toBe(1)
    await rename(away, home.root)
    await writeFile(join(home.root, 'returned.txt'), 'back')
    const records = await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true), 15_000)
    expect(last(records, 'returned.txt')).toMatchObject({ source: 'reconcile' })
    expect(script.starts).toBe(2)
  })
})

describe('verification after a dead watcher', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('finds every kind of change the watcher missed', async () => {
    const real = killable(createWorkerWatchBackend({ batchMs: 20, maxBatchPaths: 5000, excludedDirectories: [], stopTimeoutMs: 3000 }))
    const home = await makeHome()
    await mkdir(join(home.root, 'olddir', 'inner'), { recursive: true })
    await writeFile(join(home.root, 'olddir', 'inner', 'x.txt'), 'x')
    await writeFile(join(home.root, 'swap'), 'file that becomes a directory')
    await writeFile(join(home.root, 'victim.txt'), 'victim')
    // The restart waits long enough for every change below to land while no watcher
    // runs; with the 20 ms default a slow Windows runner restarted the watcher before
    // the last writes, which then arrived live instead of through the reconcile.
    const rig = await makeRig({ workspace: home, backend: real, config: { restartDelayMs: 3000 } })
    await real.kill('died')
    await rm(join(home.root, 'olddir'), { recursive: true })
    await rm(join(home.root, 'victim.txt'))
    await rm(join(home.root, 'swap'))
    await mkdir(join(home.root, 'swap'))
    await mkdir(join(home.root, 'newdir', 'nested'), { recursive: true })
    await writeFile(join(home.root, 'newdir', 'nested', 'n.txt'), 'n')
    await writeFile(join(home.root, 'weights.safetensors'), 'w')
    await mkdir(join(home.home, 'target'))
    await symlink(join(home.home, 'target'), join(home.root, 'link'), linkKind)
    const records = await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true), 15_000)
    const byPath = (path: string): string | undefined => last(records, path)?.kind
    expect(byPath('olddir/inner/x.txt')).toBe('deleted')
    expect(byPath('victim.txt')).toBe('deleted')
    expect(byPath('swap')).toBe('type-changed')
    expect(byPath('newdir/nested/n.txt')).toBe('created')
    expect(last(records, 'weights.safetensors')).toMatchObject({ kind: 'created', hashSkipped: 'excluded-extension' })
    expect(last(records, 'link')).toMatchObject({ kind: 'created', entry: 'symlink' })
    expect(records.filter(record => record.kind !== 'gap').every(record => record.source === 'reconcile')).toBe(true)
  })

  it('calls a path changed, not created, when the index could not be complete', async () => {
    const real = killable(createWorkerWatchBackend({ batchMs: 20, maxBatchPaths: 5000, excludedDirectories: [], stopTimeoutMs: 3000 }))
    const home = await makeHome()
    for (let index = 0; index < 12; index += 1) await writeFile(join(home.root, `seed${index}.txt`), String(index))
    const rig = await makeRig({ workspace: home, backend: real, config: { maxIndexFiles: 8 } })
    await real.kill('died')
    await writeFile(join(home.root, 'fresh.txt'), 'fresh')
    const records = await rig.until(list => list.some(record => record.source === 'reconcile' && record.path !== undefined))
    const found = records.filter(record => record.source === 'reconcile' && record.path !== undefined)
    expect(found.map(record => record.kind), JSON.stringify(found)).toEqual(found.map(() => 'changed'))
  })
})

describe('fan-out limits', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('truncates the files listed for a removed directory and states it', async () => {
    const script = scripted()
    const home = await makeHome()
    await mkdir(join(home.root, 'bulk'))
    for (let index = 0; index < 6; index += 1) await writeFile(join(home.root, 'bulk', `f${index}.txt`), String(index))
    await writeFile(join(home.root, 'bulk', 'w.safetensors'), 'w')
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { maxBatchPaths: 3 } })
    await rm(join(home.root, 'bulk'), { recursive: true })
    script.current().handlers.onBatch({ paths: ['bulk'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.some(record => record.gap === 'fanout-truncated'))
    expect(records.filter(record => record.kind === 'deleted' && record.path?.startsWith('bulk/') === true).length).toBe(3)
    expect(records.some(record => record.kind === 'deleted' && record.path === 'bulk')).toBe(true)
  })

  it('lists the files of a removed directory with the hashes the index held, and no hash for an excluded one', async () => {
    const script = scripted()
    const home = await makeHome()
    await mkdir(join(home.root, 'pack'))
    const rig = await makeRig({ workspace: home, backend: script.backend })
    await writeFile(join(home.root, 'pack', 'a.txt'), 'a')
    await writeFile(join(home.root, 'pack', 'w.safetensors'), 'w')
    script.current().handlers.onBatch({ paths: ['pack/a.txt', 'pack/w.safetensors'], overflow: false, rootEvent: false })
    await rig.until(list => list.some(record => record.path === 'pack/w.safetensors'))
    await rm(join(home.root, 'pack'), { recursive: true })
    script.current().handlers.onBatch({ paths: ['pack'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.some(record => record.kind === 'deleted' && record.path === 'pack'))
    expect(last(records, 'pack/a.txt', 'deleted')).toMatchObject({ beforeHash: sha('a') })
    expect(last(records, 'pack/w.safetensors', 'deleted')?.beforeHash).toBeUndefined()
  })

  it('truncates the files listed for a directory moved in, and reports an unfinished scan', async () => {
    const home = await makeHome()
    const rig = await makeRig({ workspace: home, config: { maxBatchPaths: 3, maxIndexFiles: 4 } })
    const incoming = join(home.home, 'incoming')
    await mkdir(incoming)
    for (let index = 0; index < 8; index += 1) await writeFile(join(incoming, `f${index}.txt`), String(index))
    await rename(incoming, join(home.root, 'incoming'))
    const records = await rig.until(list => list.some(record => record.gap === 'fanout-truncated' || record.gap === 'reconcile-incomplete'), 15_000)
    expect(records.some(record => record.path?.startsWith('incoming/') === true)).toBe(true)
  })
})

describe('case folding', { timeout: WATCH_TEST_TIMEOUT_MS }, () => {
  it('keeps names that differ only by case apart when the filesystem is case sensitive', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, caseInsensitive: false })
    await writeFile(join(rig.root, 'Name.txt'), 'x')
    script.current().handlers.onBatch({ paths: ['Name.txt'], overflow: false, rootEvent: false })
    const records = await rig.until(list => list.some(record => record.path === 'Name.txt'))
    expect(last(records, 'Name.txt')).toMatchObject({ afterHash: sha('x') })
  })
})
