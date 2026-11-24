/**
 * Per-session ownership of external change trackers and of the activity
 * windows that attribute a change to what the agent was doing. One tracker
 * watches one session's workspace; the registry bounds how many run at once.
 * @module @eddym06/traceagent-session-checkpoint-policy/external-watch-registry
 */

import type { ExternalChangeRecord, ExternalTimeline } from '@eddym06/traceagent-workspace-change-journal'
import type { JournalExclusions } from './change-journal.ts'
import type { WatchBackend } from './external-watch-backend.ts'
import { createExternalWatchTracker } from './external-watch.ts'
import type { ExternalWatchTracker, ResolvedExternalWatchConfig, WatchContext } from './external-watch.ts'

/** How long a finished tool run keeps counting toward attribution, in milliseconds. */
const RUN_RETENTION_MS = 30_000

interface Run {
  readonly name: string
  readonly shell: boolean
  readonly untracked: boolean
  readonly startedAt: number
  endedAt: number | undefined
}

/** Tool runs of one session, used to say what the agent was doing when a change was seen. */
export interface ActivityTracker {
  /**
   * Record that a tool started.
   * @param name - model-facing tool name.
   * @param shell - whether the tool is a command interpreter.
   * @param untracked - whether the tool may write outside the filesystem seam.
   * @returns the function that records its end; calling it twice is harmless.
   */
  begin(name: string, shell: boolean, untracked: boolean): () => void
  /**
   * Describe the agent's activity from `sinceMs` until now.
   * @param sinceMs - earliest instant that counts.
   * @param turn - the open in-place turn, when one is open.
   * @returns `shell` when a command ran in the window, `tool` when another tool did, else `idle`.
   */
  snapshot(sinceMs: number, turn: number | undefined): WatchContext
}

/**
 * Create an activity tracker.
 * @param now - wall clock.
 * @returns the tracker.
 */
export function createActivityTracker(now: () => number = Date.now): ActivityTracker {
  let runs: Run[] = []
  return {
    begin(name, shell, untracked) {
      const run: Run = { name, shell, untracked, startedAt: now(), endedAt: undefined }
      const cutoff = run.startedAt - RUN_RETENTION_MS
      runs = runs.filter(existing => existing.endedAt === undefined || existing.endedAt >= cutoff)
      runs.push(run)
      return () => { run.endedAt ??= now() }
    },
    snapshot(sinceMs, turn) {
      const overlapping = runs.filter(run => run.endedAt === undefined || run.endedAt >= sinceMs)
      const tools = [...new Set(overlapping.filter(run => run.shell || run.untracked).map(run => run.name))]
      const phase = overlapping.some(run => run.shell) ? 'shell' : overlapping.length > 0 ? 'tool' : 'idle'
      return { phase, ...turn === undefined ? {} : { turn }, ...tools.length === 0 ? {} : { tools } }
    },
  }
}

