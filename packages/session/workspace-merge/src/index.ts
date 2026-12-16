import type { MergeStore, WorkspaceMerger } from './types.ts'
import { buildMergePlan } from './merge.ts'
import { applyMergePlan } from './apply.ts'
import { proposeConflictResolutions } from './assisted.ts'

export { mergeText, decodeText } from './diff.ts'
export { buildMergePlan } from './merge.ts'
export { applyMergePlan } from './apply.ts'
export { approvedConflictWrites, proposeConflictResolutions } from './assisted.ts'
export { MergeConflictError, MergeStaleDestinationError } from './types.ts'
export type { ApplyOptions, ApprovedConflict, AutoApplyEntry, ConflictProposal, ConflictProposalRequest, MergeConflictEntry, MergePlan, MergeStore, PlanOptions, TextMergeEntry, WorkspaceMerger } from './types.ts'

/**
 * Bind the three-way merge operations to one local checkpoint store.
 * @param store - checkpoint store to read and write.
 * @returns the workspace merger.
 */
export function createWorkspaceMerger(store: MergeStore): WorkspaceMerger {
  return {
    plan: options => buildMergePlan(store, options),
    propose: (plan, context, propose) => proposeConflictResolutions(store, plan, context, propose),
    apply: options => applyMergePlan(store, options),
  }
}
