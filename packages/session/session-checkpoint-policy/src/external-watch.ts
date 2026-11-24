/**
 * Detection of workspace changes that no TraceAgent file tool made. A watcher
 * reports changed paths; the tracker compares each against an index of the
 * last state it knew (size, mtime, identity, and a hash where one was read),
 * absorbs the agent's own writes into that index so they never count as
 * external, and appends what is left to the session's external timeline. When
 * the watcher may have missed events, the tracker verifies the workspace with a
 * bounded walk and writes a gap record that says whether the walk recovered them.
 * @module @eddym06/traceagent-session-checkpoint-policy/external-watch
 */

import { createHash } from 'node:crypto'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { BigIntStats } from 'node:fs'
import { EXTERNAL_TIMELINE_VERSION } from '@eddym06/traceagent-workspace-change-journal'
import type {
  ExternalChangeKind,
  ExternalChangeRecord,
  ExternalEntryType,
  ExternalGapReason,
  ExternalHashSkip,
  ExternalPhase,
  ExternalTimeline,
} from '@eddym06/traceagent-workspace-change-journal'
import type { JournalExclusions } from './change-journal.ts'
import { isExcludedJournalPath } from './change-journal.ts'
import type { WatchBackend, WatchBatch, WatchHandle } from './external-watch-backend.ts'

/** Settings of the external change watcher; every field is validated at load. */
export interface ExternalWatchConfig {
  /** Whether in-place sessions run the watcher (default false). Requires the change journal. */
  enabled?: boolean
  /** Milliseconds the watcher thread coalesces events before it reports them (default 100). */
  batchMs?: number
  /** Distinct paths one batch may hold before it reports overflow and a verification walk runs (default 5000). */
  maxBatchPaths?: number
  /** Files the in-memory index may hold; a larger workspace is indexed partially (default 100000). */
  maxIndexFiles?: number
  /** Longest a verification or baseline walk may run, in milliseconds (default 60000). */
  maxWalkMs?: number
  /** Largest file the tracker hashes; defaults to the change journal's `maxFileBytes`. */
  maxHashBytes?: number
  /** Records one session's timeline keeps (default 5000). */
  maxRecordsPerSession?: number
  /** Watchers that may run at once; the least recently used idle one stops first (default 4). */
  maxWatchers?: number
  /** Restarts after a watcher failure before the session reports failed coverage (default 5). */
  maxRestarts?: number
  /** Milliseconds before a restart attempt (default 1000). */
  restartDelayMs?: number
  /** Longest wait for the watcher thread and the processing queue at a turn boundary, in milliseconds (default 2000). */
  flushTimeoutMs?: number
  /** Longest wait for the first watcher to establish when a session starts, in milliseconds (default 1000). */
  startTimeoutMs?: number
  /** Filesystem calls allowed at once while walking and hashing (default 8). */
  ioConcurrency?: number
  /** Milliseconds a tool mutation may stay unfinished before its path is checked again (default 5000). */
  ownWriteSettleMs?: number
}

/** {@link ExternalWatchConfig} with every field resolved. */
export type ResolvedExternalWatchConfig = Readonly<Required<ExternalWatchConfig>>

const POSITIVE_INTEGERS = [
  'batchMs', 'maxBatchPaths', 'maxIndexFiles', 'maxWalkMs', 'maxHashBytes', 'maxRecordsPerSession',
  'maxWatchers', 'flushTimeoutMs', 'startTimeoutMs', 'ioConcurrency', 'ownWriteSettleMs', 'restartDelayMs',
] as const

/**
 * Judge the watcher settings once, at load.
 * @param config - raw `changeJournal.externalWatch` value; omission disables the watcher.
 * @param path - prefix naming the configuration location in thrown messages.
 * @param journalMaxFileBytes - the change journal's `maxFileBytes`, the default hash cap.
 * @returns the frozen, fully resolved settings.
 * @throws when `enabled` is not a boolean or a numeric field is not a positive integer.
 */
