import { resolve } from 'node:path'
import type {} from '@eddym06/cordis'

/** Checkpoint store operations branch views use. */
export interface BranchCheckpointStore {
  get(manifestId: string): Promise<{ roots: { root: string }[] }>
  restore(manifestId: string, options: { destinationRoots?: Record<string, string> }): Promise<{ conflicts: unknown[] }>
  list(branchId: string): Promise<{ id: string }[]>
  release(manifestId: string): Promise<void>
  gc(): Promise<{ blobsRemoved: number; bytesFreed: number }>
}

/**
 * Bounded-concurrency seam for filesystem work. An implementation decides how
 * many tasks run at once and may change that number while tasks are queued.
 */
export interface IoLimiter {
  /**
   * Run one task once the limiter grants a slot.
   * @param task - the filesystem work to run.
   * @returns the task's result; rejects with the task's error.
   */
  run<T>(task: () => Promise<T>): Promise<T>
}

/** Standby workspace copies that make a new session's first turn skip the full copy. */
export interface BranchViewSpareConfig {
  /** Directory holding standby copies; defaults to `.spares` under `viewsRoot`. */
  root?: string
  /** Most standby workspaces kept at once (one per recently used workspace root). */
  max: number
  /** Largest workspace, in bytes, that may be copied into a standby slot. */
  maxBytes: number
}

/** Settings for branch views. */
export interface BranchViewConfig {
  /** Absolute parent directory for materialized views, usually ~/.ta/branch-views. */
  viewsRoot: string
  store: BranchCheckpointStore
  /** Limiter for copies a session is waiting on; omitted runs them one file at a time. */
  io?: IoLimiter
  /** Limiter for standby preparation; falls back to `io`. */
  backgroundIo?: IoLimiter
  /** Standby workspace copies; omitted disables them. */
  spares?: BranchViewSpareConfig
}

/** One session's isolated view of the workspace. */
export interface BranchView {
  branchId: string
  sessionId: string
  physicalRoot: string
  logicalRoot: string
  /** Checkpoint from which an explicitly rewound child was materialized. */
  baseManifestId?: string
}

/** Creates, finds and removes branch views. */
export interface BranchViewRegistry {
  create(options: { branchId: string; sessionId: string; logicalRoot: string; manifestId?: string }): Promise<BranchView>
  get(branchId: string): Promise<BranchView | undefined>
  drop(branchId: string): Promise<void>
  /** Remove only views whose owning durable Session no longer exists. */
  scanAndDropOrphans(isSessionAlive: (sessionId: string) => boolean | Promise<boolean>): Promise<string[]>
  /**
   * Prepare or refresh standby copies so a later `create` for the same
   * workspace claims one instead of copying. Without `logicalRoot`, every
   * recently used workspace is prepared. A no-op when standby copies are off.
   * @param options - `logicalRoot` limits preparation to one workspace.
   * @returns the canonical workspace roots whose standby copy was prepared or refreshed.
   */
  prepareSpares(options?: { logicalRoot?: string }): Promise<string[]>
}

/**
 * Resolve a session's isolated directory without changing its logical session cwd.
 * @param registry - registry to read.
 * @param sessionId - session the call is about.
 * @param logicalRoot - workspace root the session sees.
 * @returns the session's isolated branch directory.
 */
export async function resolveBranchWorkspaceRoot(
  registry: BranchViewRegistry | undefined,
  sessionId: string,
  logicalRoot: string | undefined,
): Promise<string | undefined> {
  if (registry === undefined || logicalRoot === undefined) return undefined
  const view = await registry.get(sessionId)
  if (view === undefined) return undefined
  if (view.sessionId !== sessionId || resolve(view.logicalRoot) !== resolve(logicalRoot)) {
    throw new Error(`workspace branch view does not match session ${sessionId}`)
  }
  return view.physicalRoot
}

/**
 * The directory a session's tools work in: its isolated branch view when it has one, else its cwd, else `.`.
 * @param registry - registry to read.
 * @param session - the session the call is about, or undefined for a call outside a session.
 * @returns a path to resolve against the filesystem.
 */
export async function sessionWorkspacePath(
  registry: BranchViewRegistry | undefined,
  session: { readonly id: string; readonly header: { readonly cwd?: string | undefined } } | undefined,
): Promise<string> {
  const cwd = session?.header.cwd
  const isolated = session === undefined ? undefined : await resolveBranchWorkspaceRoot(registry, session.id, cwd)
  return isolated ?? (cwd === undefined || cwd.length === 0 ? '.' : cwd)
}

declare module '@eddym06/cordis' {
  interface Context {
    /** Optional registry for isolated per-session workspace roots. */
    workspaceBranchViews?: BranchViewRegistry
  }
}
