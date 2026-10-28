# Agent Note: In-place turns keep a per-turn change journal and undo it

Status: implemented

## Problem

A session that runs in place has no isolated copy to rewind. The policy decides in-place work by measuring the workspace (`isolation.mode: auto` past 256 MiB or 20,000 files), which is exactly the workspace where copying before the first request is unaffordable. Until now the turn was only marked not rewindable: a user whose agent edited the real tree had no way back, and the chat could only say the work was permanent.

Restoring the whole workspace is not an option either. A 34 GB folder has no earlier copy to restore from, and the user's own edits live in the same tree.

## Decision

Every in-place turn records the prior state of each file a tool mutates, and a separate undo restores exactly those files.

### One journal turn per session turn

`packages/session/workspace-change-journal` owns the format. `begin(sessionId, turn, root)` opens `turns/<n>.json`; `capture(path, prior)` records the first prior state of a path, deduplicating the content in `blobs/<sha256>`; `seal({ read })` records each path's after hash. The after hash is what makes a later conflict detectable: a path whose current content differs from the sealed hash was changed outside the turn, and a path whose `beforeHash` of a later turn disagrees with the earlier `afterHash` was changed between two selected turns.

`packages/session/session-checkpoint-policy` supplies the attribution. A tool execution is registered as the mutation actor (`registerActor`), so `fs/before-mutate` can name the session and the open turn. The turn opens on `agent/workspace-checkpoint` and seals on `agent/turn-ending`; its state is logged as `turn/start` data `undo`, so the transcript can say what is restorable before anyone tries.

### Capturing the journal's own writes

An undo writes through the same filesystem seam that journals mutations. Without a guard, restoring a turn would journal the restore into the newest turn and report it as partial coverage. `runWithSuppressedFsMutations` marks the restoring work, and `capture` returns immediately inside it. Suppression is scoped to the restoring callback, not to the session, so an unrelated tool running concurrently is still captured.

### Undo semantics

`undo({ sessionId, fromTurn })` selects `fromTurn` and every later recorded turn, plans each path from its oldest prior state inside that range to its newest after state, and applies the plan under a version guard.

- `fromTurn` is a suffix, not a single turn: undoing turn 3 of 1–5 leaves 1–2 applied, because everything after it depends on it.
- `dryRun` reports the same plan without writing, so a client can show what would change.
- `force` restores over a path the user changed after the turn. It does not override a symlink, a non-file, a file past the size cap, or a path whose prior bytes were never stored: those are decisions about *what* to write, not about preferring one version.
- `partial` changes what a conflict costs. Without it the restore is all-or-nothing: any conflicted path (found while planning or while writing) leaves every path untouched and leaves the turns restorable, so the request can be retried after the user decides. With it, the paths without conflicts are restored, the conflicted ones are reported, and the turns are consumed with `mode: 'partial'` and the conflict list, so a retry reports `already-undone` instead of rediscovering the same conflict.
- `allowLimited` decides whether a turn that hit a coverage limit may be selected at all. A turn that could not record its after state is refused either way, because its prior state cannot be trusted to describe the undo.

`partial` and `allowLimited` answer different questions and are independent: accepting a limited turn says nothing about tolerating a conflict, and vice versa.

A turn the user already undid keeps its `undone` marker. A range that mixes undone turns with restorable ones is refused (`undone-in-range`) rather than silently skipping half the request.

### Retrying the paths a partial undo left behind

`partial` consumes the turns, so the conflicted paths would otherwise stop being restorable once the user fixes them. `retryConflicts` is the second half of that decision: it selects turns already marked `mode: 'partial'`, plans only the paths the marker lists, and applies the same judgement, version guard, and rollback rules. When none of those paths conflicts the marker is rewritten as `mode: 'all'`, so the turn stops claiming an incomplete restore; when some still do, the marker keeps the remaining paths. A range that no partial undo consumed is refused with `not-partial`, and a retry without `partial` is still all-or-nothing.

### Interrupted turns

A process killed mid-turn leaves a record nothing will seal, and a plain undo could only report `turn-open` forever. Startup now sweeps the journal once and adds the `interrupted` limit to every unsealed turn that lacks it (`sweepInterrupted`, idempotent, skipping sealed and corrupt records). An undo whose range includes one reports `turn-interrupted` and accepts it only with `allowLimited`. Because the turn never sealed there is no after hash to compare against, so restoring it also needs `force` or `partial`; the record can still be marked undone, since nobody else will ever seal it.

### All-or-nothing and the recovery plan

Before the first restoring write, the engine stores the current bytes of every path it is about to touch and publishes `undo.json` atomically (temporary file, fsync, rename, directory sync). A conflict during the write phase aborts the loop, rolls back every applied path in reverse order from that record, and deletes the plan; the turns keep their undone marker absent. If a rollback also fails, the error names the failed paths (`UndoApplyError.failed`, `rollbackFailed`), the plan stays on disk, and the workspace is left for the next process to repair.