export function resolveExternalWatchConfig(
  config: ExternalWatchConfig | undefined,
  path: string,
  journalMaxFileBytes: number,
): ResolvedExternalWatchConfig {
  const resolved = {
    enabled: config?.enabled ?? false,
    batchMs: config?.batchMs ?? 100,
    maxBatchPaths: config?.maxBatchPaths ?? 5000,
    maxIndexFiles: config?.maxIndexFiles ?? 100_000,
    maxWalkMs: config?.maxWalkMs ?? 60_000,
    maxHashBytes: config?.maxHashBytes ?? Math.floor(journalMaxFileBytes),
    maxRecordsPerSession: config?.maxRecordsPerSession ?? 5000,
    maxWatchers: config?.maxWatchers ?? 4,
    maxRestarts: config?.maxRestarts ?? 5,
    restartDelayMs: config?.restartDelayMs ?? 1000,
    flushTimeoutMs: config?.flushTimeoutMs ?? 2000,
    startTimeoutMs: config?.startTimeoutMs ?? 1000,
    ioConcurrency: config?.ioConcurrency ?? 8,
    ownWriteSettleMs: config?.ownWriteSettleMs ?? 5000,
  }
  if (typeof resolved.enabled !== 'boolean') throw new Error(`${path}.enabled must be a boolean`)
  for (const field of POSITIVE_INTEGERS) {
    if (!Number.isSafeInteger(resolved[field]) || resolved[field] < 1) throw new Error(`${path}.${field} must be a positive integer`)
  }
  if (!Number.isSafeInteger(resolved.maxRestarts) || resolved.maxRestarts < 0) throw new Error(`${path}.maxRestarts must be zero or a positive integer`)
  if (resolved.maxRecordsPerSession < 2) throw new Error(`${path}.maxRecordsPerSession must be at least 2`)
  return Object.freeze(resolved)
}

/** What the agent was doing; supplied by the policy for each batch. */
export interface WatchContext {
  /** Shell, other tool, or nothing running. */
  readonly phase: ExternalPhase
  /** Open in-place turn, when one is open. */
  readonly turn?: number
  /** Shell or untracked tools running. */
  readonly tools?: readonly string[]
}

/** Whether the timeline can promise it listed every change. */
export type ExternalCoverage = 'complete' | 'degraded' | 'failed'

/** Result of {@link ExternalWatchTracker.flush}. */
export interface ExternalFlushResult {
  /** Whether the watcher thread and the processing queue drained within the timeout. */
  readonly drained: boolean
  /** Coverage after draining. */
  readonly coverage: ExternalCoverage
}

/** Inputs for {@link createExternalWatchTracker}. */
export interface ExternalWatchTrackerOptions {
  /** Session whose timeline receives the records. */
  readonly sessionId: string
  /** Absolute logical workspace root. */
  readonly root: string
  /** Durable timeline. */
  readonly timeline: ExternalTimeline
  /** Watcher source. */
  readonly backend: WatchBackend
  /** Resolved settings. */
  readonly config: ResolvedExternalWatchConfig
  /** Directories and extensions the journal excludes; excluded directories are neither watched nor indexed. */
  readonly exclusions: Required<JournalExclusions>
  /** Fold path case when keying the index (default: true on Windows and macOS). */
  readonly caseInsensitive?: boolean
  /** Append a `watch-started` gap, because earlier activity may have gone unwatched. */
  readonly announceStart?: boolean
  /**
   * What the agent was doing at or after `sinceMs`. A command that ended after
   * that instant still counts, because the watcher reports a write after a delay.
   */
  readonly context?: (sinceMs: number) => WatchContext
  /** Called for each record appended to the timeline. */
  readonly onRecord?: (record: ExternalChangeRecord) => void
  /** Diagnostic sink. */
  readonly warn?: (message: string) => void
  /** Wall clock; defaults to `Date.now`. */
  readonly now?: () => number
}

/** One running watcher and its index for one session. */
export interface ExternalWatchTracker {
  /**
   * Establish the watcher and begin indexing in the background.
   * @returns once the watcher is established; the baseline index completes later.
   */
  start(): Promise<void>
  /**
   * Record that a tool is about to mutate `hostPath`, so events for it wait for {@link absorb}.
   * @param hostPath - absolute path of the mutation target.
   */
  mutating(hostPath: string): void
  /**
   * Record that the agent's own write to `hostPath` finished: the path's current
   * state becomes the baseline and raises no external change.
   * @param hostPath - absolute path (a restore or tool write).
   */
  absorb(hostPath: string): void
  /**
   * Tell the tracker the content hash the agent's own write left at `path`, so a later
   * external overwrite reports it as `beforeHash`. Ignored when the path is not indexed.
   * @param path - root-relative path with `/` separators.
   * @param hash - SHA-256 of the file the journal read when the turn sealed.
   */
  noteHash(path: string, hash: string): void
  /**
   * Deliver and process every event the watcher has coalesced so far.
   * @returns whether it drained in time and the resulting coverage.
   */
  flush(): Promise<ExternalFlushResult>
  /** Whether the timeline can promise it listed every change. */
  coverage(): ExternalCoverage
  /** Gap records appended so far; callers compare two readings to detect a gap inside a window. */
  readonly gapCount: number
  /** Change records appended so far. */
  readonly changeCount: number
  /** Indexed files, for diagnostics and tests. */
  readonly indexedFiles: number
  /** Whether the baseline walk finished and covered the whole workspace. */
  readonly indexComplete: boolean
  /** Stop the watcher, wait for its thread and the processing queue, and release timers. */
  stop(): Promise<void>
}

