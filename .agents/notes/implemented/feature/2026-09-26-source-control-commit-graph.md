# Agent Note: Source Control commit graph

Status: implemented

## Problem

Source Control lists working-tree changes but provides no visual commit history. Large file lists also occupy the whole panel, hiding any history placed below them.

## Decision

The workspace Git service supplies topological history pages containing full commit IDs and their parents, plus a read-only commit-details query. The client assigns pending parent IDs to stable lanes and draws actual branch and merge connections. Hover identifies a commit; selection displays its full message and changed paths. Merge file lists compare against the first parent. All history operations retain the existing Session workspace lookup and subprocess limits.

Each staged/unstaged list has an eight-row viewport and mounts at most twelve file rows, with scroll spacers for the remaining entries. The selected working-tree diff renders outside that fixed-height list. A separator folds the changes area above the graph, and the message box reports changed/staged counts. Existing staging, discard confirmation, commit, and sync callbacks remain connected to the Remote.

When the selected workspace sits outside Git, the Host scans at most 512 directories below it by default, skipping dependency and build folders. It selects a nested repository only when exactly one is found. Paths from a nested repository are prefixed back to the selected workspace; paths from a repository ancestor are limited to the selected subdirectory. Ambiguous or over-limit scans return an error instead of choosing silently. Concurrent status, branch, and history reads from the same tab share one detection pass.

## Alternatives considered

**Draw sample commits or infer edges from timestamps.** This loses merge ancestry and can misrepresent the repository.

**Render every changed file inside one panel scroller.** This hides history beneath thousands of paths and creates unnecessary DOM work.

**Put expanded diffs inside virtualized rows.** Variable heights require a second measurement system. A separate diff inspector keeps scroll offsets predictable.

## Consequences

History is paginated at fifty entries by default and refreshes from offset zero after workspace updates. Offset pages represent live refs; branch rewrites can require refresh. Entry caps mark incomplete file lists, and byte caps reject incomplete history/details. Request generations protect current selections from older responses. The graph supports inspection, not checkout, reset, rebase, or arbitrary commit comparison.

## Testing

Real temporary repositories cover branches, merges, detached HEAD, root commits, full messages, and pagination. DOM tests cover five thousand changed paths, staging the last scrolled file, folding, details, and stale responses. An assembled client test boots the real Loader roster and exercises the new methods through the generated Remote registry. Host and client builds validate published artifacts.
