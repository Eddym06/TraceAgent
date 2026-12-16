/**
 * Semantic durability checkpoints for model requests, top-level tool dispatch,
 * and completed agent steps.
 * @module @eddym06/traceagent-session-checkpoint-policy
 */

import type { Context } from '@eddym06/cordis'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session, SessionId, WorkspaceTurnCheckpoint } from '@eddym06/traceagent-session'
import type { StreamChunk } from '@eddym06/traceagent-llm'
import {
  TOOL_ABORTED_BEFORE_DISPATCH, type PostToolDecision, type ToolExecution, type ToolExecutionResult,
} from '@eddym06/traceagent-tools'
import type { PreStepDecision } from '@eddym06/traceagent-agent'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { runWithFsMutationActor } from '@eddym06/traceagent-fs'
import { createChangeJournal, createExternalTimeline, resolveChangeJournalLimits } from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal, ChangeJournalLimits, ExternalTimeline, UndoConflictExternal } from '@eddym06/traceagent-workspace-change-journal'
import { createBranchViewRegistry, hasExcludedAssets, hasExcludedNodeModules, hasExternalWorkspaceSymlink, measureWorkspace, WorkspaceSymlinkOutsideRootError } from '@eddym06/traceagent-workspace-branch-view'
import type { BranchView, BranchViewRegistry, BranchViewSpareConfig, IoLimiter } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore, CheckpointInstabilityError, LeaseUnsupportedError } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { CheckpointManifest, CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import type {} from '@eddym06/traceagent-session-persistence'
import { createResourceGovernor, resolveResourceConfig } from './resource-governor.ts'
import type { ResourceConfig } from './resource-governor.ts'
import { CHANGE_JOURNAL_DISABLED, CHANGE_JOURNAL_IO, createFileSystemStateReader, createInPlaceChangeJournal, resolveJournalExclusions } from './change-journal.ts'
import type { InPlaceChangeJournal, JournalExclusions } from './change-journal.ts'
import { createWorkspaceUndo, externalKey } from './undo.ts'
import { createWorkerWatchBackend } from './external-watch-backend.ts'
import { createExternalWatchRegistry } from './external-watch-registry.ts'
import type { ExternalWatchRegistry } from './external-watch-registry.ts'
import { resolveExternalWatchConfig } from './external-watch.ts'
import type { ExternalWatchConfig } from './external-watch.ts'
import { resolveToolTracking, SHELL_NOT_TRACKED, untrackedToolReason } from './untracked-tools.ts'
import type { ToolTracking } from './untracked-tools.ts'
import type { WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'
import {
  captureExternalSnapshot, changedFiles, changedFilesNote, externalPathSkipped, type ShellFileChange,
} from './external-snapshot.ts'

export * from './resource-governor.ts'
export * from './change-journal.ts'
export * from './undo.ts'
export * from './untracked-tools.ts'
export * from './path-key.ts'
export * from './external-watch.ts'
export * from './external-watch-backend.ts'
export * from './external-watch-registry.ts'

/** Cordis plugin name used by Loader diagnostics. */
export const name = 'session-checkpoint-policy'

/** Services whose request, tool, session, and persistence boundaries this policy joins. */
export const inject = ['llm', 'sessionPersistence', 'sessions', 'tools']

/** Private storage roots; normal application profiles use the TraceAgent data home. */
export interface Config {
  /** Directory holding checkpoint blobs and manifests; defaults to `checkpoints` under the data home. */
  storePath?: string
  /** Directory holding the per-branch workspace views; defaults to `branch-views` under the data home. */
  viewsRoot?: string
  /**
   * JSONL file that receives checkpoint timing records; defaults to
   * `logs/checkpoint-perf.jsonl` under the data home, or beside a custom store.
   */
  performanceLogPath?: string
  /** Pacing of checkpoint and workspace-copy filesystem work; see {@link ResourceConfig}. */
  resources?: ResourceConfig
  /** Standby workspace copies that let a new session's first turn skip the full workspace copy. */
  spares?: SpareConfig
  /** When a session's workspace is isolated in a copy; see {@link IsolationConfig}. */
  isolation?: IsolationConfig
  /** Prior-state journal for sessions that run in place; see {@link ChangeJournalConfig}. */
  changeJournal?: ChangeJournalConfig
  /** Whether a new session's workspace view is prepared when the session is created, before its first turn (default true). */
  warmNewSessions?: boolean
  /** Wait after startup before standby copies of recently used workspaces are prepared, in milliseconds (default 2000). */
  prewarmDelayMs?: number
}

/**
 * When a session works in an isolated copy of its workspace. Copying and
 * hashing a workspace is paid before the first model request, and its cost
 * grows with the workspace, so a large one runs in place instead: no copy, no
 * checkpoint, and the turn is marked not rewindable.
 */
export interface IsolationConfig {
  /**
   * `auto` isolates workspaces within the limits, `always` isolates every one, and `never` isolates none, so the
   * session works on the real folder (default `never`).
   */
  mode?: 'auto' | 'always' | 'never'
  /** Largest workspace, in file bytes, that `auto` isolates (default 256 MiB). */
  maxBytes?: number
  /** Most files that `auto` isolates (default 20,000). */
  maxFiles?: number
}

/** Why a turn has no isolated workspace. */
export type IsolationSkip = 'workspace-too-large' | 'isolation-disabled'

/**
 * In-place change journal settings. The journal records just the files a turn
 * mutates, so its root may be pruned independently of checkpoint blobs.
 */
export interface ChangeJournalConfig {
  /** Whether in-place turns are journaled (default true); disabling removes undo for this deployment. */
  enabled?: boolean
  /** Directory holding journal turns and blobs; defaults to `change-journal` under the data home. */
  root?: string
  /** Storage caps; defaults are documented by the journal package. */
  limits?: ChangeJournalLimits
  /** Directory names and model extensions excluded from journal content capture. */
  exclusions?: JournalExclusions
  /** Bounds for temporary before/after snapshots around synchronous shell tools. */
  externalSnapshot?: {
    /** Whether synchronous shell tools get a temporary before/after snapshot. */
    enabled?: boolean
    /** Most bytes one snapshot may capture before it stops. */
    maxBytes?: number
    /** Most files one snapshot may capture before it stops. */
    maxFiles?: number
    /** Most snapshots that may be taken at the same time. */
    maxConcurrent?: number
    /** Most changed paths one shell result lists before the rest are only counted. */
    maxListed?: number
    /** Whether the model is told the changed paths at the start of the result. */
    tellModel?: boolean
  }
  /**
   * Watcher for changes the file tools did not make: shell commands, other processes,
   * editors, and the user. Off by default; see {@link ExternalWatchConfig}.
   */
  externalWatch?: ExternalWatchConfig
  /**
   * Tool coverage overrides keyed by model-facing tool name. Shipped defaults
   * classify every tool this repository registers; an unlisted tool counts as
   * `tool-not-tracked`.
   */
  untracked?: Record<string, ToolTracking>
}

/**
 * Whether a checkpoint describes a session that runs in the real workspace.
 * @param checkpoint - checkpoint acquired for the turn.
 * @returns true for the isolation-skip reasons the change journal tracks.
 */
export function isInPlaceCheckpoint(checkpoint: WorkspaceTurnCheckpoint): boolean {
  return !checkpoint.rewindable
    && (checkpoint.nonRewindableReasons ?? []).some(reason =>
      reason === 'workspace-too-large' || reason === 'isolation-disabled')
}

const ISOLATION_DEFAULTS = Object.freeze({ mode: 'never' as const, maxBytes: 256 * 1024 ** 2, maxFiles: 20_000 })

/** Resolved {@link IsolationConfig}. */
export type ResolvedIsolation = Readonly<Required<IsolationConfig>>

/**
 * Judge the isolation settings once, at load.
 *
 * @param config - raw `isolation` configuration; omission uses the defaults.
 * @param path - prefix naming the configuration location in thrown messages.
 * @returns the frozen, fully resolved settings.
 * @throws when `mode` is unknown or a limit is not a positive number.
 */
export function resolveIsolationConfig(config: IsolationConfig | undefined, path: string): ResolvedIsolation {
  const resolved = { ...ISOLATION_DEFAULTS, ...config }
  if (!(['auto', 'always', 'never'] as readonly string[]).includes(resolved.mode)) {
    throw new Error(`${path}.mode must be "auto", "always" or "never"`)
  }
  if (!Number.isFinite(resolved.maxBytes) || resolved.maxBytes <= 0) throw new Error(`${path}.maxBytes must be a positive number`)
  if (!Number.isFinite(resolved.maxFiles) || resolved.maxFiles <= 0) throw new Error(`${path}.maxFiles must be a positive number`)
  return Object.freeze(resolved)
}

/** Standby workspace copy settings. */
export interface SpareConfig {
  /** Keep standby copies of recently used workspaces (default true). */
  enabled?: boolean
  /** Directory holding the copies; defaults to `.spares` under the views directory. */
  root?: string
  /** Most standby copies kept at once (default 2). */
  max?: number
  /** Largest workspace, in bytes, that may be copied into a standby slot (default 2 GiB). */
  maxBytes?: number
}

const SPARE_DEFAULTS = Object.freeze({ enabled: true, max: 2, maxBytes: 2 * 1024 ** 3 })
const DEFAULT_PREWARM_DELAY_MS = 2000

/**
 * Judge the standby copy settings once, at load.
 *
 * @param config - raw `spares` configuration; omission uses the defaults.
 * @param path - prefix naming the configuration location in thrown messages.
 * @returns the view-registry settings, or `undefined` when standby copies are disabled.
 * @throws when `max` is not a positive integer or `maxBytes` is not a positive number.
 */
export function resolveSpareConfig(config: SpareConfig | undefined, path: string): BranchViewSpareConfig | undefined {
  const enabled = config?.enabled ?? SPARE_DEFAULTS.enabled
  const max = config?.max ?? SPARE_DEFAULTS.max
  const maxBytes = config?.maxBytes ?? SPARE_DEFAULTS.maxBytes
  if (!Number.isInteger(max) || max < 1) throw new Error(`${path}.max must be a positive integer`)
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new Error(`${path}.maxBytes must be a positive number`)
  if (!enabled) return undefined
  return { max, maxBytes, ...config?.root === undefined ? {} : { root: config.root } }
}

/** Narrow filesystem seams for deterministic workspace checkpoint policy tests. */
export interface WorkspaceTurnCheckpointOperations {
  hasExcludedNodeModules(root: string): Promise<boolean>
  hasExcludedAssets(root: string): Promise<boolean>
  hasExternalWorkspaceSymlink(root: string): Promise<boolean>
  /** Called once for each view this service creates, so idle work can follow it. */
  viewCreated?(view: BranchView): void
  /** Decides, once per session, whether its workspace is isolated in a copy; without it every workspace is. */
  isolate?(cwd: string): Promise<IsolationSkip | undefined>
}

/**
 * Delay construction of the downstream model stream until the complete logged
 * request prefix is durable. A checkpoint rejection prevents adapter dispatch.
 *
 * @param ctx - plugin context that owns the session store.
 * @param session - live session named by the model request.
 * @param next - downstream `llm/stream` chain.
 * @returns a stream that checkpoints before requesting its first chunk.
 */
function afterCheckpoint(
  ctx: Context,
  session: Session,
  next: () => AsyncIterable<StreamChunk>,
): AsyncIterable<StreamChunk> {
  return (async function* (): AsyncIterable<StreamChunk> {
    await ctx.sessions.flush(session)
    yield* next()
  })()
}

/** Materialize the canonical result for a call cancelled before tool dispatch. */
function abortedBeforeDispatchResult(): ToolExecutionResult {
  return {
    content: [{ type: 'text', text: 'Error: tool call aborted before dispatch' }],
    isError: true,
    error: {
      message: 'tool call aborted before dispatch',
      info: { name: 'AbortError', code: TOOL_ABORTED_BEFORE_DISPATCH },
    },
  }
}

/**
 * Create the per-turn capture coordinator used by the agent lifecycle event.
 * @param store - checkpoint store to read and write.
 * @param workspaceBranchViews - registry of per-session branch workspaces.
 * @param operations - store operations the service calls.
 * @returns the per-turn capture coordinator used by the agent lifecycle event.
 */
export function createWorkspaceTurnCheckpointService(
  store: CheckpointStore,
  workspaceBranchViews: BranchViewRegistry,
  operations: Partial<WorkspaceTurnCheckpointOperations> = {},
): {
  beginTurn(sessionId: SessionId, cwd: string | undefined): Promise<WorkspaceTurnCheckpoint>
  /**
   * Create a session's workspace view ahead of its first turn. The turn shares
   * the work already in flight; a failure here is retried by the turn itself.
   */
  prepare(sessionId: SessionId, cwd: string): Promise<void>
} {
  const previousBySession = new Map<SessionId, CheckpointManifest | null>()
  const containsExcludedNodeModules = operations.hasExcludedNodeModules ?? hasExcludedNodeModules
  const containsExcludedAssets = operations.hasExcludedAssets ?? hasExcludedAssets
  const containsExternalSymlink = operations.hasExternalWorkspaceSymlink ?? hasExternalWorkspaceSymlink
  const creating = new Map<SessionId, Promise<BranchView | { skipped: IsolationSkip }>>()
  const skipped = new Map<SessionId, IsolationSkip>()

  /** One creation per session at a time, whether the prewarm or the turn asks first. */
  function viewFor(sessionId: SessionId, cwd: string): Promise<BranchView | { skipped: IsolationSkip }> {
    let pending = creating.get(sessionId)
    if (pending === undefined) {
      pending = (async () => {
        const existing = await workspaceBranchViews.get(sessionId)
        if (existing !== undefined) return existing
        // A session that ran in place keeps doing so: its decision is not remeasured every turn.
        const before = skipped.get(sessionId)
        const skip = before ?? await operations.isolate?.(cwd)
        if (skip !== undefined) {
          skipped.set(sessionId, skip)
          return { skipped: skip }
        }
        const created = await workspaceBranchViews.create({ branchId: sessionId, sessionId, logicalRoot: cwd })
        try { operations.viewCreated?.(created) } catch { /* idle follow-up work never fails a turn */ }
        return created
      })()
      creating.set(sessionId, pending)
      const clear = (): void => { creating.delete(sessionId) }
      pending.then(clear, clear)
    }
    return pending
  }

  return {
    async prepare(sessionId, cwd) {
      try { await viewFor(sessionId, cwd) } catch { /* the turn creates the view again and reports the failure */ }
    },
    async beginTurn(sessionId, cwd) {
      if (cwd === undefined) {
        return {
          rewindable: false,
          nonRewindableReasons: ['workspace-not-configured'],
          assertHealthy() {},
          async release() {},
        }
      }
      try {
        const view = await viewFor(sessionId, cwd)
        if ('skipped' in view) {
          return {
            rewindable: false,
            nonRewindableReasons: [view.skipped],
            assertHealthy() {},
            async release() {},
          }
        }
        // The view records the canonical root, so a symlinked cwd names the same workspace.
        if (view.logicalRoot !== cwd && view.logicalRoot !== await realpath(cwd).catch(() => cwd)) {
          throw new Error(`workspace branch view does not match session ${sessionId}`)
        }
        if (await containsExcludedNodeModules(view.physicalRoot)) {
          return {
            rewindable: false,
            nonRewindableReasons: ['node-modules-excluded'],
            assertHealthy() {},
            async release() {},
          }
        }
        if (await containsExcludedAssets(view.physicalRoot)) {
          return {
            rewindable: false,
            nonRewindableReasons: ['assets-excluded'],
            assertHealthy() {},
            async release() {},
          }
        }
        if (await containsExternalSymlink(view.physicalRoot)) {
          return {
            rewindable: false,
            nonRewindableReasons: ['workspace-symlink-outside-root'],
            assertHealthy() {},
            async release() {},
          }
        }
        if (!previousBySession.has(sessionId)) {
          const manifests = await store.list(sessionId)
          const previous = [...manifests].reverse().find(manifest =>
            !manifest.captureNodeModules && manifest.roots.some(root => root.root === view.physicalRoot))
          previousBySession.set(sessionId, previous ?? null)
        }
        const previousManifest = previousBySession.get(sessionId) ?? undefined
        const lease = await store.beginTurnCapture({
          roots: [view.physicalRoot],
          branchId: sessionId,
          sessionId,
          // Every view of one workspace shares file hashes, so a new session does not re-read unchanged files.
          hashScope: view.logicalRoot,
          ...(previousManifest === undefined ? {} : { previousManifest }),
        })
        previousBySession.set(sessionId, lease.manifest)
        return {
          manifestId: lease.manifest.id,
          fileCount: lease.manifest.roots.reduce(
            (sum, root) => sum + root.entries.filter(entry => entry.kind === 'file').length,
            0,
          ),
          rewindable: true,
          assertHealthy: () => { lease.assertHealthy() },
          auditExcludedPaths: async () => {
            lease.assertHealthy()
            const reasons: string[] = []
            if (await containsExcludedNodeModules(view.physicalRoot)) reasons.push('node-modules-excluded')
            if (await containsExcludedAssets(view.physicalRoot)) reasons.push('assets-excluded')
            if (await containsExternalSymlink(view.physicalRoot)) reasons.push('workspace-symlink-outside-root')
            return reasons
          },
          release: async () => { await lease.release() },
          async abandon() {
            try { await lease.release() } finally {
              try { await store.release(lease.manifest.id) } finally {
                if (previousBySession.get(sessionId)?.id === lease.manifest.id) previousBySession.delete(sessionId)
              }
            }
          },
        }
      } catch (error: unknown) {
        const reason = error instanceof WorkspaceSymlinkOutsideRootError
          ? 'workspace-symlink-outside-root'
          : error instanceof CheckpointInstabilityError
            ? 'workspace-unstable'
            : error instanceof LeaseUnsupportedError
              ? 'lease-unavailable'
              : 'capture-failed'
        return {
          rewindable: false,
          nonRewindableReasons: [reason],
          failure: error instanceof Error ? error : new Error(String(error)),
          assertHealthy() {},
          async release() {},
        }
      }
    },
  }
}

/** What the preparer needs from the checkpoint store. */
type SeedingStore = Pick<CheckpointStore, 'seedHashIndex'>

/**
 * Background preparation of workspaces: refresh each workspace's standby copy,
 * then hash it so a later session's checkpoint reads nothing that is unchanged.
 * Preparations run one at a time, wait for a calm machine first, and a request
 * for a workspace already queued or running joins the one in flight.
 *
 * @param options - the view registry, the store, the background limiter, and the calm-moment wait.
 * @returns `prepare`, which resolves once the work it asked for has run; rejections are the caller's to report.
 */
export function createWorkspacePreparer(options: {
  views: Pick<BranchViewRegistry, 'prepareSpares'>
  store: SeedingStore
  background: IoLimiter
  whenCalm(): Promise<void>
}): {
  prepare(logicalRoot?: string): Promise<void>
  /**
   * Resolve every later request at once. Queued preparations are dropped as they reach the front.
   * @returns a promise that settles once the preparation running now has finished or failed.
   */
  stop(): Promise<void>
} {
  const inFlight = new Map<string, Promise<void>>()
  let tail: Promise<unknown> = Promise.resolve()
  let stopped = false

  async function run(logicalRoot: string | undefined): Promise<void> {
    await options.whenCalm()
    if (stopped) return
    const roots = await options.views.prepareSpares(logicalRoot === undefined ? {} : { logicalRoot })
    for (const root of roots) await options.store.seedHashIndex({ root, hashScope: root, io: options.background })
  }

  return {
    stop() {
      stopped = true
      return tail.then(() => undefined)
    },
    prepare(logicalRoot) {
      if (stopped) return Promise.resolve()
      const key = logicalRoot ?? '\0recent'
      const pending = inFlight.get(key)
      if (pending !== undefined) return pending
      const started = tail.then(() => run(logicalRoot))
      tail = started.catch(() => {})
      const done = (): void => { inFlight.delete(key) }
      started.then(done, done)
      inFlight.set(key, started)
      return started
    },
  }
}

/** Whether a session has a workspace and an empty log, so it cannot have begun a turn. */
function isUnstarted(session: Session): boolean {
  return session.header.cwd !== undefined && session.seq === 0
}

/**
 * Install semantic checkpoint listeners. Loop-built model calls checkpoint the
 * logged request before adapter dispatch; top-level tool calls checkpoint their
 * recorded call before the tool body; the next request boundary checkpoints
 * the preceding response/result batch. Nested tool dispatches reuse the durable outer call.
 *
 * Checkpoint failures are fail-closed at the model and tool side-effect
 * boundaries: the downstream adapter or tool body is not invoked.
 *
 * @param ctx - plugin context that owns the listeners.
 */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const prewarmDelayMs = config.prewarmDelayMs ?? DEFAULT_PREWARM_DELAY_MS
  if (!Number.isFinite(prewarmDelayMs) || prewarmDelayMs < 0) {
    throw new Error('session-checkpoint-policy.prewarmDelayMs must be zero or a positive number')
  }
  const resources = resolveResourceConfig(config.resources, 'session-checkpoint-policy.resources')
  const isolation = resolveIsolationConfig(config.isolation, 'session-checkpoint-policy.isolation')
  // Standby copies only serve isolated workspaces; with isolation off they would copy folders no session uses.
  const spares = isolation.mode === 'never' ? undefined : resolveSpareConfig(config.spares, 'session-checkpoint-policy.spares')
  const governor = createResourceGovernor({
    config: resources,
    onModeChange: (mode, snapshot) => {
      ctx.logger.debug('resource governor: %s mode, %d concurrent filesystem tasks allowed', mode, snapshot.limit)
    },
  })
  // Quiesce on disposal: stop accepting preparations, then wait for running filesystem work to end.
  // A load that fails before the preparer exists still releases the governor.
  const owned: {
    preparer?: ReturnType<typeof createWorkspacePreparer>
    orphanScan?: Promise<void>
    stopping: boolean
  } = { stopping: false }
  ctx.effect(() => async () => {
    owned.stopping = true
    const preparing = owned.preparer?.stop()
    await governor.dispose()
    await preparing
    await owned.orphanScan
  }, 'session-checkpoint-policy.governor')
  const foreground = governor.limiter('foreground')
  const background = governor.limiter('background')
  const storePath = config.storePath ?? taHomePath('checkpoints')
  const store = await createCheckpointStore({
    storePath,
    performanceLogPath: config.performanceLogPath ?? (config.storePath === undefined
      ? taHomePath('logs', 'checkpoint-perf.jsonl')
      : join(storePath, '..', 'logs', 'checkpoint-perf.jsonl')),
    io: foreground,
  })
  ctx.provide('workspaceCheckpointStore' as never, store as never)
  const workspaceBranchViews = createBranchViewRegistry({
    viewsRoot: config.viewsRoot ?? taHomePath('branch-views'),
    store,
    io: foreground,
    backgroundIo: background,
    ...spares === undefined ? {} : { spares },
  })
  ctx.provide('workspaceBranchViews', workspaceBranchViews)
  const preparer = createWorkspacePreparer({
    views: workspaceBranchViews,
    store,
    background,
    whenCalm: () => governor.whenCalm(30_000),
  })
  owned.preparer = preparer
  const prepareInBackground = (logicalRoot?: string): void => {
    if (spares === undefined) return
    preparer.prepare(logicalRoot).catch((error: unknown) => {
      ctx.logger.warn('workspace preparation failed: %s', error)
    })
  }
  if (spares !== undefined) {
    ctx.effect(() => {
      const timer = setTimeout(() => { prepareInBackground() }, prewarmDelayMs)
      timer.unref()
      return () => { clearTimeout(timer) }
    }, 'session-checkpoint-policy.prewarm')
  }
  owned.orphanScan = ctx.sessionPersistence.list().then(async (snapshots) => {
    const sessionIds = new Set(snapshots.map(snapshot => snapshot.header.id))
    // Dropping views can take long, so shutdown ends the scan between views instead of waiting for all of them.
    return await workspaceBranchViews.scanAndDropOrphans((sessionId) => {
      if (owned.stopping) throw new Error('orphan scan stopped by shutdown')
      return sessionIds.has(sessionId as SessionId)
    })
  }).then((dropped) => {
    if (dropped.length > 0) ctx.logger.info('GC: dropped %d orphan workspace branch views', dropped.length)
  }).catch((error: unknown) => {
    if (!owned.stopping) ctx.logger.warn('GC: could not scan orphan workspace branch views: %s', error)
  })
  const isolate = async (cwd: string): Promise<IsolationSkip | undefined> => {
    if (isolation.mode === 'never') return 'isolation-disabled'
    if (isolation.mode === 'always') return undefined
    // The walk stops at the first limit passed, so a huge workspace is judged in a moment.
    return (await measureWorkspace(cwd, isolation, { limiter: foreground })).exceeded ? 'workspace-too-large' : undefined
  }
  const journalLimits = resolveChangeJournalLimits(
    config.changeJournal?.limits,
    'session-checkpoint-policy.changeJournal.limits',
  )
  const journalExclusions = resolveJournalExclusions(config.changeJournal?.exclusions)
  const externalSnapshot = {
    enabled: config.changeJournal?.externalSnapshot?.enabled ?? true,
    maxBytes: config.changeJournal?.externalSnapshot?.maxBytes ?? 128 * 1024 ** 2,
    maxFiles: config.changeJournal?.externalSnapshot?.maxFiles ?? 2000,
    maxConcurrent: config.changeJournal?.externalSnapshot?.maxConcurrent ?? 2,
    maxListed: config.changeJournal?.externalSnapshot?.maxListed ?? 50,
    tellModel: config.changeJournal?.externalSnapshot?.tellModel ?? true,
  }
  if (typeof externalSnapshot.enabled !== 'boolean') {
    throw new Error('changeJournal.externalSnapshot.enabled must be a boolean')
  }
  if (!Number.isSafeInteger(externalSnapshot.maxBytes) || externalSnapshot.maxBytes < 1) {
    throw new Error('changeJournal.externalSnapshot.maxBytes must be a positive integer')
  }
  if (!Number.isSafeInteger(externalSnapshot.maxFiles) || externalSnapshot.maxFiles < 1) {
    throw new Error('changeJournal.externalSnapshot.maxFiles must be a positive integer')
  }
  if (typeof externalSnapshot.tellModel !== 'boolean') {
    throw new Error('changeJournal.externalSnapshot.tellModel must be a boolean')
  }
  if (!Number.isSafeInteger(externalSnapshot.maxListed) || externalSnapshot.maxListed < 1) {
    throw new Error('changeJournal.externalSnapshot.maxListed must be a positive integer')
  }
  if (!Number.isSafeInteger(externalSnapshot.maxConcurrent) || externalSnapshot.maxConcurrent < 1) {
    throw new Error('changeJournal.externalSnapshot.maxConcurrent must be a positive integer')
  }
  const externalWatch = resolveExternalWatchConfig(
    config.changeJournal?.externalWatch,
    'session-checkpoint-policy.changeJournal.externalWatch',
    journalLimits.maxFileBytes,
  )
  if (externalWatch.enabled && config.changeJournal?.enabled === false) {
    throw new Error('session-checkpoint-policy.changeJournal.externalWatch.enabled requires changeJournal.enabled')
  }
  const toolTracking = resolveToolTracking(
    config.changeJournal?.untracked,
    'session-checkpoint-policy.changeJournal.untracked',
  )
  let inPlaceChangeJournal: InPlaceChangeJournal | undefined
  let workspaceUndo: WorkspaceUndoTarget | undefined
  let changeJournal: ChangeJournal | undefined
  let externalTimeline: ExternalTimeline | undefined
  let externalWatchers: ExternalWatchRegistry | undefined
  const externalBySession = new Map<SessionId, Awaited<ReturnType<typeof captureExternalSnapshot>>>()
  const externalByRoot = new Map<string, Set<{ overlap: boolean }>>()
  let externalActive = 0
  if (config.changeJournal?.enabled ?? true) try {
    const journal = await createChangeJournal({
      // A custom store path owns its adjacent journal too, so tests and alternate
      // deployments never write into the process user's data home.
      root: config.changeJournal?.root ?? (config.storePath === undefined
        ? taHomePath('change-journal')
        : join(config.storePath, '..', 'change-journal')),
      limits: journalLimits,
    })
    changeJournal = journal
    if (externalWatch.enabled) {
      externalTimeline = createExternalTimeline({ root: journal.root, maxRecordsPerSession: externalWatch.maxRecordsPerSession })
      externalWatchers = createExternalWatchRegistry({
        timeline: externalTimeline,
        config: externalWatch,
        exclusions: journalExclusions,
        backend: createWorkerWatchBackend({
          batchMs: externalWatch.batchMs,
          maxBatchPaths: externalWatch.maxBatchPaths,
          excludedDirectories: journalExclusions.directories,
          stopTimeoutMs: externalWatch.flushTimeoutMs,
        }),
        onRecord: (sessionId, record) => { tracker.noteExternalRecord(sessionId as SessionId, record) },
        warn: (message) => { ctx.logger.warn('%s', message) },
      })
    }
    const timeline = externalTimeline
    const reader = createFileSystemStateReader(() => ctx.get('fs'), journalLimits.maxFileBytes)
    // The tracker and the undo service reference each other. Both factories only store
    // their callbacks and run them later (when a turn opens or an undo starts), so the
    // undo service is built first and reaches the tracker through a closure.
    const undo: WorkspaceUndoTarget = createWorkspaceUndo({
      journal,
      files: () => ctx.get('fs'),
      maxFileBytes: journalLimits.maxFileBytes,
      hasOpenTurn: sessionId => tracker.isInPlace(sessionId as SessionId),
      warn: (message) => { ctx.logger.warn('%s', message) },
      // A restore is a workspace observation no tool made: the Files pane's
      // change feed is what refreshes a tree after an undo rewrites files.
      ...timeline === undefined ? {} : {
        externalChanges: async (sessionId: string, sinceMs: number) => {
          const latest = new Map<string, UndoConflictExternal>()
          for (const record of (await timeline.read(sessionId)).records) {
            if (record.kind === 'gap' || record.path === undefined || record.at < sinceMs) continue
            latest.set(externalKey(record.path), { at: record.at, change: record.kind, phase: record.phase })
          }
          return latest
        },
      },
      observe: (target, state, version) => {
        // The restore is the agent's own write, never an external one.
        externalWatchers?.absorb(target.displayPath)
        if (state === 'present' && version !== undefined) ctx.emit('fs/observed', target, { kind: 'present', version }, undefined)
        else ctx.emit('fs/observed', target, { kind: 'absent' }, undefined)
      },
    })
    const tracker = createInPlaceChangeJournal({
      journal,
      exclusions: journalExclusions,
      readPrior: async target => await reader.prior(target),
      readAfter: async (root, path, expected) => await reader.after(root, path, expected),
      whenReady: async () => { await undo.ready() },
      claimTurn: async sessionId => await undo.claimTurn(sessionId),
      onSealed: (sessionId, record) => {
        const watcher = externalWatchers?.get(sessionId)
        if (watcher === undefined) return
        for (const entry of record.entries) {
          if (entry.afterHash !== undefined) watcher.noteHash(entry.path, entry.afterHash)
        }
      },
      warn: (message) => { ctx.logger.warn('%s', message) },
    })
    inPlaceChangeJournal = tracker
    // Readers of the external timeline (review surfaces, diagnostics) and the live watchers.
    if (externalTimeline !== undefined && externalWatchers !== undefined) {
      ctx.provide('workspaceExternalChanges' as never, { timeline: externalTimeline, watchers: externalWatchers } as never)
    }
    workspaceUndo = undo
    ctx.provide('workspaceUndo' as never, workspaceUndo as never)
    // The same journal the undo engine restores feeds the Files pane's change
    // source, so a workspace without Git still shows what its turns changed.
    ctx.provide('workspaceChangeJournal' as never, journal as never)
    // A process that died mid-restore left a plan behind; finish it before any new turn.
    void workspaceUndo.recoverPending().catch((error: unknown) => {
      ctx.logger.warn('change journal undo recovery failed: %s', error)
    })
  } catch (error) {
    ctx.logger.warn('change journal unavailable: %s', error)
  }
  ctx.effect(() => async () => {
    // Watcher threads stop first, so no late record reaches a tracker that was already closed.
    await externalWatchers?.stopAll()
    inPlaceChangeJournal?.close()
    externalBySession.clear()
    externalByRoot.clear()
  }, 'session-checkpoint-policy.change-journal')
  const workspaceTurnCheckpoint = createWorkspaceTurnCheckpointService(store, workspaceBranchViews, {
    isolate,
    // The standby copy this view claimed is spent; rebuild it while the machine is idle.
    viewCreated: (view) => { prepareInBackground(view.logicalRoot) },
  })
  ctx.on('agent/workspace-checkpoint', async ({ agent, turn }) => {
    const cwd = agent.session.header.cwd
    const checkpoint = await workspaceTurnCheckpoint.beginTurn(agent.session.id, cwd)
    if (cwd !== undefined && isInPlaceCheckpoint(checkpoint)) {
      checkpoint.undo = inPlaceChangeJournal === undefined
        ? { journalTurn: turn, state: 'unavailable', reasons: [config.changeJournal?.enabled === false ? CHANGE_JOURNAL_DISABLED : CHANGE_JOURNAL_IO] }
        : await inPlaceChangeJournal.open(agent.session.id, turn, cwd, (state) => { checkpoint.undo = state })
      if (inPlaceChangeJournal !== undefined && externalWatchers !== undefined) {
        externalWatchers.setTurn(agent.session.id, turn)
        // The watcher is up before the turn's first tool runs; the baseline index finishes in the background.
        const earlier = externalWatchers.get(agent.session.id) === undefined && changeJournal !== undefined
          && (await changeJournal.list(agent.session.id).catch(() => [])).length > 0
        const watcher = await externalWatchers.ensure(agent.session.id, cwd, earlier)
        if (watcher === undefined) inPlaceChangeJournal.noteExternalCoverage(agent.session.id)
      }
    }
    return checkpoint
  })
  ctx.on('agent/turn-ending', async ({ agent, turn }) => {
    try {
      const watcher = externalWatchers?.get(agent.session.id)
      if (inPlaceChangeJournal !== undefined && externalWatchers !== undefined && inPlaceChangeJournal.isInPlace(agent.session.id)) {
        // Records for this turn must be in the timeline, and its coverage known, before the turn seals.
        const flushed = await watcher?.flush()
        if (flushed === undefined || !flushed.drained || flushed.coverage !== 'complete') {
          inPlaceChangeJournal.noteExternalCoverage(agent.session.id)
        }
      }
      if (inPlaceChangeJournal !== undefined) await inPlaceChangeJournal.seal(agent.session.id, turn)
    } finally {
      externalWatchers?.setTurn(agent.session.id, undefined)
      externalBySession.delete(agent.session.id)
    }
  })
  ctx.on('fs/before-mutate', async (target, kind, actor) => {
    externalWatchers?.mutating(target.displayPath)
    if (inPlaceChangeJournal !== undefined) await inPlaceChangeJournal.capture(actor, target, kind)
  })
  ctx.on('fs/observed', (target, observation, actor) => {
    inPlaceChangeJournal?.observe(actor, target, observation)
  })
  ctx.on('fs/after-mutate', (target, observation, actor) => {
    externalWatchers?.absorb(target.displayPath)
    inPlaceChangeJournal?.observe(actor, target, observation)
  })
  ctx.on('session/disposed', (session) => {
    /* v8 ignore start -- the tracker contains its own stop failures; the catch only guards a defect from becoming an unhandled rejection */
    void externalWatchers?.stop(session.id).catch((error: unknown) => {
      ctx.logger.warn('external change watcher stop failed: %s', error)
    })
    /* v8 ignore stop */
  }, { global: true })
  if (config.warmNewSessions ?? true) {
    // A user still typing the first message is time to build the session's view.
    ctx.on('session/created', (session) => {
      const cwd = session.header.cwd
      if (cwd !== undefined && isUnstarted(session)) void workspaceTurnCheckpoint.prepare(session.id, cwd)
    }, { global: true })
  }

  ctx.on('llm/stream', (options, next): AsyncIterable<StreamChunk> => {
    if (options.sessionId === undefined) return next()
    const session = ctx.sessions.get(options.sessionId)
    return session === undefined ? next() : afterCheckpoint(ctx, session, next)
  })

  // The files each shell call changed, waiting to ride on that call's result for the person to see.
  const shellChanges = new WeakMap<ToolExecution, readonly ShellFileChange[]>()
  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const decision = await next()
    const changes = shellChanges.get(exec)
    if (changes === undefined || decision.kind !== 'accept' || decision.value !== undefined) return decision
    const meta = result.meta
    const listed = changes.slice(0, externalSnapshot.maxListed)
    const omitted = changes.length - listed.length
    return {
      ...decision,
      // First, so the exit status stays the last line of the result.
      ...externalSnapshot.tellModel
        ? { content: [{ type: 'text' as const, text: changedFilesNote(listed, omitted) }, ...decision.content ?? result.content] }
        : {},
      meta: {
        ...typeof meta === 'object' && meta !== null && !Array.isArray(meta) ? meta : {},
        changedFiles: { files: listed.map(({ path, change }) => ({ path, change })), omitted },
      },
    }
  })

  ctx.on('tools/execute', async (exec, next): Promise<ToolExecutionResult> => {
    if (exec.agent === undefined) return next()
    if (exec.parent === undefined) {
      await ctx.sessions.flush(exec.agent.session)
      if (exec.signal.aborted) return abortedBeforeDispatchResult()
    }
    if (inPlaceChangeJournal === undefined) return await runWithFsMutationActor(exec, () => next())
    const sessionId = exec.agent.session.id
    inPlaceChangeJournal.registerActor(exec, sessionId, inPlaceChangeJournal.isInPlace(sessionId))
    // Before dispatch: a tool that may write outside the seam marks the turn
    // partial even if it then fails.
    const untrackedReason = untrackedToolReason(exec.name, toolTracking)
    if (untrackedReason !== undefined) inPlaceChangeJournal.noteUntrackedTool(sessionId, exec.name, untrackedReason)
    const endActivity = externalWatchers?.activity(sessionId).begin(
      exec.name,
      exec.name === 'bash' || exec.name === 'pwsh' || untrackedReason === SHELL_NOT_TRACKED,
      untrackedReason !== undefined,
    )
    const files = ctx.get('fs')
    const root = exec.agent.session.header.cwd
    // Persistent-terminal input runs commands too; what a command changes after the call returns is not seen.
    const isShell = exec.name === 'bash' || exec.name === 'pwsh' || exec.name === 'terminal_send'
    const rootKey = isShell && root !== undefined ? files?.processPathFromHostPath(root) : undefined
    let shell: { overlap: boolean } | undefined
    if (rootKey !== undefined) {
      const running = externalByRoot.get(rootKey) ?? new Set<{ overlap: boolean }>()
      shell = { overlap: running.size > 0 }
      for (const entry of running) entry.overlap = true
      running.add(shell)
      externalByRoot.set(rootKey, running)
    }
    const overlaps = (): boolean => shell?.overlap === true
    const snapshotTarget = externalSnapshot.enabled && isShell
      && root !== undefined && files !== undefined && files.processPathFromHostPath(root) !== undefined
      && inPlaceChangeJournal.isInPlace(sessionId)
      && externalActive < externalSnapshot.maxConcurrent
      ? { files, root }
      : undefined
    const snapshotReserved = snapshotTarget !== undefined
    if (snapshotReserved) externalActive += 1
    const limits = { ...externalSnapshot, maxFileBytes: journalLimits.maxFileBytes }
    let before: Awaited<ReturnType<typeof captureExternalSnapshot>> | undefined
    if (snapshotTarget !== undefined) {
      try {
        before = await captureExternalSnapshot(
          snapshotTarget.files,
          snapshotTarget.root,
          limits,
          journalExclusions,
          exec.signal,
          externalBySession.get(sessionId),
          taHomePath(),
        )
      } catch (error) {
        externalBySession.delete(sessionId)
        ctx.logger.warn('external snapshot before shell failed: %s', String(error))
      }
    }
    try {
      return await runWithFsMutationActor(exec, () => next())
    } finally {
      if (before !== undefined && !overlaps() && snapshotTarget !== undefined) {
        try {
          const after = await captureExternalSnapshot(
            snapshotTarget.files,
            snapshotTarget.root,
            limits,
            journalExclusions,
            undefined,
            before,
            taHomePath(),
          )
          if (!overlaps()) {
            const changes = changedFiles(before, after)
            if (exec.parent === undefined && changes.length > 0) shellChanges.set(exec, changes)
            externalBySession.delete(sessionId)
            while (externalBySession.size >= externalSnapshot.maxConcurrent) {
              const oldest = externalBySession.keys().next().value
              if (oldest === undefined) break
              externalBySession.delete(oldest)
            }
            externalBySession.set(sessionId, after)
            const workspaceTarget = await snapshotTarget.files.resolve(snapshotTarget.root)
            for (const path of new Set([...before.entries.keys(), ...after.entries.keys()])) {
              if (overlaps()) break
              if (externalPathSkipped(path, before.skipped) || externalPathSkipped(path, after.skipped)) continue
              const old = before.entries.get(path)
              if (old?.hash === after.entries.get(path)?.hash) continue
              await inPlaceChangeJournal.captureExternal(sessionId, path, old === undefined
                ? { kind: 'absent' }
                : { kind: 'file', bytes: old.bytes })
              const target = await snapshotTarget.files.resolve(path, { cwd: snapshotTarget.root })
              if (!snapshotTarget.files.contains(workspaceTarget, target)) continue
              const current = await snapshotTarget.files.stat(target)
              ctx.emit('fs/observed', target, current === undefined
                ? { kind: 'absent' }
                : { kind: 'present', version: current.version }, undefined)
            }
          } else {
            externalBySession.delete(sessionId)
          }
        } catch (error) {
          externalBySession.delete(sessionId)
          ctx.logger.warn('external snapshot after shell failed: %s', String(error))
        }
      }
      if (shell !== undefined && rootKey !== undefined) {
        const running = externalByRoot.get(rootKey)
        running?.delete(shell)
        if (running?.size === 0) externalByRoot.delete(rootKey)
      }
      if (snapshotReserved) externalActive -= 1
      endActivity?.()
      inPlaceChangeJournal.unregisterActor(exec)
    }
  })

  // Before each request, persist everything committed by the preceding step;
  // the first step's call is an intentional no-op beyond any prompt intake.
  ctx.on('agent/pre-step', async ({ agent }, next): Promise<PreStepDecision> => {
    await ctx.sessions.flush(agent.session)
    return next()
  })
}
