---
description: "Workspace-scoped Git status, source control operations, and paginated commit history for TraceAgent."
kind: "package-reference"
---

# @eddym06/traceagent-api-workspace-git

English | [Español](README.es.md)

## Summary

Workspace Git powers TraceAgent's file colours and Source Control panel. It reads status, diffs, branches, and commit history, and performs explicit stage, unstage, discard, commit, pull, and push requests. Every operation uses the Session workspace resolved by the shared workspaceFileScope lookup and runs Git through the Host subprocess service. History and commit details only read the repository.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the `workspaceGit` service in the host composition (the web-app bundle does) and reach it from the browser through the [Remote assembly](../remotes/README.md) as `ctx.remote.workspaceGit`. The Files and Source Control tabs ([`@eddym06/traceagent-client-ui-sidebar-files`](../../client/ui-sidebar-files/README.md)) are its consumers: Files paints Git status beside paths, while Source Control reads history and provides staging, discard confirmation, commit, pull, and push.

- `status(session)` → `{ available, root?, entries, truncated }`, each entry `{ path, kind, staged, index, worktree, from? }` with `path` workspace-relative and `/`-joined.
- `diff(session, path)` → `{ available, path, kind, patch, added, removed, truncated }`, where `kind` is `text`, `binary`, `added` (untracked or new), or `unchanged`.

- `history(session, offset)` → `{ available, entries, nextOffset? }`: all local refs in topological order, 50 commits per page by default (`historyPageSize`, range 1–500). Each entry carries its full ID, parents, author, email, ISO date, refs, and subject. An unborn repository returns an empty history.
- `commitDetails(session, hash)` → `{ hash, message, files, truncated }`: full message and changed paths relative to the first parent, or all files for a root commit. Only full hexadecimal object IDs are accepted. Renames appear as deletion/addition pairs.
- `branch`, `apply`, `commit`, and `sync` back the branch header, staging controls, commit box, and pull/push actions. Discard confirmation belongs to the client.

History and detail byte limits fail explicitly rather than returning incomplete graph records. Commit file lists use `maxEntries` and report truncation. Offset pages reflect a live repository: refresh after refs change to restart history from zero. When the selected folder is outside a repository, Git searches up to maxDiscoveryDirectories (512 by default), skipping dependency and build folders. One nested repository is selected automatically; multiple matches require opening the intended repository folder. Paths remain relative to the selected workspace.

Deployment caps (`maxEntries`, `maxStatusBytes`, `maxDiffBytes`, `historyPageSize`, `maxDiscoveryDirectories`, `graceMs`) bound status, commit details, history pages, directory discovery, and diffs.

### Safety copies of uncommitted work

Off by default. Set `backupMinutes` above 0 and every that many minutes the service snapshots each repository it has resolved for a workspace, when the working tree holds changes found nowhere else. Undo of the agent's edits does not depend on this: it runs on the checkpoint store. A snapshot is a commit under `refs/traceagent/backup/<UTC time>`, built from a scratch index: your index, branch and files are never touched, and ignored files are left out. The newest `backupsKept` (default 20) are retained, and the history the app shows leaves them out. To get work back, use ordinary Git: `git diff <ref>` to compare, or `git restore --source=<ref> -- <path>`.

<a id="understand-the-implementation"></a>
## Understand the implementation

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `WorkspaceGit`: the `workspaceGit` service and Remote namespace, `Config`, `status`, `diff`, the porcelain parser, and the `ctx.subprocess` git runner |
| [`src/types.ts`](src/types.ts) | Wire types and the `RemoteErrorDetailsMap` codes, published as `./types` for Client packages |
| [`src/remote.ts`](src/remote.ts) | Source-mode Remote contribution; published `./remote` is generated from decorated service methods |
| — | No runtime invariant companion is published; every answer is derived at call time from a fresh `git` observation of the workspace, holding no durable package-local state. |

### How it reads a repository

`resolveRepo` checks the selected Session workspace through `ctx.fs` and runs `git rev-parse --show-toplevel`. If the selection is outside Git, a bounded search below it detects one nested repository; multiple candidates ask the user to open a specific repository. `status` then parses `git status --porcelain=v1 -z --untracked-files=all`, handling the two-token records `git` emits for renames and copies. `diff` runs `git diff --no-color HEAD -- <path>`; an untracked path (which `git diff` ignores) is shown as a whole-file addition via `git diff --no-index`, and a repository with no commit yet falls through to that same untracked check.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no tool, contributes no prompt section, and appends no session event.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **Host-run git only** — the status reflects what the Host's own `git` sees; a remote-sandbox workspace the Host cannot read reports `available: false` rather than proxying `git` into that world.
- **Workspace-scoped status** — `status` runs `git status` over the selected workspace per call; a debounced refresh coalesces bursts, but there is no per-directory status query.
- **Scope is exact string equality** — the Session's `cwd` is matched against `git`'s toplevel by the shared `workspaceFileScope` lookup, without a separate path-canonicalization step; a symlinked root is a different scope.
- **Diff is against `HEAD`** — `diff` shows the working tree (staged and unstaged) against the last commit; it does not expose staged-only or arbitrary-revision diffs.
- **History is an inspector** — it does not checkout, reset, rebase, or compare arbitrary commits. Merge file lists compare against the first parent.

### Dev Note

Workspace Git operations share the Host subprocess and workspace-scope services. The browser consumes the typed `workspaceGit` Remote namespace; it does not execute Git locally.
