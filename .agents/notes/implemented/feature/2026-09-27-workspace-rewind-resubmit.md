# Agent Note: Edit and resend from a workspace checkpoint

Status: implemented

## Problem

Editing a message and resending it has to continue from the workspace as that turn found it, not from the files the session has since left behind. Cutting the transcript in the tab and re-sending into the same session cannot restore those files, and it rewrites the source history with no record of what was replaced.

## Decision

The Chat resubmit action calls `sessions.fork({ sessionId, rewindTurn })`. The server reads the source session without activating its Agent, validates the selected `turn/start` checkpoint, cuts the conversation after the preceding completed turn (or to an empty seed for turn one), creates the child branch view from that manifest, then creates the child session. The client opens the child and sends the edited message only after the fork resolves. A failed fork leaves the source view and session untouched; a failed child Agent creation drops the prepared view.

The view registry now reads the manifest's captured root before remapping it to the child staging directory. This matters because turn checkpoints capture a *physical* branch root, while the session header preserves the *logical* cwd. A real file integration test confirms that after the source view changed from `before` to `after`, its child restored `before`, the source remained `after`, and the logical directory remained `before`.

User message edit and rerun controls stay visible but unavailable when the turn has no rewindable checkpoint. Their tooltip shows the recorded reason. New strings use the existing English placeholder convention in both locale dictionaries.

## Platform limit

Windows in this environment rejects user-created symlinks with `EPERM`; the test that exercises symlink media resolution is skipped there and remains enabled on systems that permit symlink creation. Ordinary file access remains tested on Windows.

## Alternatives considered

**Cut the transcript client-side and re-send into the same session.** The files the earlier turn changed stay as they are, so the resent message runs against a workspace that no longer matches the conversation it continues, and the source log loses the turns the user edited.

**Fork from the logical cwd instead of the manifest's captured root.** A turn checkpoint captures a physical branch root while the header keeps the logical cwd, so restoring into the logical path would overwrite the source's own copy — the state the user is branching away from.

## Consequences

- First-turn and middle-turn tests validate conversation cut, child view creation, and unchanged source history.
- API and branch-view suites: 39 test files, 755 passed, two symlink/FIFO tests skipped on Windows. The changed `commands.ts` and `branch-view.ts` source files have 100% statements, branches, functions, and lines (379/379, 302/302, 48/48, 339/339).
- Chat suite: 29 test files, 348 passed. The changed `apply.ts`, `MessageItem.tsx`, and `MessageIconActions.tsx` files have 100% statements, branches, functions, and lines (80/80, 18/18, 35/35, 70/70).
- TypeScript builds and targeted `oxlint` passed. `git diff --check` found no whitespace errors.
