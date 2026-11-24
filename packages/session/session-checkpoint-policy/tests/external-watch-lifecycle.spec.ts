/**
 * External change watcher lifecycle: a watcher that dies or restarts mid-turn,
 * restarts that keep failing, a watcher that stops answering, the workspace
 * root deleted or moved, a timeline that cannot be written, a session reopened
 * after a restart, and disposal that leaves no thread behind.
 */

import { mkdir, readFile, rename, rm, writeFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createExternalTimeline } from '@eddym06/traceagent-workspace-change-journal'
import type { ExternalChangeRecord, ExternalTimeline } from '@eddym06/traceagent-workspace-change-journal'
import { createWorkerWatchBackend } from '../src/external-watch-backend.ts'
import type { WatchBackend, WatchBatch, WatchHandle, WatchHandlers } from '../src/external-watch-backend.ts'
import { createExternalWatchTracker, resolveExternalWatchConfig } from '../src/external-watch.ts'
import { cleanupHomes, killable, last, makeHome, makeRig, SESSION, sha, sleep } from './external-watch-kit.ts'

afterEach(cleanupHomes)

const exclusions = { directories: ['node_modules'], extensions: ['.safetensors'] }

function realBackend(): WatchBackend {
  return createWorkerWatchBackend({ batchMs: 20, maxBatchPaths: 5000, excludedDirectories: exclusions.directories, stopTimeoutMs: 3000 })
}

/** A scripted watcher: the test decides which batches, errors, and exits the tracker sees. */
function scripted(): {
  backend: WatchBackend
  starts: number
  current(): { handlers: WatchHandlers; handle: WatchHandle & { alive: boolean; answers: boolean } }
  failures: { count: number }
} {
  const state = {
    starts: 0,
    handlers: undefined as WatchHandlers | undefined,
    handle: undefined as (WatchHandle & { alive: boolean; answers: boolean }) | undefined,
    failures: { count: 0 },
  }
  const backend: WatchBackend = {
    async start(_root, handlers) {
      state.starts += 1
      if (state.failures.count > 0) {
        state.failures.count -= 1
        throw new Error('scripted start failure')
      }
      const handle = {
        alive: true,
        answers: true,
        async flush() {
          return handle.answers
        },
        async stop() {
          handle.alive = false
        },
      }
      state.handlers = handlers
      state.handle = handle
      return handle
    },
  }
  return {
    backend,
    get starts() {
      return state.starts
    },
    current: () => ({
      handlers: state.handlers as WatchHandlers,
      handle: state.handle as WatchHandle & { alive: boolean; answers: boolean },
    }),
    failures: state.failures,
  }
}

const batch = (overrides: Partial<WatchBatch> = {}): WatchBatch => ({ paths: [], overflow: false, rootEvent: false, ...overrides })

