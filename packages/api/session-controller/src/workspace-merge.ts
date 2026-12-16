/** Session-scoped merge operations between an explicitly rewound child and its parent. */
import { canonicalPath } from '@eddym06/traceagent-sandbox'
import type { BranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import type { CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import {
  createWorkspaceMerger,
  type ApprovedConflict, type ConflictProposal, type ConflictProposalRequest, type MergePlan,
} from '@eddym06/traceagent-workspace-merge'

/** Services a session workspace merge uses: the checkpoint store, branch views and the proposer. */
export interface SessionMergeServices {
  store: CheckpointStore
  views: BranchViewRegistry
  parentOf(childSessionId: string): Promise<string | undefined>
  propose(request: ConflictProposalRequest): Promise<string>
}

/** Merge plan for a child session, with the parent it merges into. */
export interface SessionMergePreview {
  parentSessionId: string
  plan: MergePlan
}

/** One merge flow; all roots and ancestry are resolved on the host, never supplied by the client. */
export class SessionWorkspaceMerger {
  constructor(private readonly services: SessionMergeServices) {}

  private async lineage(childSessionId: string) {
    const parentSessionId = await this.services.parentOf(childSessionId)
    if (parentSessionId === undefined) throw new Error('session has no parent to merge into')
    const [child, parent] = await Promise.all([
      this.services.views.get(childSessionId), this.services.views.get(parentSessionId),
    ])
    if (child?.baseManifestId === undefined || parent === undefined) {
      throw new Error('session has no rewindable branch to merge')
    }
    if (child.logicalRoot !== parent.logicalRoot || child.sessionId !== childSessionId || parent.sessionId !== parentSessionId) {
      throw new Error('workspace merge branch lineage does not match')
    }
    return { parentSessionId, child, parent }
  }

  private async verified(childSessionId: string, plan: MergePlan) {
    const lineage = await this.lineage(childSessionId)
    if (plan.baseManifestId !== lineage.child.baseManifestId) throw new Error('workspace merge base checkpoint changed')
    const [base, dest, incoming] = await Promise.all([
      this.services.store.get(plan.baseManifestId),
      this.services.store.get(plan.destManifestId),
      this.services.store.get(plan.incomingManifestId),
    ])
    if (base.branchId !== lineage.parentSessionId || dest.branchId !== lineage.parentSessionId
      || incoming.branchId !== childSessionId
      || [base, dest, incoming].some(manifest => manifest.roots.length !== 1
        || canonicalPath(manifest.roots[0]?.root ?? '') !== canonicalPath(lineage.parent.physicalRoot))) {
      throw new Error('workspace merge plan does not belong to this branch pair')
    }
    return lineage
  }

  /**
   * Plan the merge of a child session's workspace into its parent's.
   * @param childSessionId - session whose workspace is merged.
   * @returns resolves with the plan and the parent session id.
   */
  async preview(childSessionId: string): Promise<SessionMergePreview> {
    const { parentSessionId, child, parent } = await this.lineage(childSessionId)
    const dest = await this.services.store.capture({
      roots: [parent.physicalRoot], branchId: parentSessionId, sessionId: parentSessionId,
    })
    let incomingId: string | undefined
    try {
      const incoming = await this.services.store.captureMapped({
        sourceRoot: child.physicalRoot, manifestRoot: parent.physicalRoot,
        branchId: childSessionId, sessionId: childSessionId,
      })
      incomingId = incoming.id
      const plan = await createWorkspaceMerger(this.services.store).plan({
        baseManifestId: child.baseManifestId as string,
        destManifestId: dest.id, incomingManifestId: incoming.id,
      })
      return { parentSessionId, plan }
    } catch (error) {
      await this.services.store.release(dest.id)
      if (incomingId !== undefined) await this.services.store.release(incomingId)
      throw error
    }
  }

  /**
   * Propose resolutions for a verified plan's conflicts.
   * @param childSessionId - session whose workspace is merged.
   * @param plan - plan from preview.
   * @param context - what the user and agent were doing, for the proposer.
   * @returns resolves with one proposal per conflict.
   */
  async propose(childSessionId: string, plan: MergePlan, context: string): Promise<ConflictProposal[]> {
    await this.verified(childSessionId, plan)
    return await createWorkspaceMerger(this.services.store).propose(plan, context, request => this.services.propose(request))
  }

  /**
   * Apply a verified plan to the parent workspace with the approved conflict resolutions.
   * @param childSessionId - session whose workspace is merged.
   * @param plan - plan from preview.
   * @param approvedConflicts - conflict resolutions the user approved.
   * @returns resolves with the parent's new manifest id.
   */
  async apply(
    childSessionId: string, plan: MergePlan, approvedConflicts: readonly ApprovedConflict[],
  ): Promise<{ resultManifestId: string }> {
    const { parent } = await this.verified(childSessionId, plan)
    return await createWorkspaceMerger(this.services.store).apply({
      plan, destPhysicalRoot: parent.physicalRoot, branchId: parent.branchId,
      sessionId: parent.sessionId, approvedConflicts,
    })
  }
}
