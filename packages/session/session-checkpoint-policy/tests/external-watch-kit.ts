/**
 * Shared fixtures for the external change watcher specs: a private temporary
 * workspace per test, a tracker on the real worker-thread watcher, and polling
 * helpers that wait for the timeline instead of sleeping for a fixed time.
 */

import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExternalTimeline } from '@eddym06/traceagent-workspace-change-journal'
import type { ExternalChangeRecord, ExternalTimeline } from '@eddym06/traceagent-workspace-change-journal'
import { createWorkerWatchBackend } from '../src/external-watch-backend.ts'
import type { WatchBackend, WatchHandlers, WatchHandle } from '../src/external-watch-backend.ts'
import { createExternalWatchTracker, resolveExternalWatchConfig } from '../src/external-watch.ts'
import type { ExternalWatchConfig, ExternalWatchTracker, ExternalWatchTrackerOptions } from '../src/external-watch.ts'
import { createActivityTracker } from '../src/external-watch-registry.ts'
import type { ActivityTracker } from '../src/external-watch-registry.ts'
import { DEFAULT_EXCLUDED_DIRECTORIES, DEFAULT_EXCLUDED_EXTENSIONS } from '../src/change-journal.ts'

export const SESSION = 'ses-ext-1'

/** SHA-256 hex of text or bytes. */
export function sha(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

/** Directories a test created; removed by {@link cleanupHomes}. */
const homes: string[] = []
const trackers: ExternalWatchTracker[] = []

/** Remove every temporary directory and stop every tracker a test started. */
export async function cleanupHomes(): Promise<void> {
  await Promise.all(trackers.splice(0).map(async (tracker) => { await tracker.stop() }))
  await Promise.all(homes.splice(0).map(async (home) => {
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }))
}

/** A fresh `home/ws` workspace and `home/journal` journal root, both private to the test. */
export async function makeHome(): Promise<{ home: string; root: string; journalRoot: string }> {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'ta-extw-')))
  homes.push(home)
  const root = join(home, 'ws')
  const journalRoot = join(home, 'journal')
  await mkdir(root, { recursive: true })
  return { home, root, journalRoot }
}

export interface Rig {
  readonly home: string
  readonly root: string
  readonly journalRoot: string
  readonly timeline: ExternalTimeline
  readonly activity: ActivityTracker
  readonly tracker: ExternalWatchTracker
  readonly warnings: string[]
  /** Records appended so far. */
  records(): Promise<readonly ExternalChangeRecord[]>
  /** Flush the tracker until `predicate` holds for the timeline; fails after `timeoutMs`. */
  until(predicate: (records: readonly ExternalChangeRecord[]) => boolean, timeoutMs?: number): Promise<readonly ExternalChangeRecord[]>
  /** Wait for the baseline index to finish. */
  indexed(): Promise<void>
}

export interface RigOptions {
  readonly config?: ExternalWatchConfig
  readonly backend?: WatchBackend
  readonly turn?: number
  readonly announceStart?: boolean
  readonly workspace?: { home: string; root: string; journalRoot: string }
  readonly exclusions?: ExternalWatchTrackerOptions['exclusions']
  readonly start?: boolean
}

