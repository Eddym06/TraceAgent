/**
 * Semantic durability checkpoints for model requests, top-level tool dispatch,
 * and completed agent steps.
 * @module @eddym06/traceagent-session-checkpoint-policy
 */

import type { Context } from '@eddym06/cordis'
import { join } from 'node:path'
import type { Session, SessionId, WorkspaceTurnCheckpoint } from '@eddym06/traceagent-session'
import type { StreamChunk } from '@eddym06/traceagent-llm'
import { TOOL_ABORTED_BEFORE_DISPATCH, type ToolExecutionResult } from '@eddym06/traceagent-tools'
import type { PreStepDecision } from '@eddym06/traceagent-agent'
import { dshHomePath } from '@eddym06/traceagent-home-paths'
import { createBranchViewRegistry, hasExcludedNodeModules, hasExternalWorkspaceSymlink, WorkspaceSymlinkOutsideRootError } from '@eddym06/traceagent-workspace-branch-view'
import type { BranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore, CheckpointInstabilityError, LeaseUnsupportedError } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { CheckpointManifest, CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import type {} from '@eddym06/traceagent-session-persistence'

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
}

/** Narrow filesystem seams for deterministic workspace checkpoint policy tests. */
export interface WorkspaceTurnCheckpointOperations {
  hasExcludedNodeModules(root: string): Promise<boolean>
  hasExternalWorkspaceSymlink(root: string): Promise<boolean>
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

/** Create the per-turn capture coordinator used by the agent lifecycle event. */
export function createWorkspaceTurnCheckpointService(
  store: CheckpointStore,
  workspaceBranchViews: BranchViewRegistry,
  operations: Partial<WorkspaceTurnCheckpointOperations> = {},
): { beginTurn(sessionId: SessionId, cwd: string | undefined): Promise<WorkspaceTurnCheckpoint> } {
  const previousBySession = new Map<SessionId, CheckpointManifest | null>()
  const containsExcludedNodeModules = operations.hasExcludedNodeModules ?? hasExcludedNodeModules
  const containsExternalSymlink = operations.hasExternalWorkspaceSymlink ?? hasExternalWorkspaceSymlink
  return {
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
        let view = await workspaceBranchViews.get(sessionId)
        if (view === undefined) {
          view = await workspaceBranchViews.create({ branchId: sessionId, sessionId, logicalRoot: cwd })
        } else if (view.logicalRoot !== cwd) {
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
  const storePath = config.storePath ?? dshHomePath('checkpoints')
  const store = await createCheckpointStore({
    storePath,
    performanceLogPath: config.performanceLogPath ?? (config.storePath === undefined
      ? dshHomePath('logs', 'checkpoint-perf.jsonl')
      : join(storePath, '..', 'logs', 'checkpoint-perf.jsonl')),
  })
  ctx.provide('workspaceCheckpointStore' as never, store as never)
  const workspaceBranchViews = createBranchViewRegistry({
    viewsRoot: config.viewsRoot ?? dshHomePath('branch-views'),
    store,
  })
  ctx.provide('workspaceBranchViews', workspaceBranchViews)
  void ctx.sessionPersistence.list().then(async (snapshots) => {
    const sessionIds = new Set(snapshots.map(snapshot => snapshot.header.id))
    return await workspaceBranchViews.scanAndDropOrphans(sessionId => sessionIds.has(sessionId as SessionId))
  }).then((dropped) => {
    if (dropped.length > 0) ctx.logger.info('GC: dropped %d orphan workspace branch views', dropped.length)
  }).catch((error) => {
    ctx.logger.warn('GC: could not scan orphan workspace branch views: %s', error)
  })
  const workspaceTurnCheckpoint = createWorkspaceTurnCheckpointService(store, workspaceBranchViews)
  ctx.on('agent/workspace-checkpoint', async ({ agent }) =>
    await workspaceTurnCheckpoint.beginTurn(agent.session.id, agent.session.header.cwd))

  ctx.on('llm/stream', (options, next): AsyncIterable<StreamChunk> => {
    if (options.sessionId === undefined) return next()
    const session = ctx.sessions.get(options.sessionId)
    return session === undefined ? next() : afterCheckpoint(ctx, session, next)
  })

  ctx.on('tools/execute', async (exec, next): Promise<ToolExecutionResult> => {
    if (exec.agent === undefined || exec.parent !== undefined) return next()
    await ctx.sessions.flush(exec.agent.session)
    if (exec.signal.aborted) return abortedBeforeDispatchResult()
    return next()
  })

  // Before each request, persist everything committed by the preceding step;
  // the first step's call is an intentional no-op beyond any prompt intake.
  ctx.on('agent/pre-step', async ({ agent }, next): Promise<PreStepDecision> => {
    await ctx.sessions.flush(agent.session)
    return next()
  })
}
