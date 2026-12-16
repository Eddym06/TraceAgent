---
description: "Checkpoint-backed three-way workspace merging for TraceAgent: plan the merge of three checkpoint manifests, ask the agent for conflict text, and apply only the conflicts a user approved."
kind: "package-reference"
---

# @eddym06/traceagent-workspace-merge

## Summary

Use `workspace-merge` to combine a workspace branch checkpoint back into its destination without a Git worktree. Given the base, destination, and incoming manifests it plans what applies cleanly, what needs a text merge, and what conflicts; the agent may then propose text for each conflict, and an apply step writes only the entries and the explicitly approved conflict text into the destination while recording a new checkpoint manifest.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount nothing: this is a library with no Cordis plugin. A host that owns a checkpoint store builds a merger once and drives the three steps.

```ts
import { createWorkspaceMerger } from '@eddym06/traceagent-workspace-merge'
import type { ApprovedConflict, ConflictProposalRequest, MergeStore } from '@eddym06/traceagent-workspace-merge'

// What the host already holds: its store, the three checkpoints, and the destination branch.
declare const store: MergeStore
declare const baseManifestId: string, destManifestId: string, incomingManifestId: string
declare const destPhysicalRoot: string, branchId: string, sessionId: string
declare const context: string
declare const approvedConflicts: readonly ApprovedConflict[]
declare function askTheAgent(request: ConflictProposalRequest): Promise<string>

const merger = createWorkspaceMerger(store)
const plan = await merger.plan({ baseManifestId, destManifestId, incomingManifestId })
const proposals = await merger.propose(plan, context, askTheAgent)
const { resultManifestId } = await merger.apply({ plan, destPhysicalRoot, branchId, sessionId, approvedConflicts })
```

### When to choose it

Choose it when a session must land a branch's file changes into a workspace that may have moved on since the checkpoint. [workspace-branch-view](../workspace-branch-view/README.md) owns the branch and tree projections; this package owns only the three-way decision and the write.

### Minimal configuration

There is no configuration: `createWorkspaceMerger` takes a `MergeStore`, which is a `CheckpointStore`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`buildMergePlan` compares the three manifests and sorts paths into `autoApply` (take incoming, merge, or delete), `textMerge` (a computed merged text), and `conflicts` with a reason: `text-overlap`, `binary`, `delete-vs-edit`, `both-added`, or `kind-conflict`.

`proposeConflictResolutions` calls the caller's callback once per conflict with the base, destination, and incoming text plus a context string, and returns proposals. A proposal is only a suggestion: `applyMergePlan` refuses to write conflict text that is not in `approvedConflicts`, so a user decision always sits between a proposal and the disk.

`applyMergePlan` validates every target path, creates parents, applies the auto entries, writes the approved conflict text, and records the result as a new manifest. It throws `MergeConflictError` while conflicts remain unapproved and `MergeStaleDestinationError` when the destination manifest changed since the plan, carrying the refreshed plan for review.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [workspace-checkpoint-store](../workspace-checkpoint-store/README.md) — the manifests and blob store this merge reads and writes.
- [workspace-branch-view](../workspace-branch-view/README.md) — branch creation and tree materialisation.
- [session-controller](../../api/session-controller/README.md) — the Remote commands that drive a merge from the Web client.

## Model Experience

None, as the package exposes library functions the session controller calls and registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- Binary, type-changing, and delete-versus-edit cases are always conflicts; there is no automatic resolution for them.
- Conflict proposals never apply on their own, so a caller that does not collect user approvals cannot finish a merge with conflicts.
- The plan is bound to the destination manifest it was built from; a later destination change forces a refresh before applying.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No companion is published because the package owns no independent runtime observation: its inputs are three immutable manifests and its output is a plan or a manifest id, and the package's specs drive both through a real checkpoint store.

</details>
