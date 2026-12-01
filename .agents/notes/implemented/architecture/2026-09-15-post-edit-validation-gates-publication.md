# Agent Note: Post-edit validation gates publication, not the working tree

Status: implemented

## Problem

A transactional editor could restore a file whose write failed, but nothing checked whether the resulting workspace still worked. A rewrite that compiled cleanly in isolation could break a caller elsewhere, and the model learned about it only after the turn ended, by which point the change was published and the failure had to be found and undone by hand.

The same is true of a single-file change, and it is the more common case: a `write` or `edit` that renames an export, changes a type, or removes a call site breaks callers the tool never opened. A deployment that configured checks got them for a multi-file rewrite and not for the edit that caused the break, which is inverted — the cheaper tool is also the easier one for a model to reach for.

The check has to run at one specific moment: after every write has landed and before the transaction commits. Run it earlier and it validates a tree that does not exist yet; run it later and there is nothing left to restore. It also has to run before the result is published, so a rejected change is never observed by anything downstream.

## Decision

A new service, `ctx.editValidation`, owns the check list and runs it. `multi_file_edit` and `ast_replace` call `verify()` after their writes and before committing, and throw on a non-zero result, which sends control into the rollback path both tools already had.

- Checks are configuration, never code. `commands` is a list of `{ name, argv }` and the default is empty, so an unconfigured deployment validates nothing. Guessing a command would either slow every edit or pass vacuously, and the repository forbids a hardcoded tunable standing in for a deployment decision.
- The first non-zero exit stops the run. A failing compile makes a test suite's result meaningless, so paying for it would only cost time.
- A failure reports the check's name, its exit code, and its captured output, and the tool restores every file it had written.
- `verify()` is the entire surface. The service never holds a transaction, so it cannot commit or restore anything itself; the decision to roll back stays with the tool that owns the transaction.
- `formatValidationFailure` is pure, so a caller composes the message without holding the service and the rendering is regression-tested without spawning a process.

Every mutating tool reaches that gate through one shared path, `runMutation` in `dsh-tool-fs`. `multi_file_edit` and `ast_replace` own their own writes and call `verify()` themselves; `write` and `edit` change one file each and delegate the whole sequence — open, mutate, verify, commit or roll back — to `runMutation`, so all four tools agree on when a check runs and what a failure restores.

The gate is conditional twice over, and both conditions are load-bearing: it runs only when checks are configured AND `executionSafety` can undo the result. A failing check with no transaction could only report a break the caller cannot undo, which is worse than not checking — the file would stay broken and the model would be told so. So a deployment with neither pays nothing: `runMutation` degenerates to the plain unconditional provider call, with no snapshot, no extra read, and no observable difference.

Both services are read with `ctx.get()` rather than declared in `inject`, because they are genuinely optional and a composition that never mounted them must still register these tools.

When the gate is active the tool's prompt section says so, naming the configured checks and stating that a successful write or edit has already passed them. Without that, a model that knows it will be checked spends turns re-running the same commands by hand, and the check it already passed reads to it as unverified.

## Alternatives considered

**Validate after committing, then report.** Rejected: the failure arrives when the change is already published, so the model has to undo work the harness could have reverted for free.

**Validate from a filesystem or tool event listener.** Rejected: an observer runs outside the transaction, so it cannot restore anything, and it cannot know that a burst of writes is one logical change rather than several.

**Default the check list to a typecheck command.** Rejected: the right command depends on the deployment and the tree, so a default is either wrong or expensive. An empty default is honest about the service being off.

**Let the validation service own the transaction.** Rejected: it would duplicate `executionSafety` and split ownership of the same rollback across two services.

**Give the single-file tools their own inline gate.** Rejected: two implementations of the same sequence drift, and the one that is easier to reach would be the one that falls behind. The single-file tools are also where the sequence is hardest to get right on its own, because they publish a result and record an observed version, so the gate has to sit between the two.

**Validate on every write regardless of rollback support.** Rejected: a failure the caller cannot undo is worse than silence, because the workspace stays broken while the message implies something was prevented.

**Leave the prompt section alone and let the model infer the checks.** Rejected: the model cannot see the deployment's configuration, so silence reads as unchecked, and it pays for the same gate twice.

## Consequences

`multi_file_edit` and `tool-ast-grep` inject `ctx.editValidation`, so a deployment mounting either mounts that service; the base bundle already does, with no checks configured. `dsh-tool-fs` treats both guard services as optional peer dependencies and reads them at call time, so a composition that mounts neither still gets working `write` and `edit`.

Validation runs inside a preview too, so a preview rehearses the same gate an applied run would hit.

The unvalidated path is not dead code with a different behavior — it is the same provider call minus the surrounding transaction, which is what keeps the default deployment's `stat` budget and observable events unchanged.

Tests drive real checks through `process.execPath` and cover the unconfigured pass, a configured pass, an early stop, stderr capture, and the configuration guards, plus one test per editor proving that a failing check restores every file the editor had already written. The single-file path adds the rejected creation leaving no file behind, an edit restored to its previous content, and both prompt states: the checks named when the gate is active, and the guidance unchanged when no checks are configured.
