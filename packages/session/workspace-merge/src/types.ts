import type { CheckpointStore, ManifestEntry } from '@eddym06/traceagent-workspace-checkpoint-store'

export interface AutoApplyEntry {
  path: string
  action: 'incoming' | 'merged' | 'delete'
  entry?: ManifestEntry
  mergedText?: string
}

export interface TextMergeEntry {
  path: string
  mergedText: string
}

export interface MergeConflictEntry {
  path: string
  reason: 'text-overlap' | 'binary' | 'delete-vs-edit' | 'both-added' | 'kind-conflict'
  base?: ManifestEntry
  dest?: ManifestEntry
  incoming?: ManifestEntry
}

export interface MergePlan {
  baseManifestId: string
  destManifestId: string
  incomingManifestId: string
  autoApply: AutoApplyEntry[]
  textMerge: TextMergeEntry[]
  conflicts: MergeConflictEntry[]
}

export interface PlanOptions {
  baseManifestId: string
  destManifestId: string
  incomingManifestId: string
}

export interface ApplyOptions {
  plan: MergePlan
  destPhysicalRoot: string
  branchId: string
  sessionId: string
  /** Explicit user-approved text for every conflict; proposals alone never enter this field. */
  approvedConflicts?: readonly ApprovedConflict[]
}

export interface ApprovedConflict {
  path: string
  mergedText: string
}

export interface ConflictProposal extends ApprovedConflict {
  reason: MergeConflictEntry['reason']
}

export interface ConflictProposalRequest {
  path: string
  reason: MergeConflictEntry['reason']
  base: string | null
  dest: string | null
  incoming: string | null
  context: string
}

export interface WorkspaceMerger {
  plan(options: PlanOptions): Promise<MergePlan>
  propose(plan: MergePlan, context: string, propose: (request: ConflictProposalRequest) => Promise<string>): Promise<ConflictProposal[]>
  apply(options: ApplyOptions): Promise<{ resultManifestId: string }>
}

export interface MergeStore extends CheckpointStore {}

export class MergeConflictError extends Error {
  constructor(readonly conflicts: MergeConflictEntry[]) {
    super('workspace merge has unresolved conflicts')
    this.name = 'MergeConflictError'
  }
}

export class MergeStaleDestinationError extends Error {
  constructor(readonly refreshedPlan: MergePlan) {
    super('workspace merge destination changed; review the refreshed plan')
    this.name = 'MergeStaleDestinationError'
  }
}
