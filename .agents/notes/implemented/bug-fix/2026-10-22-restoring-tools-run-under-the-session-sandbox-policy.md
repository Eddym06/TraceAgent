# Agent Note: Tools that restore or rewrite files run under the session's sandbox policy

Status: implemented

## Problem

`multi_file_edit`, `checkpoint_restore`, `ast_replace` and the rollback of every validated mutation (`runMutation` in `tool-fs`) called `ctx.fs.editText`, `writeBytes` and `remove` without the last argument, `sandboxPolicy`. A confining filesystem then resolves the policy itself, with no session: the deployment default mode and a root equal to the working directory of the server process. In a session with full access over a workspace outside that directory, these tools failed with `file access denied under workspace-write mode` while `write`, `edit` and `delete` worked in the same folder, and a rollback that was meant to restore a file could not, so a failed check left the change behind. The opposite also held: a read-only session inside the server root could edit through these tools.

The same defect first showed in the change-journal undo, which writes from a controller request that belongs to no session; the undo now passes its own explicit policy.

## Decision

Every mutation these tools make carries the policy of the session that called them.

- `ExecutionSafety.standingPolicy(session)` returns the standing policy for a session: the session's mode over the deployment default, rooted at the session workspace, moved to the isolated view root when one exists. It is the same resolution `write` and `edit` use, without the escalation fields. It returns `undefined` when the mounted filesystem does not confine, so a plain local filesystem behaves exactly as before.
- `ExecutionSafety.begin(targets, { signal, sandboxPolicy })` captures the policy once and uses it for the apply and for the rollback, so a transaction never writes under one policy and restores under another. The options argument is optional.
- `multi_file_edit`, the checkpoint restore, `ast_replace` (its preview applies and rolls back the same writes) and `runMutation` pass it through. `runMutation` takes it as a fifth optional parameter, and `write`, `edit`, `replace_lines` and `delete` give it their own, escalated when the call was approved.

The helper lives in `execution-safety` because the tools that need it already depend on that package; `tool-fs` keeps its own resolution, where `execution-safety` is optional, and the duplication is noted in the README.

## Alternatives considered

**Resolving the policy inside the sandboxed filesystem from the ambient context.** The filesystem cannot tell which session a call belongs to once the call leaves the tool's execution; the explicit argument is the only channel that survives.

**Widening the deployment default.** It would hide the defect by letting every call without a session write anywhere, which is the opposite of what the sandbox is for.

**Passing a fixed workspace-write policy, as the undo does.** The undo restores what a session already wrote, so a bounded explicit policy is right there; these tools run inside a session whose mode may be wider or narrower, so they use its own.

## Consequences

Under a confining filesystem, these tools now honour the session mode: read-only denies them, workspace-write limits them to the session workspace, and full access allows them, outside the server root as well.

These tools still resolve paths against the session's logical working directory, not the isolated branch view. With an active view in workspace-write mode, the policy root is the view and a path under the logical directory can be denied. Before this change such a write went through without the isolation check; resolving through the view, as `tool-fs` does, is open work.

## Verification

Tests mount the real sandboxed filesystem with the deployment default rooted at one directory and the session workspace outside it, in full access and workspace-write, for the edit, the preview, the rollback after a failed check and the checkpoint restore; a read-only session and a path outside the session root stay denied. Before the change 10 of 11, 7 of 8 and 3 of 3 of the new tests fail with `rollback could not restore`; after it all pass. The affected packages' suites, `tsc`, the dependency policy and the generated catalogs pass.