describe('a watcher that dies mid-turn', () => {
  it('records the gap, restarts, and recovers what changed while it was down by verification', async () => {
    const real = killable(realBackend())
    const rig = await makeRig({ backend: real, turn: 3 })
    await writeFile(join(rig.root, 'before.txt'), 'before the failure')
    await rig.until(list => list.some(record => record.path === 'before.txt'))

    await real.kill('thread crashed')
    // Nothing is watching: these changes are only visible to the verification walk.
    await writeFile(join(rig.root, 'during-outage.txt'), 'written while down')
    await writeFile(join(rig.root, 'before.txt'), 'changed while down')
    await rm(join(rig.root, 'nothing-here'), { force: true })

    const records = await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true), 15_000)
    expect(records.some(record => record.kind === 'gap' && record.gap === 'watcher-died' && record.reconciled === undefined)).toBe(true)
    expect(last(records, 'during-outage.txt')).toMatchObject({ source: 'reconcile', afterHash: sha('written while down') })
    expect(last(records, 'before.txt', 'modified')).toMatchObject({ source: 'reconcile', beforeHash: sha('before the failure') })
    expect(real.starts).toBe(2)
    expect(rig.tracker.coverage()).toBe('complete')
    expect(rig.warnings.some(message => message.includes('thread crashed'))).toBe(true)

    // The restarted watcher reports live events again.
    await writeFile(join(rig.root, 'after-restart.txt'), 'live again')
    const live = await rig.until(list => list.some(record => record.path === 'after-restart.txt'))
    expect(last(live, 'after-restart.txt')?.source).toBe('watch')
  })

  it('reports failed coverage once the restart budget is spent', async () => {
    const real = killable(realBackend())
    const rig = await makeRig({ backend: real, config: { maxRestarts: 2, restartDelayMs: 10 } })
    real.failNext(10)
    await real.kill('first death')
    await rig.until(list => list.some(record => record.gap === 'watcher-failed'), 15_000)
    expect(rig.tracker.coverage()).toBe('failed')
    expect(real.starts).toBe(3)
    expect(rig.warnings.filter(message => message.includes('could not restart')).length).toBe(2)
    // A failed tracker still answers a flush and a stop.
    expect((await rig.tracker.flush()).coverage).toBe('failed')
  })

  it('treats a watcher that stops answering a flush as lost and restarts it', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, config: { flushTimeoutMs: 100, restartDelayMs: 10 } })
    script.current().handle.answers = false
    const flushed = await rig.tracker.flush()
    expect(flushed.drained).toBe(false)
    await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true))
    expect(script.starts).toBe(2)
    expect(rig.tracker.coverage()).toBe('complete')
  })

  it('restarts after a watcher error that leaves the thread running', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, config: { restartDelayMs: 10 } })
    const first = script.current()
    first.handlers.onError('ENOSPC: system limit for watchers')
    await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true))
    expect(first.handle.alive).toBe(false)
    expect(script.starts).toBe(2)
    // The error of a replaced watcher is ignored.
    first.handlers.onError('late error from the old watcher')
    first.handlers.onExit('late exit from the old watcher')
    await sleep(80)
    expect(script.starts).toBe(2)
  })

  it('keeps one gap open across several failed restarts and closes it once', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, config: { restartDelayMs: 10, maxRestarts: 5 } })
    script.failures.count = 2
    script.current().handlers.onExit('gone')
    script.current().handlers.onExit('gone again, ignored while a restart is pending')
    const records = await rig.until(list => list.some(record => record.gap === 'watcher-died' && record.reconciled === true))
    expect(records.filter(record => record.gap === 'watcher-died' && record.reconciled === undefined).length).toBe(1)
    expect(records.filter(record => record.gap === 'watcher-died' && record.reconciled === true).length).toBe(1)
    expect(script.starts).toBe(4)
  })
})

describe('overflow and root events from the watcher', () => {
  it('turns an overflow batch into a gap and a verification that finds the missing file', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend })
    await writeFile(join(rig.root, 'missed.txt'), 'the event never arrived')
    script.current().handlers.onBatch(batch({ overflow: true }))
    const records = await rig.until(list => list.some(record => record.gap === 'watcher-overflow' && record.reconciled === true))
    expect(last(records, 'missed.txt')).toMatchObject({ source: 'reconcile', kind: 'created' })
  })

  it('ignores a root event while the root is intact', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend })
    script.current().handlers.onBatch(batch({ rootEvent: true }))
    await rig.tracker.flush()
    expect(rig.tracker.coverage()).toBe('complete')
    expect((await rig.records()).length).toBe(0)
  })

  it('reports an unreachable root once, restarts when it returns, and verifies the replacement', async () => {
    const home = await makeHome()
    await writeFile(join(home.root, 'old.txt'), 'old')
    const script = scripted()
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { restartDelayMs: 20 } })
    await rm(home.root, { recursive: true })
    script.current().handlers.onBatch(batch({ rootEvent: true }))
    await rig.until(list => list.some(record => record.gap === 'root-unavailable'))
    // More events from the stale watcher do not repeat the gap.
    script.current().handlers.onBatch(batch({ rootEvent: true }))
    script.current().handlers.onBatch(batch({ paths: ['stale.txt'] }))
    await rig.tracker.flush()
    expect(rig.tracker.coverage()).toBe('degraded')
    await mkdir(home.root)
    await writeFile(join(home.root, 'replacement.txt'), 'new root')
    const records = await rig.until(list => list.some(record => record.gap === 'root-unavailable' && record.reconciled === true), 15_000)
    expect(records.filter(record => record.gap === 'root-unavailable' && record.reconciled === undefined).length).toBe(1)
    expect(last(records, 'old.txt', 'deleted')).toMatchObject({ source: 'reconcile', kind: 'deleted' })
    expect(last(records, 'replacement.txt')).toMatchObject({ afterHash: sha('new root') })
    expect(rig.tracker.coverage()).toBe('complete')
    expect(records.some(record => record.path === 'stale.txt')).toBe(false)
  })

  it('reports a workspace moved away and moved back as unreachable, then recovered', async () => {
    const home = await makeHome()
    const script = scripted()
    const rig = await makeRig({ workspace: home, backend: script.backend, config: { restartDelayMs: 20 } })
    const away = `${home.root}-away`
    await rename(home.root, away)
    script.current().handlers.onBatch(batch({ rootEvent: true }))
    await rig.until(list => list.some(record => record.gap === 'root-unavailable'))
    await rename(away, home.root)
    await rig.until(list => list.some(record => record.gap === 'root-unavailable' && record.reconciled === true), 15_000)
    expect(rig.tracker.coverage()).toBe('complete')
  })

  it.runIf(process.platform === 'win32')('notices that the watched root was deleted when the real watcher reports it (Windows)', async () => {
    const home = await makeHome()
    const rig = await makeRig({ workspace: home, config: { restartDelayMs: 20 } })
    await rm(home.root, { recursive: true })
    await rig.until(list => list.some(record => record.gap === 'root-unavailable' || record.gap === 'watcher-died'), 15_000)
    expect(rig.tracker.coverage()).not.toBe('complete')
    await mkdir(home.root)
    await writeFile(join(home.root, 'fresh.txt'), 'fresh')
    await rig.until(list => list.some(record => record.path === 'fresh.txt') && rig.tracker.coverage() === 'complete', 20_000)
  })
})