/** Build a tracker on the real worker watcher, started and indexed unless `start: false`. */
export async function makeRig(options: RigOptions = {}): Promise<Rig> {
  const workspace = options.workspace ?? await makeHome()
  const config = resolveExternalWatchConfig(
    { enabled: true, batchMs: 20, restartDelayMs: 20, flushTimeoutMs: 3000, ...options.config },
    'test.externalWatch',
    32 * 1024 * 1024,
  )
  const exclusions = options.exclusions ?? { directories: [...DEFAULT_EXCLUDED_DIRECTORIES], extensions: [...DEFAULT_EXCLUDED_EXTENSIONS] }
  const timeline = createExternalTimeline({ root: workspace.journalRoot, maxRecordsPerSession: config.maxRecordsPerSession })
  const activity = createActivityTracker()
  const warnings: string[] = []
  const backend = options.backend ?? createWorkerWatchBackend({
    batchMs: config.batchMs,
    maxBatchPaths: config.maxBatchPaths,
    excludedDirectories: exclusions.directories,
    stopTimeoutMs: 3000,
  })
  const tracker = createExternalWatchTracker({
    sessionId: SESSION,
    root: workspace.root,
    timeline,
    backend,
    config,
    exclusions,
    announceStart: options.announceStart ?? false,
    context: since => activity.snapshot(since, options.turn),
    warn: (message) => { warnings.push(message) },
  })
  trackers.push(tracker)
  const rig: Rig = {
    ...workspace,
    timeline,
    activity,
    tracker,
    warnings,
    async records() {
      return (await timeline.read(SESSION)).records
    },
    async until(predicate, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs
      let last: readonly ExternalChangeRecord[] = []
      while (Date.now() < deadline) {
        await tracker.flush()
        last = await rig.records()
        if (predicate(last)) return last
        await sleep(40)
      }
      throw new Error(`timeline never satisfied the condition; last records: ${JSON.stringify(last.slice(-8))}`)
    },
    async indexed() {
      const deadline = Date.now() + 20_000
      while (!tracker.indexComplete && Date.now() < deadline) await sleep(20)
      if (!tracker.indexComplete) throw new Error('baseline index never completed')
    },
  }
  if (options.start ?? true) {
    await tracker.start()
    await rig.indexed()
  }
  return rig
}

/** Find the newest record for `path`, optionally of one kind. */
export function last(records: readonly ExternalChangeRecord[], path: string, kind?: ExternalChangeRecord['kind']): ExternalChangeRecord | undefined {
  return [...records].reverse().find(record => record.path === path && (kind === undefined || record.kind === kind))
}

/**
 * Prove a path produced no record: write a canary after the action under test and wait
 * for it. Events reach the tracker in order, so every earlier event was processed first.
 */
export async function expectNoRecordFor(rig: Rig, path: string, canary: (name: string) => Promise<void>): Promise<void> {
  const name = `canary-${Math.random().toString(36).slice(2, 8)}.txt`
  await canary(name)
  const records = await rig.until(list => list.some(record => record.path === name))
  const stray = records.filter(record => record.path === path)
  if (stray.length > 0) throw new Error(`unexpected records for ${path}: ${JSON.stringify(stray)}`)
}

/** A backend that wraps another and lets a test kill the running watcher without calling `stop()`. */
export interface KillableBackend extends WatchBackend {
  starts: number
  handlers: WatchHandlers | undefined
  handle: WatchHandle | undefined
  /** Stop the thread, then report an unexpected exit exactly as the worker backend would. */
  kill(reason?: string): Promise<void>
  /** Make the next `count` starts fail. */
  failNext(count: number): void
}

/** Wrap `inner` so a test can kill its watcher or make restarts fail. */
export function killable(inner: WatchBackend): KillableBackend {
  let failures = 0
  const wrapper: KillableBackend = {
    starts: 0,
    handlers: undefined,
    handle: undefined,
    async start(root, handlers) {
      wrapper.starts += 1
      if (failures > 0) {
        failures -= 1
        throw new Error('injected watcher start failure')
      }
      wrapper.handlers = handlers
      wrapper.handle = await inner.start(root, handlers)
      return wrapper.handle
    },
    async kill(reason = 'killed') {
      const handlers = wrapper.handlers
      await wrapper.handle?.stop()
      handlers?.onExit(reason)
    },
    failNext(count) {
      failures = count
    },
  }
  return wrapper
}

/** Run a short Node program as a separate process, which is how another writer touches the workspace. */
export async function runNode(source: string, args: readonly string[] = []): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', source, ...args], { stdio: 'ignore' })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`child exited with code ${String(code)}`))
    })
  })
}
