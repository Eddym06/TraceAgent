/**
 * Workspace-undo vocabulary shared by the Chat contract and its dialog. The
 * shapes mirror the Host command so this client package never imports the
 * controller's Host face.
 */

/** One file the undo restored or removed. */
export interface UndoReportFile {
  /** Workspace-relative path. */
  readonly path: string
  /** Whether the undo wrote prior content or removed a file the turn created. */
  readonly action: 'restored' | 'removed'
  /** The path was observed during a shell call; its writer is unknown. */
  readonly origin?: 'shell-comparison'
  /** Lines the undone turns added, absent when the change was not measurable. */
  readonly linesAdded?: number
  /** Lines the undone turns removed, under the same condition. */
  readonly linesRemoved?: number
}

/** One path the undo left untouched. */
export interface UndoReportConflict {
  /** Workspace-relative path. */
  readonly path: string
  /** Machine-readable reason constant. */
  readonly reason: string
  /** Backend code or size that explains the reason. */
  readonly detail?: string
  /** Latest change the external watcher saw on this path; it explains the conflict but never names the writer. */
  readonly external?: { readonly at: number; readonly change: string; readonly phase: 'idle' | 'tool' | 'shell' }
}

/** Result of one undo request. */
export interface UndoReport {
  /** Files restored or removed; with a dry run, the files it would touch. */
  readonly applied: readonly UndoReportFile[]
  /** Paths left untouched, with the reason each was skipped. */
  readonly conflicts: readonly UndoReportConflict[]
  /** Entries with no restorable prior state. */
  readonly skipped: number
  /** Lines the undone turns added across `applied`, absent when none was measurable. */
  readonly totalLinesAdded?: number
  /** Lines the undone turns removed across `applied`, absent when none was measurable. */
  readonly totalLinesRemoved?: number
  /** Whether a pending recovery ran instead of the request. */
  readonly recovered?: { readonly resumed: boolean; readonly conflicts: readonly UndoReportConflict[] }
  /** Tools the selected turns ran that may change files outside the journal. */
  readonly untracked?: readonly string[]
  /** Coverage gaps the selected turns recorded, such as a concurrent change by another program. */
  readonly coverage?: readonly string[]
}

/** Request to restore the workspace to its state before a turn suffix. */
export interface UndoRequest {
  /** Session whose journal supplies the paths and prior bytes. */
  readonly sessionId: string
  /** Lowest one-based turn to undo. */
  readonly fromTurn: number
  /**
   * Restore only these journal-relative paths. A selection that leaves a path
   * needing a write behind keeps the turn available for a later review.
   */
  readonly paths?: readonly string[]
  /** Report the plan without writing anything. */
  readonly dryRun?: boolean
  /** Restore over a path the user changed after the turn. */
  readonly force?: boolean
  /** Restore the paths without conflicts and report the rest. */
  readonly partial?: boolean
  /** Accept turns whose journal hit a storage limit. */
  readonly allowLimited?: boolean
  /** Retry only the paths an earlier partial undo left in conflict. */
  readonly retryConflicts?: boolean
}

/** Undo call the assembly injects; absent when the deployment has no Host undo. */
export type UndoTurnsCall = (request: UndoRequest) => Promise<UndoReport>