describe('a timeline that cannot be written', () => {
  it('reports degraded coverage instead of dropping records silently', async () => {
    const home = await makeHome()
    const failing: ExternalTimeline = {
      root: home.journalRoot,
      async append() {
        throw new Error('disk full')
      },
      async read() {
        return { records: [], malformed: 0 }
      },
    }
    const seen: ExternalChangeRecord[] = []
    const warnings: string[] = []
    const tracker = createExternalWatchTracker({
      sessionId: SESSION,
      root: home.root,
      timeline: failing,
      backend: realBackend(),
      config: resolveExternalWatchConfig({ enabled: true, batchMs: 20 }, 'test', 1024 * 1024),
      exclusions,
      onRecord: (record) => { seen.push(record) },
      warn: (message) => { warnings.push(message) },
    })
    await tracker.start()
    try {
      await writeFile(join(home.root, 'lost.txt'), 'x')
      const deadline = Date.now() + 10_000
      while (tracker.coverage() === 'complete' && Date.now() < deadline) {
        await tracker.flush()
        await sleep(30)
      }
      expect(tracker.coverage()).toBe('degraded')
      expect(warnings.some(message => message.includes('disk full'))).toBe(true)
      expect(seen).toEqual([])
    } finally {
      await tracker.stop()
    }
  })

  it('keeps the record stream alive when a record listener throws', async () => {
    const home = await makeHome()
    const timeline = createExternalTimeline({ root: home.journalRoot })
    const warnings: string[] = []
    const tracker = createExternalWatchTracker({
      sessionId: SESSION,
      root: home.root,
      timeline,
      backend: realBackend(),
      config: resolveExternalWatchConfig({ enabled: true, batchMs: 20 }, 'test', 1024 * 1024),
      exclusions,
      onRecord: () => { throw new Error('listener bug') },
      warn: (message) => { warnings.push(message) },
    })
    await tracker.start()
    try {
      await writeFile(join(home.root, 'still-recorded.txt'), 'x')
      const deadline = Date.now() + 10_000
      while (!(await timeline.read(SESSION)).records.some(record => record.path === 'still-recorded.txt') && Date.now() < deadline) {
        await tracker.flush()
        await sleep(30)
      }
      expect((await timeline.read(SESSION)).records.some(record => record.path === 'still-recorded.txt')).toBe(true)
      expect(warnings.some(message => message.includes('listener bug'))).toBe(true)
    } finally {
      await tracker.stop()
    }
  })
})

