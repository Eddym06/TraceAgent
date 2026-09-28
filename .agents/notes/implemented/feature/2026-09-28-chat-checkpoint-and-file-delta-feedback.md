# Agent Note: Chat checkpoint and file-change feedback

Status: implemented

## Problem

The durable `turn/start` event already records whether the workspace can be rewound and the manifest that was captured, but Trajectory did not show that fact. Chat tool results also omitted a compact per-file line summary, and there was no headless API that could submit a prompt to an existing session and wait for its completed answer.

## Decision

Trajectory registers a checkpoint conversation definition and projects `checkpointManifestId`, `rewindable`, and `nonRewindableReasons` into its snapshot. Its layout renders a turn-level checkpoint row with localized state, the first recorded reason when capture is not rewindable, and up to eight manifest-id characters. The client does not query the checkpoint store, so file counts remain unavailable there.

The Host exposes `session.testPrompt` as a Typert Remote. It submits text through the ordinary queue prompt path with a fresh `rpcId`, then correlates the durable user message, assistant text, matching `turn/end`, and that turn's start checkpoint facts. The timeout defaults to 30 seconds and is bounded from 1 ms to five minutes. No separate REST endpoint or script is added; the authenticated Remote transport already supports direct, headless callers.

Filesystem mutation results persist `fileDeltas` metadata. `write` derives counts from complete before/after text, while `multi_file_edit` uses its existing line-delta helper. Chat validates the opaque metadata and renders one pill per changed file; malformed, failed, or zero-change rows are omitted. The existing tool result text remains model-facing and does not become a source for UI parsing.

## Alternatives considered

- **Read checkpoint manifests from the Trajectory client** — rejected because the client has no checkpoint-store capability and the event already contains the durable facts needed for status display.
- **Parse line counts from rendered tool text** — rejected because prose formatting is model-facing, may change independently, and is not a stable replay contract. Persisted result metadata is the UI input instead.
- **Append a user message directly to the Session log for prompt testing** — rejected because it would bypass normal Agent inbox admission and lose the exact request/turn correlation. The Remote enters through the ordinary prompt command.
- **Add another REST route and a standalone script** — deferred because this API is already directly callable through the authenticated Typert Remote transport; a second transport would duplicate request and error handling.

## Consequences

Trajectory can show workspace rewindability without loading file content or manifests. Chat gains a replayable per-file summary, with a small amount of metadata stored on mutation result events. Headless callers can exercise a live session and receive its completed assistant text and checkpoint state, but must use the existing Remote transport; callers that only support REST still need a dedicated adapter. The API intentionally returns no captured-file count.

## Verification

- The focused eight-file test run passed: 208 tests.
- TypeScript checks passed for `session-controller`, `ui-tool`, `ui-trajectory`, `tool-fs`, and `tool-multi-file-edit`.
- Tests cover line-count metadata for write create/update/no-op, metadata narrowing and rendering, Trajectory checkpoint projection/layout, and prompt-turn correlation, timeout, and disposal.