### Crash recovery

Startup (and an explicit `retryRecovery`) resumes a leftover plan: each path that already matches its target is skipped, each path that still matches the recorded current bytes is restored, and anything else is reported as a conflict instead of being overwritten. A plan whose recorded root disagrees with the journal is discarded, so a journal directory copied to another machine cannot restore into the wrong tree. Turns are then marked undone and the plan deleted.

### The undo lock and turn opening

An undo and a turn opening its journal must not interleave: a turn captures the prior state of what it mutates, so it must not open between an undo's plan and its writes.

The first handoff was `open()` awaiting an in-flight undo through `whenIdle`. That wait resolved before the journal handle was registered, so a new undo could start in the gap between the two and restore files for a turn nothing could see yet.

The lock now transfers ownership synchronously. `claimTurn(sessionId)` waits for the current holder, and a release hands the lock to the next waiter inside the same call, leaving no instant in which the lock is free between two holders. `open()` claims before its first `await` of the journal write and releases only after registering the handle, so an undo that arrives while a turn is opening is refused with `undo-in-progress` instead of racing it. A second undo is refused rather than queued, because a duplicate request is a caller error, not work to serialize.

### Limits stated as limits

A turn records the mutations it could not cover instead of pretending they did not happen:

- Shell commands, subprocesses, external MCP servers, and subagent work do not pass through the filesystem seam and are not captured. A mutation observed without an owning open turn marks the open turns `partial` with `unattributed-mutation`. That rule is deliberately conservative for the user's own editor saves during a turn: the restore may be incomplete, so the turn says so instead of promising a full undo.
- A tool that may write outside the seam marks its turn before it runs, so a failing tool cannot hide the gap. `untracked-tools.ts` classifies every registered tool as `fs-tracked`, `read-only`, or one of `shell-not-tracked`, `code-exec-not-tracked`, `mcp-not-tracked`, `subagent-not-tracked`, and `tool-not-tracked`; the turn records the names in `untrackedTools` (at most 20), its logged `undo` state carries them, and an undo report repeats them in `untracked`. The default table is checked against the generated tool catalog, so a newly registered tool fails the suite until it is classified, and an unlisted name counts as `tool-not-tracked` rather than as tracked.
- Only regular files are journaled; directory creation and recursive removal are outside the format.
- Files past `maxFileBytes` (32 MiB), turns past `maxFilesPerTurn` (2000), and sessions past `maxBytesPerSession` (1 GiB) record `change-journal-limit` and let the mutation proceed.
- Permission bits are recorded but not restored: the filesystem seam exposes no `chmod`, so a report always says `modeRestored: false` rather than claiming a mode it did not set.

## Alternatives considered

**Snapshot the whole workspace for in-place sessions.** Rejected: the in-place decision exists because the workspace is too large to copy, so a snapshot would reintroduce the cost the decision avoided.

**Let the model undo by re-running the inverse edits.** Rejected: the model would have to reconstruct prior content it never saw, and a wrong reconstruction is written silently.

**Journal every file a turn reads.** Rejected: capture happens at the mutation boundary, and a read does not need restoring.

**Write the restore without a version guard.** Rejected: a user edit between the plan and the write would be overwritten with no report. The guard turns that race into a conflict.

**Keep a per-path undo log instead of content-addressed blobs.** Rejected: the same prior content is usually captured by several turns, and blobs deduplicate it once per session.

**Offer `partial` as the only conflict policy.** Rejected: silently restoring some paths teaches the user that undo is unreliable. All-or-nothing is the default, and a caller that prefers a partial restore says so.

**Queue a second undo behind the first instead of refusing it.** Rejected: a queued duplicate would run against a journal the first request just changed, and its report would describe work the caller did not ask for twice.

## Consequences

Undo exists only for sessions the policy journals; a deployment that disables `changeJournal` keeps the earlier "not rewindable" behavior.

The journal costs one read of each mutated file before the mutation and one hash per journaled path at seal time. It never walks the workspace, so its cost follows the files the turn actually touched.

A restored file is written with its exact prior bytes, and the turn is consumed. Undoing the same range twice reports `already-undone`; undoing a later turn afterwards restores the state that turn started from.

The remaining gap is coverage, not restoration: a shell command that edits files leaves those files out of the journal, so an undo after such a turn restores what was captured and leaves the rest, reporting the turn as limited (`turn-partial`) unless `allowLimited` is set.

Tests cover the format (records, blobs, limits, corrupt and open turns), the engine (suffix selection, dry runs, force, chain and write-phase conflicts, rollback accounting, crash recovery, the lock handoff), and the plugin integration (in-place turn state, suppression during recovery, and a real child process killed mid-restore).