describe('a session reopened after a restart', () => {
  it('keeps the earlier records, states the unwatched interval, and rebuilds the index', async () => {
    const home = await makeHome()
    const first = await makeRig({ workspace: home })
    await writeFile(join(home.root, 'kept.txt'), 'kept')
    await first.until(list => list.some(record => record.path === 'kept.txt'))
    await first.tracker.stop()
    // Written while no watcher runs: undetectable, but the next start says the interval was unwatched.
    await writeFile(join(home.root, 'unseen.txt'), 'nobody watched')

    const second = await makeRig({ workspace: home, announceStart: true })
    const records = await second.records()
    expect(records.some(record => record.path === 'kept.txt')).toBe(true)
    expect(records.filter(record => record.gap === 'watch-started').length).toBe(1)
    expect(records.some(record => record.path === 'unseen.txt')).toBe(false)
    expect(second.tracker.indexedFiles).toBe(2)
    // A change after the reopening is attributed with the earlier hash the new index read.
    await writeFile(join(home.root, 'kept.txt'), 'kept, changed')
    const later = await second.until(list => list.some(record => record.kind === 'modified' && record.path === 'kept.txt'))
    expect(last(later, 'kept.txt', 'modified')).toMatchObject({ afterHash: sha('kept, changed') })
  })

  it('writes no start marker for a session that never ran before', async () => {
    const rig = await makeRig({ announceStart: false })
    expect((await rig.records()).some(record => record.gap === 'watch-started')).toBe(false)
  })
})

describe('disposal', () => {
  it('ends the watcher thread, ignores later changes, and tolerates repeated stops', async () => {
    const real = killable(realBackend())
    const rig = await makeRig({ backend: real })
    expect(real.handle?.alive).toBe(true)
    await rig.tracker.stop()
    expect(real.handle?.alive).toBe(false)
    await rig.tracker.stop()
    await writeFile(join(rig.root, 'after-stop.txt'), 'x')
    await sleep(150)
    expect((await rig.records()).some(record => record.path === 'after-stop.txt')).toBe(false)
    expect((await rig.tracker.flush()).drained).toBe(true)
    expect(await readFile(join(rig.root, 'after-stop.txt'), 'utf8')).toBe('x')
  })

  it('does not restart a watcher that is being stopped', async () => {
    const script = scripted()
    const rig = await makeRig({ backend: script.backend, config: { restartDelayMs: 50 } })
    script.current().handlers.onExit('dying')
    await rig.tracker.stop()
    await sleep(200)
    expect(script.starts).toBe(1)
  })

  it('reports failed coverage, and rejects, when the workspace root does not exist', async () => {
    const home = await makeHome()
    const rig = await makeRig({ workspace: home, start: false })
    await rm(home.root, { recursive: true })
    await expect(rig.tracker.start()).rejects.toThrow()
    expect(rig.tracker.coverage()).toBe('failed')
    await rig.tracker.start()
  })

  it('tolerates stopping a tracker that never started', async () => {
    const rig = await makeRig({ start: false })
    await rig.tracker.stop()
    expect(rig.tracker.coverage()).toBe('complete')
  })

  it('leaves no worker thread behind after many start and stop cycles', async () => {
    const real = killable(realBackend())
    const home = await makeHome()
    const handles: Array<WatchHandle | undefined> = []
    for (let cycle = 0; cycle < 12; cycle += 1) {
      const rig = await makeRig({ workspace: home, backend: real })
      handles.push(real.handle)
      await rig.tracker.stop()
    }
    expect(handles.every(handle => handle?.alive === false)).toBe(true)
  })
})

describe('a torn timeline after a crash', () => {
  it('skips the torn line a killed process left and appends on a fresh line', async () => {
    const rig = await makeRig()
    await writeFile(join(rig.root, 'one.txt'), '1')
    await rig.until(list => list.some(record => record.path === 'one.txt'))
    // A process killed in the middle of an append leaves a prefix of a record and no newline.
    const file = join(rig.journalRoot, SESSION, 'external', 'changes-v1.jsonl')
    await appendFile(file, '{"v":1,"at":1,"kind":"modi')
    await writeFile(join(rig.root, 'two.txt'), '2')
    await rig.until(list => list.some(record => record.path === 'two.txt'))
    const read = await rig.timeline.read(SESSION)
    expect(read.malformed).toBe(1)
    expect(read.records.some(record => record.path === 'one.txt')).toBe(true)
    expect(read.records.some(record => record.path === 'two.txt')).toBe(true)
  })
})
