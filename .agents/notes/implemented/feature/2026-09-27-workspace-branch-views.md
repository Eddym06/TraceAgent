# Agent Note: Workspace branch views

Status: implemented

## Problem

An isolated chat branch needs a physical workspace that can change independently while the session header retains the selected logical `cwd`. Git remains unchanged; branches are represented by directories under a host-supplied `viewsRoot`.

## Decision

`@eddym06/traceagent-workspace-branch-view` creates a durable directory at `viewsRoot/<branchId>/workspace` and records its branch ID, session ID, logical root, and physical root in `view.json`. Initial copies omit `.git`, `.hg`, `.svn`, and `node_modules`, preserve contained symlinks without following them, rebase absolute links into the physical branch, reject links that escape the root and reject special entries, then publish from a staging directory. A view created from a checkpoint restores that manifest into an empty staging root through the checkpoint store. `drop()` removes the branch directory, releases that branch's retained manifests, and runs GC; it does not touch session logs.

The registry is optional in Cordis. The host exposes it as `workspaceBranchViews`. Its `drop(branchId)` removes that branch's physical view, releases its retained manifests, and runs blob GC. This is implemented and tested; it is not a permanent Session deletion API, and TraceAgent currently has no user-facing permanent Session deletion operation to invoke it automatically. When the registry is present:

- `workspaceFiles` resolves the session lookup to `physicalRoot`; `workspaceGit` already shares that same lookup and therefore runs Git against the isolated view.
- Filesystem tools resolve relative paths and sandbox roots against the physical branch root.
- Bash and PowerShell tools pass the physical root as the request `workdir`; their local executors forward it through `SubprocessSpawnSpec.cwd`.
- `fs-local`, both shell executors, and `subprocess-local` already accept an explicit per-operation `cwd`/`workdir`; their deployment-wide config remains only the fallback.

The logical root remains in durable session metadata and is checked against the registry record before a tool uses a branch view. The mapping currently uses the session ID as the branch ID, which is the convention the resubmission phase will use.

## Consequences

A session branch is a real directory the tools write to, while the session header keeps the logical `cwd` the user chose. File, Git, bash and PowerShell operations all resolve through the registry, so they agree on one physical root. Dropping a branch releases its retained manifests and garbage-collects unreferenced blobs without touching session logs.

## Alternatives considered

**Run Git worktrees for branches.** Rejected: a worktree changes the user's repository state and its metadata, while these branches must stay invisible to Git.

**Copy per operation instead of per branch.** Rejected: every tool call would pay a copy, and edits would still need a place to live.

## Measurement

On Windows, Node v24.21.0, a synthetic workspace with 500 small files:

- First branch view creation: 450.47 ms.
- Branch A wrote `A` and branch B wrote `B` to the same relative file; each read its own value.
- The original workspace retained its initial content.

Reproduce with `node scripts/benchmark-branch-view.mjs`; the script uses a temporary directory and removes it when complete.

## Verification

- TypeScript builds passed for the branch-view package, workspace-files API, filesystem tool, bash tool, and PowerShell tool.
- Branch-view: 9 tests, 100% statements (133/133), branches (82/82), functions (16/16), lines (118/118).
- Workspace-files API: 153 tests, 100% statements (352/352), branches (155/155), functions (75/75), lines (311/311).
- Filesystem tool: 216 tests, 100% statements (393/393), branches (351/351), functions (85/85), lines (342/342).
- PowerShell tool: 62 tests, 100% statements (129/129), branches (147/147), functions (21/21), lines (117/117).
- `oxlint` passed on the changed source, tests, and benchmark. The bash tool suite is not run on Windows because it requires a POSIX shell; its branch-root case is included for Linux test lanes.

## Lifecycle decision and limits

Archived branches retain their checkpoints indefinitely. The registry's `drop()` operation is the permanent branch cleanup primitive; it removes the physical view and releases the branch's manifests, and a later `gc()` collects blobs with no remaining references. The current app has no permanent Session deletion command to invoke it, so automatic cleanup on Session deletion remains unwired. Initial copying assumes the source workspace is idle; the mutation lease fences writes during checkpointed turns.

The final rewind audit also checks symlink targets. It refuses to create a rewindable branch from a workspace containing a symlink that resolves outside the workspace. A symlink created later in a physical branch invalidates the active turn before its end event; an already-present escaping link makes future turns non-rewindable. Links inside the root are retained, with absolute targets rebased to the branch copy. A regular file named `node_modules` is captured normally; only a directory with that name is treated as excluded.

Final local audit: the branch-view test file passes 14 tests. Branch copy and symlink policy pass per-file coverage at 127/127 statements, 85/85 branches, 15/15 functions, and 111/111 lines; excluded-dependency detection passes at 6/6 statements, 11/11 branches, 1/1 function, and 5/5 lines.
