# Agent Note: Post-edit validation gates publication, not the working tree

Status: implemented

## Problem

A transactional editor could restore a file whose write failed, but nothing checked whether the resulting workspace still worked. A rewrite that compiled cleanly in isolation could break a caller elsewhere, and the model learned about it only after the turn ended, by which point the change was published and the failure had to be found and undone by hand.

The check has to run at one specific moment: after every write has landed and before the transaction commits. Run it earlier and it validates a tree that does not exist yet; run it later and there is nothing left to restore.

## Decision

A new service, `ctx.editValidation`, owns the check list and runs it. `multi_file_edit` and `ast_replace` call `verify()` after their writes and before committing, and throw on a non-zero result, which sends control into the rollback path both tools already had.

- Checks are configuration, never code. `commands` is a list of `{ name, argv }` and the default is empty, so an unconfigured deployment validates nothing. Guessing a command would either slow every edit or pass vacuously, and the repository forbids a hardcoded tunable standing in for a deployment decision.
- The first non-zero exit stops the run. A failing compile makes a test suite's result meaningless, so paying for it would only cost time.
- A failure reports the check's name, its exit code, and its captured output, and the tool restores every file it had written.
- `verify()` is the entire surface. The service never holds a transaction, so it cannot commit or restore anything itself; the decision to roll back stays with the tool that owns the transaction.
- `formatValidationFailure` is pure, so a caller composes the message without holding the service and the rendering is regression-tested without spawning a process.

## Alternatives considered

**Validate after committing, then report.** Rejected: the failure arrives when the change is already published, so the model has to undo work the harness could have reverted for free.

**Validate from a filesystem or tool event listener.** Rejected: an observer runs outside the transaction, so it cannot restore anything, and it cannot know that a burst of writes is one logical change rather than several.

**Default the check list to a typecheck command.** Rejected: the right command depends on the deployment and the tree, so a default is either wrong or expensive. An empty default is honest about the service being off.

**Let the validation service own the transaction.** Rejected: it would duplicate `executionSafety` and split ownership of the same rollback across two services.

## Consequences

`multi_file_edit` and `tool-ast-grep` inject `ctx.editValidation`, so a deployment mounting either mounts that service; the base bundle already does, with no checks configured.

Validation runs inside a preview too, so a preview rehearses the same gate an applied run would hit.

Tests drive real checks through `process.execPath` and cover the unconfigured pass, a configured pass, an early stop, stderr capture, and the configuration guards, plus one test per editor proving that a failing check restores every file the editor had already written.
