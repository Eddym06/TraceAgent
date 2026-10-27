# Agent Note: The undo plan carries the line counts it describes

Status: implemented

## Problem

The review that opens after a turn could name the files an undo would touch but not how much of each changed, so the "files changed" summary showed paths and a badge with no sizes. The numbers existed in two disconnected places: `workspace-checkpoint-store` computed per-file `linesAdded`/`linesRemoved` from two manifests, and the undo engine held both sides of every planned path — the journal's prior bytes and the file as it is now — but reported only `{path, action}`.

## Decision

The dry run measures the change it is about to reverse and states it:

- `UndoRestoredFile` gains optional `linesAdded` and `linesRemoved`; `UndoTurnsReport` gains optional `totalLinesAdded` and `totalLinesRemoved`. Both are additive, so a stored `undo.json`, an earlier client, and the session format are untouched.
- The counting reuses `countChangedLines`, newly exported from `workspace-checkpoint-store` and now backing that package's own `diffManifests` too — one algorithm, not two. It answers `undefined` for a binary or oversized side, so a caller never reports a measurement that was not made.
- A path the turns created reports only `linesAdded`; a path they deleted reports only `linesRemoved`; anything else reports both. A measured zero stays a zero.
- Counts are measured **only for `dryRun`**. The apply path already reads every path it writes, and adding one prior-blob read per path inside the atomic write sequence is work no caller asked for; the dialog always dry-runs before it applies, so the numbers it renders come from the plan.
- The pair itself moved into one component, `ChangeCounts` in `@eddym06/traceagent-client-ui-primitives`, used by the checkpoint card, the undo dialog's file rows and its total. The component owns which side shows, their order, the single separating space, the `role="img"` name composed from the parts that exist, and the success/error colours; each caller supplies the two localized sentences, because the primitive carries no copy of its own.

## Alternatives considered

**Compute counts in the client from the file list the dialog already has.** The client holds paths and actions only; the bytes live on the Host, and a second read per path over the wire would cost more than the plan read it avoids.

**Report counts on the apply path too.** Rejected for now: it doubles the prior-blob reads of the atomic write sequence to describe something the dialog already read from the plan.

**Keep the pair duplicated in each surface.** Three copies of the same three rules is how the checkpoint card came to print `+3 −0` for an added file in the first place.

## Consequences

The dialog and the checkpoint card show the same `+N −M` vocabulary, in both locales, with an accessible name. `packages/session/session-checkpoint-policy` covers the measured plan (counts per file and totals), `workspace-checkpoint-store` covers the counting helper's absent, identical, binary and oversized sides, `ui-primitives` covers the component's five shapes, and the dialog covers a plan with counts plus the unchanged plan without them.

Manual check, after `pnpm run build`: open a session that ran an in-place turn over a multi-line file, click Undo, and read the per-file counts and the turn total in the dialog heading; a binary file in the same turn shows no figures.

### Estado y siguiente paso

Fase B is complete on the Host and in the review surfaces. Fase A (the Files pane without Git) and Fase D (immutable checkpoints) are not started; their designs stand as specified in the task and in the Fase A/B notes committed before this one. The Files-pane badge counts from Fase B part 4 depend on Fase A's session source, so they land with it.
