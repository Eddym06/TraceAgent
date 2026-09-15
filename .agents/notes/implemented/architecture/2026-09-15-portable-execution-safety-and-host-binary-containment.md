# Agent Note: Portable execution safety and host-binary containment

Status: implemented

English | [中文](2026-09-15-portable-execution-safety-and-host-binary-containment.zh.md)

## Problem

Two gaps made multi-file work unsafe or unusable.

First, `ctx.executionSafety` captured snapshots with Node's own filesystem APIs. That is only correct for the local backend: a remote or sandboxed filesystem provider lives in a different execution world, so a snapshot taken on the harness host can describe a different file than the one the operation edited, and a restoration can write to the wrong world or fail outright. The service also had no defined behavior for a repeated `commit()`, a `rollback()` after `commit()`, concurrent rollbacks, or a partial restoration failure, and it had no bound on how much it would capture.

Second, on Windows every host-native command failed. `ast-grep`, the packaged `ripgrep`, and `git` all aborted with `subprocess-local: Windows Job runner exited with exit code 0 before proving its managed range empty` even though the command had exited cleanly. A direct probe isolates the cause to result delivery, not execution:

```text
default  (managed) -> FAILED: Windows Job runner exited with exit code 0 before proving its managed range empty
fallback          -> exit=0 out="git version 2.50.0.windows.1"
```

## Decision

`ctx.executionSafety` owns transactions over the filesystem seam, and host-native commands select the provider's direct containment on Windows.

**Transactions run through `ctx.fs`.** `begin(targets)` takes resolved `FsTarget`s, reads each through `ctx.fs.stat`/`ctx.fs.readBytes`, and restores through `ctx.fs.writeBytes`/`ctx.fs.remove`. A transaction therefore always reads and restores the same execution world the mutations touched, and the service needs no path parsing of its own. The caller resolves and contains the paths; the service owns restoration fidelity.

**The seam gained two mutations.** `FileSystem.writeBytes(target, content, expected?, signal?, sandboxPolicy?)` writes raw bytes atomically with the same guard semantics as `writeText`, and returns `FsBytesWriteOutcome` with no text diff basis because the payload is not decoded text. `FileSystem.remove(target, expected?, signal?, sandboxPolicy?)` deletes one regular file and refuses a symbolic link, a directory, or any other non-regular entry, so a removal can never follow a link into its target. `fs-local`, `fs-sandbox`, and `fs-e2b` implement both; `fs-sandbox` fences them with the same per-call policy as `writeText`.

**Transaction state is explicit.** A transaction is `active`, `committed`, `rolled_back`, or `rollback_failed`. `commit()` returns `true` only for the call that performed it, so a second commit is a no-op the caller can detect. `rollback()` is memoized, so repeated and concurrent calls share one restoration; a committed transaction is never rolled back and reports its own terminal state. Restoration is unconditional by design — a version guard would defeat the purpose of overwriting whatever the failed operation left behind — and per-file failures are collected into `RollbackOutcome.failures` while every remaining file is still attempted. Failures are also logged, because a cleanup path must not mask the error that caused it.

**Capture is bounded.** `maxFiles`, `maxFileBytes`, and `maxTotalBytes` reject an oversized transaction before any snapshot is retained, and a target that is not a regular file is refused. `abandonedAfterMs` reports a transaction that has stayed open past the window instead of force-closing it, because rolling back another caller's in-flight operation would be worse than reporting it. Plugin disposal still restores every unfinished transaction while the filesystem provider is still mounted.

**Host-native binaries select direct containment on Windows.** `hostBinaryContainment()` in the subprocess seam returns `{ containment: 'fallback' }` on Windows and nothing elsewhere. `spawn` honors an explicit `containment: 'fallback'` directly, and the provider still emits its weaker-containment warning so a deployment can see that a command escaped the platform runner. The helper is used by `ast_search`, `tool-fs-search`'s ripgrep calls, and `execution-safety`'s Git calls — all commands whose argv the harness itself builds, never caller-supplied shell text.

**`multi_file_edit` states its result.** It resolves and contains every path through `ctx.fs` before any transaction opens, reports `{ mode, atomic, changedFiles, files: [{ path, matches, lineDelta }] }`, and surfaces a rollback failure in the thrown error alongside the original edit failure rather than hiding it. In `preview` mode it records the pre-edit observation version, because that is the version the file is left at.

## Alternatives considered

**Keep the service on Node's filesystem APIs and document it as local-only.** Rejected: the seam exists so a provider swap moves the whole product, and a safety service that silently protects a different world than the operation touched is worse than no service.

**Give the filesystem seam a general transaction or rename operation instead of `writeBytes`/`remove`.** Rejected: transactions are a consumer concern with policy (limits, states, logging), and a provider-owned transaction API would force every backend to reimplement it. Two primitive mutations keep the seam small and let `executionSafety` own the policy.

**Auto-rollback transactions that exceed `abandonedAfterMs`.** Rejected: the owning operation may still be running, and restoring under it would corrupt a correct result. Reporting is truthful; disposal remains the enforced boundary.

**Fix the Windows Job runner instead of selecting containment per command.** Preferred in principle, and still the right eventual outcome. Rejected for now because the failure is in native result delivery, reproducible across three unrelated native binaries, and not diagnosable from the parent-side TypeScript alone. A per-command selection is small, reversible, and visible in a warning, while a runner rewrite needs native-level debugging.

**Make `subprocess-local` fall back by default on Windows.** Rejected: the package deliberately has no config ("every disposition and limit arrives on the spec"), and silently weakening descendant containment for every process — including caller-supplied shell text — is a security decision that belongs to each consumer, not to a platform default.

**Restore with a version guard taken from the snapshot.** Rejected: the operation being rolled back has by definition changed the file, so the guard would reject the very restoration the caller asked for.

## Consequences

A rollback now reports what it could not restore instead of throwing away that fact, and a caller can distinguish "nothing to restore" from "restored" from "restoration failed". `multi_file_edit` leaves the working tree either fully changed or fully original, and tells the model exactly which files and how many matches each edit touched.

The cost is a weaker containment guarantee for three host-native commands on Windows: their descendants are not owned by a Job object, so an escaping process is not guaranteed to be terminated. The warning is emitted once per service lifetime, and the helper is deliberately narrow — a command whose argv comes from the model or the user must not adopt it.

The filesystem seam grew two abstract methods, so every provider and every test double must implement them; a new provider that omits them fails to compile rather than failing at runtime.

## Testing

`packages/guard/execution-safety/tests/execution-safety.spec.ts` covers restoration of text and binary content, removal of files created after the snapshot, an already-absent creation counted as unchanged, a non-regular target refused before capture, the file and byte limits, de-duplication, commit-once, rollback-after-commit, shared concurrent rollback, and disposal cleanup. `packages/fs/tool-multi-file-edit/tests/tool.spec.ts` covers atomic apply, rollback on a later failure, preview leaving files untouched, `replace_all` counting, workspace containment, absent and duplicate paths, and the pure argument helpers. `packages/fs/tool-ast-grep/tests/tool.spec.ts` covers stream parsing (including the zero-based coordinates ast-grep emits), capping, rendering, workspace containment, absent paths, and a real search that ignores the same text inside a comment.

## Deferred

`write`, `edit`, and `str_replace_editor` still mutate without opening a transaction, so their guarantees remain weaker than `multi_file_edit`'s. The post-edit validation pipeline (diagnostics, typecheck, tests before `commit()`) is unbuilt. `ast_replace` and the LSP diagnostics/document-symbol operations are unbuilt. The Windows Job runner's native result delivery remains unrepaired.