interface IndexEntry {
  readonly path: string
  readonly type: ExternalEntryType
  readonly size: number
  readonly sig: string
  readonly hash?: string
}

interface WalkResult {
  readonly entries: Map<string, IndexEntry>
  readonly complete: boolean
}

const READ_CHUNK = 64 * 1024

/** Outcome of reading a file for its hash. */
interface HashResult {
  readonly hash?: string
  readonly skipped?: ExternalHashSkip
  /** State observed under the read, which supersedes an earlier `lstat`. */
  readonly state?: ReturnType<typeof stateOf>
}

/** Run `task` over `items` with at most `limit` in flight. */
async function mapLimit<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      await task(items[index] as T)
    }
  })
  await Promise.all(lanes)
}

/** Identity of a path entry that changes when its content, size, or identity changes. */
function stateOf(stats: BigIntStats): { type: ExternalEntryType; size: number; sig: string } {
  const type: ExternalEntryType = stats.isFile() ? 'file' : stats.isDirectory() ? 'directory' : stats.isSymbolicLink() ? 'symlink' : 'other'
  // Directory mtime moves whenever a child does, so a directory's identity ignores it.
  const sig = type === 'directory' ? `d:${stats.ino}` : `${stats.mtimeNs}:${stats.size}:${stats.ino}`
  return { type, size: Number(stats.size), sig }
}

const MISSING_CODES = new Set(['ENOENT', 'ENOTDIR'])

/**
 * Create the tracker for one session's workspace.
 * @param options - session, root, timeline, backend, and settings.
 * @returns the tracker; call `start()` before use and `stop()` to release it.
 */
