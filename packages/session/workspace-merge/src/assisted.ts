import type { ManifestEntry } from '@eddym06/traceagent-workspace-checkpoint-store'
import { decodeText } from './diff.ts'
import type { ApprovedConflict, AutoApplyEntry, ConflictProposal, ConflictProposalRequest, MergePlan, MergeStore } from './types.ts'

async function textOf(store: MergeStore, entry: ManifestEntry | undefined): Promise<string | null> {
  if (entry === undefined) return null
  if (entry.kind !== 'file') throw new Error(`assisted resolution requires text files: ${entry.path}`)
  /* v8 ignore next -- retained file manifests are validated by the checkpoint store before proposal. */
  if (entry.hash === undefined) throw new Error(`assisted resolution requires a file hash: ${entry.path}`)
  const text = decodeText(await store.blob(entry.hash))
  if (text === null) throw new Error(`assisted resolution requires UTF-8 text: ${entry.path}`)
  return text
}

/**
 * Ask an injected TraceAgent proposer for suggestions; this never changes a plan or workspace.
 * @param store - checkpoint store to read and write.
 * @param plan - plan computed for this operation.
 * @param context - the context.
 * @param propose - the propose.
 * @returns resolves with the conflict proposal.
 */
export async function proposeConflictResolutions(
  store: MergeStore,
  plan: MergePlan,
  context: string,
  propose: (request: ConflictProposalRequest) => Promise<string>,
): Promise<ConflictProposal[]> {
  const proposals: ConflictProposal[] = []
  for (const conflict of plan.conflicts) {
    const request: ConflictProposalRequest = {
      path: conflict.path, reason: conflict.reason,
      base: await textOf(store, conflict.base),
      dest: await textOf(store, conflict.dest),
      incoming: await textOf(store, conflict.incoming), context,
    }
    proposals.push({ path: conflict.path, reason: conflict.reason, mergedText: await propose(request) })
  }
  return proposals
}

/**
 * Validate explicit approvals against the reviewed plan and convert them to staging writes.
 * @param plan - plan computed for this operation.
 * @param approvals - conflict resolutions the user approved.
 * @returns the approved writes to apply.
 */
export function approvedConflictWrites(plan: MergePlan, approvals: readonly ApprovedConflict[] | undefined): AutoApplyEntry[] {
  if (plan.conflicts.length === 0) {
    if (approvals !== undefined && approvals.length > 0) throw new Error('merge approvals have no matching conflicts')
    return []
  }
  if (approvals === undefined) return []
  const byPath = new Map<string, ApprovedConflict>()
  for (const approval of approvals) {
    if (byPath.has(approval.path)) throw new Error(`duplicate merge approval: ${approval.path}`)
    byPath.set(approval.path, approval)
  }
  if (byPath.size !== plan.conflicts.length) throw new Error('every merge conflict requires explicit approval')
  return plan.conflicts.map((conflict) => {
    const approval = byPath.get(conflict.path)
    if (approval === undefined) throw new Error(`merge conflict is not approved: ${conflict.path}`)
    if (typeof approval.mergedText !== 'string') throw new Error(`invalid merge approval: ${conflict.path}`)
    const entry = conflict.dest?.kind === 'file' ? conflict.dest : conflict.incoming
    if (entry?.kind !== 'file') throw new Error(`approved text cannot replace non-file conflict: ${conflict.path}`)
    return { path: conflict.path, action: 'merged', entry, mergedText: approval.mergedText }
  })
}
