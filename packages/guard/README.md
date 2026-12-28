---
description: "Package map for the loop-hygiene and execution-safety guard family: repeat detection, timeout policy, and native file recovery for users and maintainers composing guards."
kind: "package-group"
---

# guard/ — loop-hygiene guard family

English | [中文](README.zh.md)

## Summary

The `guard/` group keeps the agent loop productive and recoverable. `repeat-tool-reminder` reminds the model to change approach when it repeats a tool call, `timeout-policy` limits tool calls that declare a time limit, `execution-safety` gives multi-file operations bounded snapshots and Git observations, `edit-diagnostics` returns errors the model's edits introduced before the turn ends, `edit-validation` rolls a transaction back when a configured check fails, and `verify-before-finish` sends the model back when a turn ends with unverified changes or a failed check. These ship enabled in the `ta` base bundle or the agent presets.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Each package covers one focused guard; its README explains when to keep, tune, or remove it.

| Package | What it provides |
|---|---|
| [`repeat-tool-reminder/`](repeat-tool-reminder/README.md) | Reminds the model when it repeats the same tool call, so it changes approach or finishes |
| [`timeout-policy/`](timeout-policy/README.md) | Times out tool calls that declare a limit, so the model gets a clear error instead of waiting forever |
| [`execution-safety/`](execution-safety/README.md) | Captures bounded file snapshots for rollback and reads Git status/diff through the managed subprocess seam |
| [`edit-diagnostics/`](edit-diagnostics/README.md) | Checks files the model edited when it is about to stop and returns only the errors the edits introduced |
| [`edit-validation/`](edit-validation/README.md) | Runs a deployment's configured checks after a mutation lands and before its transaction commits, so a failing check restores the tree |
| [`verify-before-finish/`](verify-before-finish/README.md) | Asks the model to run a check, fix a failed one, or say it could not, when a turn ends after file changes; can offer a review |

-----

<a id="related-documentation"></a>
## Related documentation

Start with the tools subsystem reference for the tool-call pipeline, then the reminder's configuration and the timeout-library decision behind the policy.

- [Tools subsystem reference](../../docs/subsystems/tools.md) — the tool-call pipeline and decisions both guards build on.
- [Generated configuration catalog](../../docs/config-catalog.md#eddym06traceagent-repeat-tool-reminder) — every accepted field of the repeat-call reminder.
- [Timeout deadline library Agent Note](../../.agents/notes/implemented/architecture/2026-07-06-timeout-deadline-library.md) — the timing/termination split `timeout-policy` enforces.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