export function createExternalWatchTracker(options: ExternalWatchTrackerOptions): ExternalWatchTracker {
  const config = options.config
  const now = options.now ?? Date.now
  const warn = options.warn ?? (() => {})
  const caseInsensitive = options.caseInsensitive ?? (process.platform === 'win32' || process.platform === 'darwin')
  const logicalRoot = resolve(options.root)
  let root = logicalRoot
  let rootIdentity: string | undefined
  const index = new Map<string, IndexEntry>()
  const inflight = new Map<string, { path: string; since: number }>()
  let queue: Promise<unknown> = Promise.resolve()
  let handle: WatchHandle | undefined
  let generation = 0
  let stopping = false
  let started = false
  let baselineDone = false
  let indexIsComplete = true
  let failed = false
  let lost = false
  let rootLost = false
  let restarts = 0
  let openGaps = 0
  let timelineFailed = false
  let gaps = 0
  let changes = 0
  let restartTimer: NodeJS.Timeout | undefined
  let settleTimer: NodeJS.Timeout | undefined

  const keyOf = (path: string): string => {
    const normalized = path.normalize('NFC')
    return caseInsensitive ? normalized.toLowerCase() : normalized
  }
  const absolute = (path: string): string => join(root, ...path.split('/'))
  const excludedExtension = (path: string): boolean => {
    const name = path.toLowerCase()
    return options.exclusions.extensions.some(extension => name.endsWith(extension.toLowerCase()))
  }
  const excludedDirectory = (path: string, isDirectory: boolean): boolean =>
    isExcludedJournalPath(isDirectory ? `${path}/placeholder` : path, { directories: options.exclusions.directories, extensions: [] })

  function enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    const run = queue.then(task)
    queue = run.catch(() => undefined)
    return run
  }

  const contextAt = (since: number): WatchContext => options.context?.(since) ?? { phase: 'idle' }

  /** Append records, never throwing: a failed append is reported through coverage. */
  async function append(records: readonly ExternalChangeRecord[]): Promise<void> {
    if (records.length === 0) return
    try {
      await options.timeline.append(options.sessionId, records)
    } catch (error) {
      timelineFailed = true
      warn(`external change timeline append failed: ${String(error)}`)
      return
    }
    for (const record of records) {
      try {
        options.onRecord?.(record)
      } catch (error) {
        warn(`external change record listener failed: ${String(error)}`)
      }
    }
  }

  function baseRecord(source: 'watch' | 'reconcile', context: WatchContext): Pick<ExternalChangeRecord, 'v' | 'at' | 'source' | 'phase' | 'turn' | 'tools'> {
    return {
      v: EXTERNAL_TIMELINE_VERSION,
      at: now(),
      source,
      phase: context.phase,
      ...context.turn === undefined ? {} : { turn: context.turn },
      ...context.tools === undefined || context.tools.length === 0 ? {} : { tools: [...context.tools] },
    }
  }

  function gapRecord(reason: ExternalGapReason, context: WatchContext, reconciled?: boolean): ExternalChangeRecord {
    gaps += 1
    return { ...baseRecord('watch', context), kind: 'gap', gap: reason, ...reconciled === undefined ? {} : { reconciled } }
  }

  /** Read and hash a file while checking that it does not change under the read. */
  async function hashFile(path: string): Promise<HashResult> {
    if (excludedExtension(path)) return { skipped: 'excluded-extension' }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let file
      try {
        file = await open(absolute(path), 'r')
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== undefined && MISSING_CODES.has(code)) return {}
        return { skipped: 'unreadable' }
      }
      try {
        const before = await file.stat({ bigint: true })
        if (!before.isFile()) return {}
        if (before.size > BigInt(config.maxHashBytes)) return { skipped: 'too-large', state: stateOf(before) }
        const digest = createHash('sha256')
        const buffer = Buffer.allocUnsafe(READ_CHUNK)
        let position = 0
        for (;;) {
          const { bytesRead } = await file.read(buffer, 0, READ_CHUNK, position)
          if (bytesRead === 0) break
          digest.update(buffer.subarray(0, bytesRead))
          position += bytesRead
          if (position > config.maxHashBytes) return { skipped: 'too-large', state: stateOf(before) }
        }
        const after = await file.stat({ bigint: true })
        if (stateOf(after).sig === stateOf(before).sig) return { hash: digest.digest('hex'), state: stateOf(after) }
      } catch {
        // The file was locked, removed, or denied between the open and the read; it is reported as unreadable.
        return { skipped: 'unreadable' }
      } finally {
        await file.close().catch(() => undefined)
      }
    }
    return { skipped: 'unstable' }
  }

  async function statPath(path: string): Promise<ReturnType<typeof stateOf> | undefined | 'error'> {
    try {
      return stateOf(await lstat(absolute(path), { bigint: true }))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      return code !== undefined && MISSING_CODES.has(code) ? undefined : 'error'
    }
  }

  /** Walk the workspace below `directory`, never entering links or excluded directories. */
  async function walk(directory: string, deadline: number): Promise<WalkResult> {
    const entries = new Map<string, IndexEntry>()
    // Mutated from the concurrent lanes below, so it lives in an object the compiler cannot narrow.
    const progress = { complete: true, files: 0 }
    let level: string[] = [directory]
    while (level.length > 0 && progress.complete) {
      const next: string[] = []
      await mapLimit(level, config.ioConcurrency, async (dir) => {
        if (!progress.complete) return
        let names
        try {
          names = await readdir(absolute(dir), { withFileTypes: true })
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code === undefined || !MISSING_CODES.has(code)) progress.complete = false
          return
        }
        await mapLimit(names, config.ioConcurrency, async (dirent) => {
          if (!progress.complete) return
          const path = dir === '' ? dirent.name : `${dir}/${dirent.name}`
          const isDirectory = dirent.isDirectory()
          if (excludedDirectory(path, isDirectory)) return
          if (Date.now() > deadline || progress.files >= config.maxIndexFiles) {
            progress.complete = false
            return
          }
          const state = await statPath(path)
          if (state === undefined) return
          if (state === 'error') {
            progress.complete = false
            return
          }
          if (state.type === 'directory') next.push(path)
          else progress.files += 1
          entries.set(keyOf(path), { path, type: state.type, size: state.size, sig: state.sig })
        })
      })
      level = next
    }
    return { entries, complete: progress.complete }
  }

  /** Keys of indexed entries below a directory key. */
  function below(key: string): string[] {
    const prefix = `${key}/`
    return [...index.keys()].filter(candidate => candidate.startsWith(prefix))
  }

  async function checkRoot(): Promise<boolean> {
    let identity: string | undefined
    try {
      const stats = await lstat(logicalRoot, { bigint: true })
      identity = `${stats.dev}:${stats.ino}`
    } catch {
      // A missing or unreadable root is the condition being reported, so the error carries nothing more.
      identity = undefined
    }
    return identity !== undefined && identity === rootIdentity
  }

  /** Classify one path against the index; returns the record it produced, if any. */
  async function classify(path: string, source: 'watch' | 'reconcile', context: WatchContext, unsure: boolean, out: ExternalChangeRecord[]): Promise<void> {
    const key = keyOf(path)
    if (key === '' || excludedDirectory(path, false)) return
    if (inflight.has(key)) return
    const previous = index.get(key)
    const state = await statPath(path)
    if (state === 'error') {
      out.push({ ...baseRecord(source, context), kind: 'changed', path, hashSkipped: 'unreadable' })
      return
    }
    const base = baseRecord(source, context)
    if (state === undefined) {
      if (previous === undefined) return
      index.delete(key)
      if (previous.type === 'directory') {
        const children = below(key)
        let emitted = 0
        for (const childKey of children) {
          const child = index.get(childKey) as IndexEntry
          index.delete(childKey)
          if (child.type === 'directory') continue
          if (emitted >= config.maxBatchPaths) continue
          emitted += 1
          out.push({ ...base, kind: 'deleted', path: child.path, entry: child.type, ...child.hash === undefined ? {} : { beforeHash: child.hash }, size: child.size })
        }
        if (children.length > emitted) out.push(gapRecord('fanout-truncated', context))
      }
      out.push({ ...base, kind: 'deleted', path, entry: previous.type, ...previous.hash === undefined ? {} : { beforeHash: previous.hash }, size: previous.size })
      return
    }
    if (state.type === 'directory') {
      if (previous?.type === 'directory') return
      for (const childKey of previous === undefined ? [] : below(key)) index.delete(childKey)
      index.set(key, { path, type: 'directory', size: 0, sig: state.sig })
      out.push({ ...base, kind: previous === undefined ? (unsure || !indexIsComplete ? 'changed' : 'created') : 'type-changed', path, entry: 'directory' })
      await scanCreated(path, source, context, unsure, out)
      return
    }
    if (previous?.type === 'directory') for (const childKey of below(key)) index.delete(childKey)
    if (state.type !== 'file') {
      if (previous !== undefined && previous.sig === state.sig && previous.type === state.type) return
      index.set(key, { path, type: state.type, size: state.size, sig: state.sig })
      out.push({ ...base, kind: kindFor(previous, state.type, unsure), path, entry: state.type, size: state.size })
      return
    }
    // A regular file.
    if (previous?.type === 'file' && previous.sig === state.sig) {
      // Equal metadata is not proof of equal content: a coarse mtime clock or a restored timestamp
      // hides a same-size rewrite. A file whose hash is known is rehashed to settle it.
      if (previous.hash === undefined && !unsure) return
      const rehash = await hashFile(path)
      if (unsure) {
        // The baseline may already hold the post-change state, so an event seen before it finished is reported as unproven.
        index.set(key, { path, type: 'file', size: state.size, sig: state.sig, ...rehash.hash === undefined ? {} : { hash: rehash.hash } })
        out.push({ ...base, kind: 'changed', path, entry: 'file', ...rehash.hash === undefined ? {} : { afterHash: rehash.hash }, size: state.size, ...rehash.skipped === undefined ? {} : { hashSkipped: rehash.skipped } })
        return
      }
      if (rehash.hash === undefined || rehash.hash === previous.hash) return
      index.set(key, { path, type: 'file', size: state.size, sig: state.sig, hash: rehash.hash })
      out.push({ ...base, kind: 'modified', path, entry: 'file', ...previous.hash === undefined ? {} : { beforeHash: previous.hash }, afterHash: rehash.hash, size: state.size })
      return
    }
    const hashed = await hashFile(path)
    const settled = hashed.state ?? state
    index.set(key, {
      path,
      type: 'file',
      size: settled.size,
      sig: settled.sig,
      ...hashed.hash === undefined ? {} : { hash: hashed.hash },
    })
    // A touch or a rewrite of identical bytes moved the metadata but not the content.
    if (!unsure && hashed.hash !== undefined && previous?.type === 'file' && previous.hash === hashed.hash) return
    out.push({
      ...base,
      kind: kindFor(previous, 'file', unsure),
      path,
      entry: 'file',
      ...previous?.type === 'file' && previous.hash !== undefined ? { beforeHash: previous.hash } : {},
      ...hashed.hash === undefined ? {} : { afterHash: hashed.hash },
      size: settled.size,
      ...hashed.skipped === undefined ? {} : { hashSkipped: hashed.skipped },
    })
  }

  function kindFor(previous: IndexEntry | undefined, type: ExternalEntryType, unsure: boolean): ExternalChangeKind {
    if (previous === undefined) return unsure || !indexIsComplete ? 'changed' : 'created'
    if (previous.type !== type) return 'type-changed'
    return 'modified'
  }

  /** A directory appeared (created, or moved in already populated): index and report its contents. */
  async function scanCreated(directory: string, source: 'watch' | 'reconcile', context: WatchContext, unsure: boolean, out: ExternalChangeRecord[]): Promise<void> {
    const result = await walk(directory, Date.now() + config.maxWalkMs)
    const files = [...result.entries.values()].filter(entry => entry.path !== directory && entry.type !== 'directory')
    for (const entry of result.entries.values()) {
      if (entry.path !== directory && entry.type === 'directory') index.set(keyOf(entry.path), entry)
    }
    let emitted = 0
    await mapLimit(files, config.ioConcurrency, async (entry) => {
      const hashed: HashResult = entry.type === 'file' ? await hashFile(entry.path) : {}
      const settled = hashed.state ?? entry
      index.set(keyOf(entry.path), {
        path: entry.path, type: entry.type, size: settled.size, sig: settled.sig,
        ...hashed.hash === undefined ? {} : { hash: hashed.hash },
      })
      if (emitted >= config.maxBatchPaths) return
      emitted += 1
      out.push({
        ...baseRecord(source, context),
        kind: unsure || !indexIsComplete ? 'changed' : 'created',
        path: entry.path,
        entry: entry.type,
        ...hashed.hash === undefined ? {} : { afterHash: hashed.hash },
        size: settled.size,
        ...hashed.skipped === undefined ? {} : { hashSkipped: hashed.skipped },
      })
    })
    if (files.length > emitted) out.push(gapRecord('fanout-truncated', context))
    if (!result.complete) out.push(gapRecord('reconcile-incomplete', context, false))
  }

  /** Verify the whole workspace against the index. Returns whether the walk covered everything. */
  async function reconcile(context: WatchContext): Promise<boolean> {
    const result = await walk('', Date.now() + config.maxWalkMs)
    const out: ExternalChangeRecord[] = []
    const base = baseRecord('reconcile', context)
    for (const [key, entry] of result.entries) {
      const previous = index.get(key)
      if (entry.type === 'directory') {
        if (previous === undefined) index.set(key, entry)
        continue
      }
      if (previous?.type === entry.type && previous.sig === entry.sig) continue
      const hashed: HashResult = entry.type === 'file' ? await hashFile(entry.path) : {}
      const settled = hashed.state ?? entry
      index.set(key, {
        path: entry.path, type: entry.type, size: settled.size, sig: settled.sig,
        ...hashed.hash === undefined ? {} : { hash: hashed.hash },
      })
      out.push({
        ...base,
        kind: previous === undefined ? (indexIsComplete ? 'created' : 'changed') : previous.type === entry.type ? 'modified' : 'type-changed',
        path: entry.path,
        entry: entry.type,
        ...previous?.hash === undefined ? {} : { beforeHash: previous.hash },
        ...hashed.hash === undefined ? {} : { afterHash: hashed.hash },
        size: settled.size,
        ...hashed.skipped === undefined ? {} : { hashSkipped: hashed.skipped },
      })
    }
    if (result.complete) {
      for (const [key, entry] of [...index]) {
        if (result.entries.has(key)) continue
        index.delete(key)
        if (entry.type === 'directory') continue
        out.push({ ...base, kind: 'deleted', path: entry.path, entry: entry.type, ...entry.hash === undefined ? {} : { beforeHash: entry.hash }, size: entry.size })
      }
    }
    changes += out.length
    await append(out)
    return result.complete
  }

  /** Close a gap: verify, then say whether verification recovered the missing changes. */
  async function closeGap(reason: ExternalGapReason): Promise<void> {
    const context = contextAt(now())
    let complete = false
    try {
      complete = await reconcile(context)
    } catch (error) {
      warn(`external change verification failed: ${String(error)}`)
    }
    openGaps = Math.max(0, openGaps - 1)
    if (complete) {
      await append([gapRecord(reason, context, true)])
    } else {
      // Verification could not cover the workspace, so the interval stays incomplete.
      openGaps += 1
      await append([gapRecord('reconcile-incomplete', context, false)])
    }
  }

  async function processBatch(batch: WatchBatch, receivedAt: number, unsure: boolean): Promise<void> {
    if (stopping) return
    const context = contextAt(receivedAt - config.batchMs - 250)
    if (batch.rootEvent || rootLost) {
      if (!await checkRoot()) {
        if (!rootLost) {
          rootLost = true
          openGaps += 1
          await append([gapRecord('root-unavailable', context)])
          scheduleRestart('root-unavailable')
        }
        return
      }
      if (rootLost) return
    }
    const out: ExternalChangeRecord[] = []
    if (batch.overflow) {
      openGaps += 1
      await append([gapRecord('watcher-overflow', context)])
      await closeGap('watcher-overflow')
    }
    await mapLimit([...new Set(batch.paths)], config.ioConcurrency, async (path) => {
      try {
        await classify(path, 'watch', context, unsure, out)
      } catch (error) {
        warn(`external change classification failed for ${JSON.stringify(path)}: ${String(error)}`)
        out.push({ ...baseRecord('watch', context), kind: 'changed', path, hashSkipped: 'unreadable' })
      }
    })
    changes += out.filter(record => record.kind !== 'gap').length
    await append(out)
  }

  function scheduleRestart(reason: ExternalGapReason): void {
    if (stopping || restartTimer !== undefined || failed) return
    if (restarts >= config.maxRestarts) {
      failed = true
      void append([gapRecord('watcher-failed', contextAt(now()))])
      return
    }
    restarts += 1
    restartTimer = setTimeout(() => {
      restartTimer = undefined
      void enqueue(() => restart(reason)).catch((error: unknown) => { warn(`external watcher restart failed: ${String(error)}`) })
    }, config.restartDelayMs * 2 ** (restarts - 1))
    restartTimer.unref()
  }

  async function restart(reason: ExternalGapReason): Promise<void> {
    if (stopping) return
    const old = handle
    handle = undefined
    generation += 1
    if (old !== undefined) await old.stop().catch(() => undefined)
    let identity: string | undefined
    try {
      const stats = await lstat(logicalRoot, { bigint: true })
      identity = `${stats.dev}:${stats.ino}`
      root = await realpath(logicalRoot)
    } catch {
      // The root is still absent; the next attempt reports the same condition.
      identity = undefined
    }
    if (identity === undefined) {
      scheduleRestart(reason)
      return
    }
    try {
      handle = await options.backend.start(root, handlersFor(generation))
    } catch (error) {
      warn(`external watcher could not restart: ${String(error)}`)
      scheduleRestart(reason)
      return
    }
    rootIdentity = identity
    rootLost = false
    lost = false
    await closeGap(reason)
  }

  function onLoss(reason: string): void {
    if (stopping || lost) return
    lost = true
    warn(`external watcher lost: ${reason}`)
    openGaps += 1
    void enqueue(async () => { await append([gapRecord('watcher-died', contextAt(now()))]) })
    scheduleRestart('watcher-died')
  }

  function handlersFor(owner: number): {
    onBatch(batch: WatchBatch): void
    onError(message: string): void
    onExit(reason: string): void
  } {
    return {
      onBatch: (batch) => {
        if (owner !== generation || stopping) return
        const receivedAt = now()
        const unsure = !baselineDone || !indexIsComplete
        void enqueue(() => processBatch(batch, receivedAt, unsure)).catch((error: unknown) => { warn(`external change batch failed: ${String(error)}`) })
      },
      onError: (message) => { if (owner === generation) onLoss(`watcher error: ${message}`) },
      onExit: (reason) => { if (owner === generation) onLoss(reason) },
    }
  }

  async function buildBaseline(): Promise<void> {
    const result = await walk('', Date.now() + config.maxWalkMs)
    // Entries the watcher already classified while the walk ran keep their newer state.
    for (const [key, entry] of result.entries) if (!index.has(key)) index.set(key, entry)
    indexIsComplete = result.complete
    baselineDone = true
    if (!result.complete) {
      await append([gapRecord('index-incomplete', contextAt(now()), false)])
    }
  }

  function settle(): void {
    const expired = [...inflight].filter(([, entry]) => Date.now() - entry.since >= config.ownWriteSettleMs)
    if (expired.length === 0) return
    for (const [key] of expired) inflight.delete(key)
    const receivedAt = now()
    const batch: WatchBatch = { paths: expired.map(([, entry]) => entry.path), overflow: false, rootEvent: false }
    void enqueue(() => processBatch(batch, receivedAt, false))
      .catch((error: unknown) => { warn(`external change settle failed: ${String(error)}`) })
  }

  /** Root-relative path of a host path, or `undefined` when it lies outside the workspace. */
  function relativeOf(hostPath: string): string | undefined {
    const candidate = resolve(hostPath)
    for (const base of new Set([logicalRoot, root])) {
      const path = relative(base, candidate)
      if (path === '' || path.startsWith('..') || isAbsolute(path)) continue
      return path.split(/[\\/]/).join('/')
    }
    return undefined
  }

  return {
    async start() {
      if (started) return
      started = true
      try {
        const stats = await lstat(logicalRoot, { bigint: true })
        rootIdentity = `${stats.dev}:${stats.ino}`
        root = await realpath(logicalRoot)
        handle = await options.backend.start(root, handlersFor(generation))
      } catch (error) {
        // A tracker that never established its watcher reports failed coverage instead of looking complete.
        failed = true
        throw error
      }
      settleTimer = setInterval(settle, Math.max(250, Math.floor(config.ownWriteSettleMs / 2)))
      settleTimer.unref()
      if (options.announceStart === true) await append([gapRecord('watch-started', contextAt(now()))])
      void enqueue(buildBaseline).catch((error: unknown) => {
        indexIsComplete = false
        baselineDone = true
        warn(`external change baseline failed: ${String(error)}`)
      })
    },
    mutating(hostPath) {
      const path = relativeOf(hostPath)
      if (path === undefined) return
      inflight.set(keyOf(path), { path, since: Date.now() })
    },
    absorb(hostPath) {
      const path = relativeOf(hostPath)
      if (path === undefined) return
      const key = keyOf(path)
      void enqueue(async () => {
        inflight.delete(key)
        const state = await statPath(path)
        if (state === undefined) {
          index.delete(key)
          return
        }
        if (state === 'error') return
        index.set(key, { path, type: state.type, size: state.size, sig: state.sig })
      }).catch((error: unknown) => { warn(`external change absorb failed: ${String(error)}`) })
    },
    noteHash(path, hash) {
      const key = keyOf(path)
      void enqueue(() => {
        const entry = index.get(key)
        // A hash the tracker read itself is newer than the journal's, so it is never replaced.
        if (entry?.type === 'file' && entry.hash === undefined) index.set(key, { ...entry, hash })
      }).catch((error: unknown) => { warn(`external change hash note failed: ${String(error)}`) })
    },
    async flush() {
      let drained = true
      if (handle !== undefined && !failed) {
        const answered = await handle.flush(config.flushTimeoutMs)
        if (!answered) {
          drained = false
          onLoss('the watcher did not answer a flush')
        }
      }
      let timer: NodeJS.Timeout | undefined
      const settled = await Promise.race([
        queue.then(() => true),
        new Promise<boolean>((done) => { timer = setTimeout(() => { done(false) }, config.flushTimeoutMs) }),
      ])
      clearTimeout(timer)
      return { drained: drained && settled, coverage: this.coverage() }
    },
    coverage() {
      if (failed) return 'failed'
      return openGaps > 0 || lost || rootLost || timelineFailed ? 'degraded' : 'complete'
    },
    get gapCount() {
      return gaps
    },
    get changeCount() {
      return changes
    },
    get indexedFiles() {
      let files = 0
      for (const entry of index.values()) if (entry.type !== 'directory') files += 1
      return files
    },
    get indexComplete() {
      return baselineDone && indexIsComplete
    },
    async stop() {
      stopping = true
      generation += 1
      if (restartTimer !== undefined) clearTimeout(restartTimer)
      if (settleTimer !== undefined) clearInterval(settleTimer)
      const current = handle
      handle = undefined
      await current?.stop().catch(() => undefined)
      await queue
      inflight.clear()
      index.clear()
    },
  }
}
