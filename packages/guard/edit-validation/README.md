---
description: "Post-edit validation service that runs a deployment's configured checks so a mutating tool can roll its transaction back instead of publishing a broken workspace."
kind: "package-reference"
---

# @deepseek-ai/dsh-edit-validation

## Summary

This package mounts `ctx.editValidation`. A mutating tool calls `verify()` after its writes land and before its `executionSafety` transaction commits, so a check that fails restores the tree instead of publishing a change that breaks it. `multi_file_edit` and `ast_replace` both call it, and a deployment that mounts neither pays nothing.

Checks are configuration, not code: a deployment lists the commands that are cheap and meaningful for its tree. An unconfigured deployment validates nothing, because guessing a command would either slow every edit or pass vacuously. The service is a gate on publication, not a permission policy — filesystem sandbox and approval services still authorize the underlying writes.

## Table of Contents

- [Configuration](#configuration)
- [Use](#use)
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
  name: '@deepseek-ai/dsh-edit-validation'
  config:
    root: !!js process.cwd()
    commands:
      - name: typecheck
        argv: ['pnpm', 'run', 'typecheck']
```

A check runs against the working tree while the transaction is still open. Its exit code decides the outcome, and the first non-zero exit stops the run — a failing compile makes the test suite's result meaningless, and running it would only cost time. A failure reports the check's name, exit code, and captured output, and the mutating tool restores every file it had written.

Choose checks that terminate quickly and fail for real reasons. A check that hangs is bounded by the calling tool's declared timeout, and a check that needs a network or a service the deployment does not have turns every edit into a failure.

## Dev Note

- `verify()` is the whole surface: a tool calls it inside its transaction and throws on `!ok`. Keeping the decision with the tool means this service never holds a transaction, so it cannot commit or restore anything itself.
- The service spawns through `ctx.subprocess`, so environment scrubbing, output bounds, cancellation, and teardown stay owned by that seam.
- `formatValidationFailure` is pure, so a caller composes the message without holding the service, and the rendering is regression-tested without spawning.
- `tests/validation.spec.ts` mounts the local subprocess provider and drives real checks through `process.execPath`, covering an unconfigured pass, a configured pass, an early stop, stderr capture, and the constructor's configuration guards.
