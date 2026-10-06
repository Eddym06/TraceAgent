import { resolve } from 'node:path'
import type {} from '@eddym06/cordis'

export interface BranchCheckpointStore {
  get(manifestId: string): Promise<{ roots: { root: string }[] }>
  restore(manifestId: string, options: { destinationRoots?: Record<string, string> }): Promise<{ conflicts: unknown[] }>
  list(branchId: string): Promise<{ id: string }[]>
  release(manifestId: string): Promise<void>
  gc(): Promise<{ blobsRemoved: number; bytesFreed: number }>
}

export interface BranchViewConfig {
  /** Absolute parent directory for materialized views, usually ~/.ta/branch-views. */
  viewsRoot: string
  store: BranchCheckpointStore
}

export interface BranchView {
  branchId: string
  sessionId: string
  physicalRoot: string
  logicalRoot: string
  /** Checkpoint from which an explicitly rewound child was materialized. */
  baseManifestId?: string
}

export interface BranchViewRegistry {
  create(options: { branchId: string; sessionId: string; logicalRoot: string; manifestId?: string }): Promise<BranchView>
  get(branchId: string): Promise<BranchView | undefined>
  drop(branchId: string): Promise<void>
  /** Remove only views whose owning durable Session no longer exists. */
  scanAndDropOrphans(isSessionAlive: (sessionId: string) => boolean | Promise<boolean>): Promise<string[]>
}

/** Resolve a session's isolated directory without changing its logical session cwd. */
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

declare module '@eddym06/cordis' {
  interface Context {
    /** Optional registry for isolated per-session workspace roots. */
    workspaceBranchViews?: BranchViewRegistry
  }
}