/** Inputs for {@link createExternalWatchRegistry}. */
export interface ExternalWatchRegistryOptions {
  /** Durable timeline every tracker appends to. */
  readonly timeline: ExternalTimeline
  /** Resolved settings. */
  readonly config: ResolvedExternalWatchConfig
  /** Journal exclusions. */
  readonly exclusions: Required<JournalExclusions>
  /** Watcher source; defaults are supplied by the caller. */
  readonly backend: WatchBackend
  /** Called for each record any tracker appends. */
  readonly onRecord?: (sessionId: string, record: ExternalChangeRecord) => void
  /** Diagnostic sink. */
  readonly warn?: (message: string) => void
  /** Wall clock; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Trackers and activity windows for every in-place session. */
export interface ExternalWatchRegistry {
  /**
   * Start, or reuse, the tracker for a session. Waits for the watcher to
   * establish for at most `startTimeoutMs`, never for the baseline index.
   * @param sessionId - session whose workspace to watch.
   * @param root - absolute logical workspace root.
   * @param hadEarlierActivity - whether the session already ran turns, so an unwatched interval may precede this start.
   * @returns the tracker, or `undefined` when no watcher could be established.
   */
  ensure(sessionId: string, root: string, hadEarlierActivity: boolean): Promise<ExternalWatchTracker | undefined>
  /**
   * The running tracker of a session.
   * @param sessionId - session identity.
   * @returns the tracker, or `undefined` when none runs.
   */
  get(sessionId: string): ExternalWatchTracker | undefined
  /**
   * The activity windows of a session.
   * @param sessionId - session identity.
   * @returns the session's tracker of tool runs.
   */
  activity(sessionId: string): ActivityTracker
  /**
   * Record which in-place turn is open, or that none is.
   * @param sessionId - session identity.
   * @param turn - the open turn, or `undefined` after it sealed.
   */
  setTurn(sessionId: string, turn: number | undefined): void
  /**
   * Tell every tracker whose workspace contains `hostPath` that a tool is about to mutate it.
   * @param hostPath - absolute path.
   */
  mutating(hostPath: string): void
  /**
   * Tell every tracker whose workspace contains `hostPath` that the agent's own write finished.
   * @param hostPath - absolute path.
   */
  absorb(hostPath: string): void
  /**
   * Stop one session's tracker and drop its activity windows.
   * @param sessionId - session identity.
   * @returns once the watcher thread exited.
   */
  stop(sessionId: string): Promise<void>
  /** Stop every tracker and wait for every watcher thread to exit. */
  stopAll(): Promise<void>
}

/**
 * Create the registry.
 * @param options - timeline, settings, exclusions, and backend.
 * @returns the registry.
 */
export function createExternalWatchRegistry(options: ExternalWatchRegistryOptions): ExternalWatchRegistry {
  const now = options.now ?? Date.now
  const warn = options.warn ?? (() => {})
  const trackers = new Map<string, { tracker: ExternalWatchTracker; root: string; used: number }>()
  const starting = new Map<string, Promise<ExternalWatchTracker | undefined>>()
  const activities = new Map<string, ActivityTracker>()
  const turns = new Map<string, number>()
  let closed = false

  const activity = (sessionId: string): ActivityTracker => {
    let tracker = activities.get(sessionId)
    if (tracker === undefined) {
      tracker = createActivityTracker(now)
      activities.set(sessionId, tracker)
    }
    return tracker
  }

  async function evictIdle(): Promise<boolean> {
    const idle = [...trackers].filter(([sessionId]) => !turns.has(sessionId)).sort((a, b) => a[1].used - b[1].used)[0]
    if (idle === undefined) return false
    await stopSession(idle[0])
    return true
  }

  async function stopSession(sessionId: string): Promise<void> {
    const entry = trackers.get(sessionId)
    trackers.delete(sessionId)
    activities.delete(sessionId)
    turns.delete(sessionId)
    await entry?.tracker.stop()
  }

  async function create(sessionId: string, root: string, hadEarlierActivity: boolean): Promise<ExternalWatchTracker | undefined> {
    const existing = trackers.get(sessionId)
    if (existing?.root === root) {
      existing.used = now()
      return existing.tracker
    }
    if (existing !== undefined) await stopSession(sessionId)
    while (trackers.size >= options.config.maxWatchers) {
      if (!await evictIdle()) {
        warn(`external change watcher limit (${options.config.maxWatchers}) reached; session ${sessionId} runs without one`)
        return undefined
      }
    }
    const tracker = createExternalWatchTracker({
      sessionId,
      root,
      timeline: options.timeline,
      backend: options.backend,
      config: options.config,
      exclusions: options.exclusions,
      announceStart: hadEarlierActivity,
      context: since => activity(sessionId).snapshot(since, turns.get(sessionId)),
      onRecord: (record) => { options.onRecord?.(sessionId, record) },
      warn,
      now,
    })
    trackers.set(sessionId, { tracker, root, used: now() })
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        tracker.start(),
        new Promise<void>((done) => { timer = setTimeout(done, options.config.startTimeoutMs) }),
      ])
    } catch (error) {
      warn(`external change watcher could not start for session ${sessionId}: ${String(error)}`)
      trackers.delete(sessionId)
      await tracker.stop()
      return undefined
    } finally {
      clearTimeout(timer)
    }
    return tracker
  }

  return {
    ensure(sessionId, root, hadEarlierActivity) {
      if (closed) return Promise.resolve(undefined)
      const pending = starting.get(sessionId)
      if (pending !== undefined) return pending
      const started = create(sessionId, root, hadEarlierActivity)
      starting.set(sessionId, started)
      const clear = (): void => { starting.delete(sessionId) }
      started.then(clear, clear)
      return started
    },
    get(sessionId) {
      const entry = trackers.get(sessionId)
      if (entry !== undefined) entry.used = now()
      return entry?.tracker
    },
    activity,
    setTurn(sessionId, turn) {
      if (turn === undefined) turns.delete(sessionId)
      else turns.set(sessionId, turn)
    },
    mutating(hostPath) {
      for (const { tracker } of trackers.values()) tracker.mutating(hostPath)
    },
    absorb(hostPath) {
      for (const { tracker } of trackers.values()) tracker.absorb(hostPath)
    },
    stop: stopSession,
    async stopAll() {
      closed = true
      await Promise.allSettled([...starting.values()])
      await Promise.all([...trackers.keys()].map(stopSession))
    },
  }
}
