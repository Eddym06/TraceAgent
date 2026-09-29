---
description: "Post-edit validation service that runs a deployment's configured checks so a mutating tool can roll its transaction back instead of publishing a broken workspace."
kind: "package-reference"
---

# @eddym06/traceagent-edit-validation

## Summary

This package mounts `ctx.editValidation`. A mutating tool calls `verify()` after its writes land and before its `executionSafety` transaction commits, so a failing check restores the tree instead of publishing a change that breaks it. `multi_file_edit`, `ast_replace`, `write`, and `edit` all call it, and a deployment that mounts none of them pays nothing.

Checks are configuration, not code: a deployment lists the commands that are cheap and meaningful for its tree. An unconfigured deployment validates nothing, because guessing a command would either slow every edit or pass vacuously. The service gates publication; it is not a permission policy.

## Table of Contents

- [Configuration](#configuration)
- [Use](#use)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="configuration"></a>
## Configuration

| Key | Default | Meaning |
|---|---|---|
| `root` | `.` | Working directory the checks run in |
| `commands` | `[]` | Checks run in order after a mutating operation; empty disables validation |
| `maxOutputBytes` | `65536` | Largest stdout or stderr bytes retained per check |
| `graceMs` | `2000` | Terminate-escalation grace handed to the subprocess seam |

Each entry in `commands` is `{ name, argv }`: a label used in diagnostics and a program with its arguments, never shell-interpreted.

## Use

The base bundle mounts the service with no checks, so validation starts disabled. A deployment turns it on by listing commands:

```yaml
- id: edit-validation
  name: '@eddym06/traceagent-edit-validation'
  config:
    root: !!js process.cwd()
    commands:
      - name: typecheck
        argv: ['pnpm', 'run', 'typecheck']
```

A check runs against the working tree while the transaction is still open. Its exit code decides the outcome, and the first non-zero exit stops the run — a failing compile makes the test suite's result meaningless, and running it would only cost time. A failure reports the check's name, exit code, and captured output, and the mutating tool restores every file it had written.

Choose checks that terminate quickly and fail for real reasons. A check that hangs is bounded by the calling tool's declared timeout, and a check that needs a network or a service the deployment does not have turns every edit into a failure.

### Which tools validate

Four mutation paths run the checks; each one rolls its own change back when a check fails.

| Tool | Scope | What a failure restores |
|---|---|---|
| `write` | one file | The file's previous content, or removes a file the write created |
| `edit` | one file | The file's previous content |
| `multi_file_edit` | an explicit file list | Every file already written |
| `ast_replace` | matched nodes across files | Every file already written |

`write` and `edit` run the same path as the multi-file tools, so a single-file change gets the same guarantee: a validated change is published whole or not at all.

Two conditions must hold before a mutation validates, and a deployment missing either keeps the plain unconditional provider call with no snapshot and no extra read:

- **A check list is configured.** The default is empty, so validation is off until a deployment turns it on.
- **`executionSafety` is mounted.** Without a transaction a failing check could only report a break nobody can undo, which is worse than not checking: the file would stay broken and the model would be told so.

Both services are read with `ctx.get()` rather than declared in `inject`, because both are genuinely optional — a composition that never mounted them must still register the file tools.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the mutating tools that call `verify()`: a failing check reaches a model only as their normalized error result.

#### KV Cache effect

Append-only; the service contributes no request prefix, so a validation failure appears in the tool-result position without invalidating earlier KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Nothing validates until a deployment configures checks** — `commands` is empty by default, so a fresh composition publishes every mutation unchecked.
- **Validation needs a transaction to be worth running** — without `executionSafety` the tools take the unconditional provider path, because a check that can only report a break nobody can undo is worse than not checking.
- **The first failure ends the run** — remaining checks do not execute, so a failing compile hides whatever the later checks would have reported.
- **A check is bounded by the calling tool's timeout, not its own** — a check that hangs is stopped by the tool's declared budget, and a check needing a network or a service the deployment lacks turns every edit into a failure.
- **Commands are argv, never shell text** — a deployment cannot express a pipeline or a redirect in a check.

-----

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The service holds no transaction and no snapshot: it runs the configured commands and returns a structured outcome, while the calling tool owns the rollback, so there is no relationship this package could assert that its callers do not already own.

- `verify()` is the whole surface: a tool calls it inside its transaction and throws on `!ok`. Keeping the decision with the tool means this service never holds a transaction, so it cannot commit or restore anything itself.
- The service spawns through `ctx.subprocess`, so environment scrubbing, output bounds, cancellation, and teardown stay owned by that seam.
- `formatValidationFailure` is pure, so a caller composes the message without holding the service, and the rendering is regression-tested without spawning.
- `tests/validation.spec.ts` mounts the local subprocess provider and drives real checks through `process.execPath`, covering an unconfigured pass, a configured pass, an early stop, stderr capture, and the constructor's configuration guards.
- `packages/fs/tool-fs/tests/integration.spec.ts` covers the `write`/`edit` wiring end to end: a passing check publishes, a failing check restores the previous bytes, a rejected creation leaves no file behind, an edit is reverted, the run stops at the first failure, and an empty check list takes the unvalidated path. It also pins a trap worth knowing: `executionSafety` and `editValidation` both inject `subprocess`, so a composition without a subprocess provider leaves them PENDING and the tools silently take the unvalidated path.
