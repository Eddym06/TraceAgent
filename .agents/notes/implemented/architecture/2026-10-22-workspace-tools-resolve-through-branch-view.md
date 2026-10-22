# Agent Note: Workspace-bounding tools resolve their root through the branch view

Status: implemented

## Problem

`multi_file_edit`, `checkpoint_restore`, and `ast_search`/`ast_replace` took the session's logical cwd (`exec.agent.session.header.cwd`) and resolved it directly through `ctx.fs`. A session running in an isolated branch view writes into a copied directory, so the logical cwd names a tree the session is not editing.

Two failures followed. In `workspace-write` the sandbox policy is confined to the view root, so a path resolved against the logical cwd fell outside the confinement and was denied. Before the per-call policy landed, the same resolution wrote into the original workspace and bypassed the isolation the view exists to provide.

`tool-fs` already solved this in `sessionCwd`: it resolves the session's isolated root first and falls back to the logical cwd. The other three tools duplicated the fallback but not the view lookup.

## Decision

Both packages now consult `resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)` and resolve that root when it exists.

- **The view root replaces the logical cwd as the resolution base, not as a second candidate.** Every model-supplied path resolves against one root, so containment and the sandbox policy see the same directory.
- **No session id means no view lookup.** The registry is keyed by session, so a caller without an agent keeps the previous behaviour instead of guessing.
- **The lookup is the same call `tool-pwsh` makes.** `@eddym06/traceagent-workspace-branch-view` is already the package that owns the registry and the mismatch check, so a third copy of the rule would be a fourth place to fix.

## Alternatives considered

**Import `sessionCwd` from `tool-fs`.** Rejected: it would make both tools depend on another tool package for a lookup helper, and `tool-fs` exports the helper from its own module tree rather than from a seam.

**Copy the `tool-fs` implementation, including its `canonicalPath` handling of parent traversal.** Rejected: parent traversal only matters for observing a symlinked cwd, and these tools already reject any target outside the resolved root, so the extra canonicalization would add a sandbox dependency for no behavioural difference.

**Leave the tools on the logical cwd and let the sandbox deny the call.** Rejected: a denial is indistinguishable from a real permission problem, and the recovery the model would try — an absolute path — is also outside the view.

## Consequences

`multi_file_edit` and `checkpoint_restore` share one `workspaceTarget`/`workspaceRoot` rule inside `tool-multi-file-edit`; `ast_search` and `ast_replace` share theirs inside `tool-ast-grep`. Both packages declare `@eddym06/traceagent-workspace-branch-view` as a peer and dev dependency.

A new `branch-view.spec.ts` in each package pins the behaviour: with a view registered, the root contains a file inside the physical directory and rejects one inside the logical cwd; without a view, the logical cwd bounds the call. Both package suites pass (76 tests).
