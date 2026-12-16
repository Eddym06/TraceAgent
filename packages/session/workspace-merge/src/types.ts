import type { CheckpointStore, ManifestEntry } from '@eddym06/traceagent-workspace-checkpoint-store'

/** A file the merge can apply without asking. */
export interface AutoApplyEntry {
  path: string
  action: 'incoming' | 'merged' | 'delete'
  entry?: ManifestEntry
  mergedText?: string
}

/** A text file both sides changed that merges cleanly. */
export interface TextMergeEntry {
  path: string
  mergedText: string
}

/** A file both sides changed in ways that conflict. */
export interface MergeConflictEntry {
  path: string
  reason: 'text-overlap' | 'binary' | 'delete-vs-edit' | 'both-added' | 'kind-conflict'
  base?: ManifestEntry
  dest?: ManifestEntry
  incoming?: ManifestEntry
}

/** What a merge would change, sorted by how each file merges. */
export interface MergePlan {
  baseManifestId: string
  destManifestId: string
  incomingManifestId: string
  autoApply: AutoApplyEntry[]
  textMerge: TextMergeEntry[]
  conflicts: MergeConflictEntry[]
}

/** Options for planning a merge. */
export interface PlanOptions {
  baseManifestId: string
  destManifestId: string
  incomingManifestId: string
}

/** Options for applying a merge plan. */
export interface ApplyOptions {
  plan: MergePlan
  destPhysicalRoot: string
  branchId: string
  sessionId: string
  /** Explicit user-approved text for every conflict; proposals alone never enter this field. */
  approvedConflicts?: readonly ApprovedConflict[]
}

/** A conflict with the content the user approved for it. */
export interface ApprovedConflict {
  path: string
  mergedText: string
}

/** A proposed resolution for one conflict. */
export interface ConflictProposal extends ApprovedConflict {
  reason: MergeConflictEntry['reason']
}

/** What the proposer needs to suggest merged text for one conflict. */
export interface ConflictProposalRequest {
  path: string
  reason: MergeConflictEntry['reason']
  base: string | null
  dest: string | null
  incoming: string | null
  context: string
}

/** Plans, proposes and applies workspace merges. */
export interface WorkspaceMerger {
  plan(options: PlanOptions): Promise<MergePlan>
  propose(plan: MergePlan, context: string, propose: (request: ConflictProposalRequest) => Promise<string>): Promise<ConflictProposal[]>
  apply(options: ApplyOptions): Promise<{ resultManifestId: string }>
}

/** Checkpoint store operations a merge uses. */
export interface MergeStore extends CheckpointStore {}

/** Thrown when a merge is applied with conflicts left unresolved. */
export class MergeConflictError extends Error {
  constructor(readonly conflicts: MergeConflictEntry[]) {
    super('workspace merge has unresolved conflicts')
    this.name = 'MergeConflictError'
  }
}

/** Thrown when the destination changed after the merge was planned. */
export class MergeStaleDestinationError extends Error {
  constructor(readonly refreshedPlan: MergePlan) {
    super('workspace merge destination changed; review the refreshed plan')
    this.name = 'MergeStaleDestinationError'
  }
}
