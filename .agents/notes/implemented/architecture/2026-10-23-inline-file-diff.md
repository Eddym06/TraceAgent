# Agent Note: inline per-file diffs in the Files pane

Status: implemented

## Problem

The Files pane marked a changed file with a status letter, but the letter did nothing. To read the change, a person had to leave the tree for the Source Control panel or open the file and compare it by eye. The Source Control panel already renders a file's unified patch, so a second patch parser and renderer in the tree would drift from it.

## Decision

The changed-file badge is the diff control, and the patch opens below the tree in the same pane.

- **The existing `workspaceGit.diff` read supplies the patch.** `FilesTreeRemote` adds the `diff` method next to `status`, `createGitDiff` binds it, and `FilesInjected.loadDiff` passes the tab, workspace-relative path, and record signal to the face. No Host or session-log change is needed.
- **The face owns the in-flight read.** A per-tab, per-path generation retires an older read of the same file; an aborted record drops its generations and writes nothing. A settlement for a path the reader left, or for a panel that has closed, is ignored by the store action rather than replacing the visible file.
- **The store holds the panel's path, busy flag, and settled result.** `diffOpened` replaces any other file at once, `diffLoaded` and `diffFailed` write only for the path currently open, and `diffClosed` clears the panel. `gitLoaded` clears the panel when the refreshed overlay no longer marks that path changed, so a reverted file cannot leave a stale patch on screen.
- **The file row has two controls.** The name is a button that still opens the file; the badge is a sibling button that toggles the diff, reports `aria-pressed`, and names the relative path in its localized show/hide label. The badge cannot stay inside the file button because a button cannot contain another button. Directory badges stay inert because a directory has no patch. Clicking the open file row never loads a diff, and clicking the badge never opens the file.
- **The panel sits below the tree, not inside its scroller.** A `data-files-diff` section shows the workspace-relative path and a close control, then the shared diff renderer. The tree keeps its flex height and shrinks while the panel is open; the panel caps its own height and scrolls the patch.
- **Both panes render one patch component.** `DiffView.tsx` and `DiffView.module.css` now own patch classification, the loading, failed, binary, empty, and text states, and the per-line colours. `GitPanel` imports it with a frame class for its row inset; the Files panel imports it with its own bottom margin and height cap. The `data-git-diff` and `data-diff-line` markup stays stable for both suites.
- **The panel opens in place.** Its state lives in the tab store, so a pulse or status refresh does not close it, and a remount keeps the same file selected. The badge's pressed state follows the store's path, not local component state.
- **Copy is locale-owned.** `git.diff.showFor` and `git.diff.hideFor` exist in both the English and Spanish dictionaries; the panel reuses the existing loading, failed, binary, empty, and truncated strings.

The change is presentation-only: no prompt, tool schema, model-visible input, or session event changes.

## Alternatives considered

- **Send the reader to the Source Control panel's diff.** Rejected: it loses the tree's context, switches tabs for a one-file check, and still leaves the badge looking actionable while doing nothing in place.
- **Put the badge button inside the existing row button.** Rejected: nested interactive controls are invalid HTML and produce ambiguous keyboard and click behavior. A wrapper with separate open and diff buttons keeps both gestures explicit.
- **Make the whole file row toggle the diff.** Rejected: the row's established gesture opens the file, and changing it would make the primary navigation action depend on whether the file happens to be changed.
- **Keep the diff in component-local state.** Rejected: the panel must survive the body's row re-renders and remounts, and the store is the declared channel for shared viewing state. Local state would also need its own stale-read guard beside the store's.
- **Cache every loaded patch by path.** Rejected: a cached patch goes stale as soon as the file changes, and there is no invalidation signal richer than the Git status the store already receives. One open patch is the current need.
- **Add a new Host diff endpoint or a session event.** Rejected: `workspaceGit.diff` already returns the exact wire value and the tree only displays it. A session event would imply model-visible state that does not exist.
- **Copy the patch renderer into the Files package.** Rejected: two classifiers and two sets of line colours drift, and the shared renderer already has the loading, binary, empty, failed, and truncation states.

## Consequences

- A status refresh that still marks the open path changed keeps the existing patch. The panel does not stream edits or re-read on every pulse; a reader who wants the newest bytes closes and opens the badge again. A refresh that removes the path closes the panel.
- The panel closes when the reader selects another changed file's badge and reopens with a loading state; a retired read cannot overwrite the newer file.
- The badge is now in the tab order. Its accessible name includes the workspace-relative path, and the close control has the same hide label.
- The Source Control panel and the Files panel share one patch renderer, so a future change to line classification or the diff states lands in both surfaces.
- Verification: `packages/client/ui-sidebar-files/tests/files-body.client.spec.tsx` covers opening, closing, switching, failure, and clearing after a status refresh; `tests/face.client.spec.ts` covers the diff adapter, loading and failure writes, latest-read wins, and abort; `tests/store.client.spec.ts` covers the panel actions and stale-path writes; `tests/git-panel.client.spec.tsx` keeps the shared renderer's classification and states pinned. `DiffView.tsx`, `FilesBody.tsx`, `face.ts`, and `store.ts` stay at the per-file 100% coverage gate.
