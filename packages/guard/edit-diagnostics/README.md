---
description: "Post-edit diagnostics guard that returns syntax and type errors a model's edits introduced before the turn ends, for users and maintainers configuring or debugging it."
kind: "package-reference"
---

# @eddym06/traceagent-edit-diagnostics

English

## Summary

This package checks the files a model edited when the model is about to stop. When the edits introduced errors, it sends the model one message listing them, so the model fixes them in the same turn instead of leaving a broken file. It reports only errors that were not in the file before the turn, and it adds nothing to a turn whose edits are clean.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The `dsh` base bundle mounts the guard, so there is nothing to wire. Tune it when you want other tools watched or tighter limits:

```yaml
- name: '@eddym06/traceagent-edit-diagnostics'
  config:
    tools: [edit, write, replace_lines, multi_file_edit]
    maxFiles: 8
    maxDiagnostics: 10
    maxFileBytes: 1000000
    lspBudgetMs: 4000
    maxContinuations: 2
```

| Field | Default | Meaning |
|---|---|---|
| `tools` | `edit`, `write`, `replace_lines`, `multi_file_edit` | Tools whose `file_path` or `edits[].file_path` arguments name files to check |
| `maxFiles` | `8` | Most files checked in one turn; further files are skipped |
| `maxDiagnostics` | `10` | Most errors quoted in one message; the rest are counted |
| `maxFileBytes` | `1000000` | A larger file is not read or checked |
| `lspBudgetMs` | `4000` | Total time the language-server queries of one check may take |
| `maxContinuations` | `2` | Consecutive messages one session receives before it may stop with errors unresolved |

A limit that is not a positive integer fails at startup.

### What it checks

- **Syntax**, always, in process: scripts (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`) use the TypeScript parser; `.json` uses `JSON.parse`. `tsconfig*.json`, `jsconfig*.json`, `.jsonc`, and files under `.vscode` allow comments and are skipped. Other file types have no parser.
- **Types**, only when a language server is mounted (`ctx.lsp`): error-severity diagnostics for files that parse. A missing, failing, or slow server adds nothing.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

`tools/pre-execute` snapshots a watched file's text before its first edit of the turn. `agent/turn-stopping` reads each touched file again and compares:

- A syntax error is new when its message is absent from the snapshot's errors.
- A type error is new when it lies within three lines of the changed span (the first check of a file has no earlier result), or, on later checks, when its code and message were not reported at the previous check.

New errors go to the model with `agent.steer`, which the session log records as a plugin message. `check.ts` holds the pure helpers and `index.ts` the plugin; the specs drive a real agent loop with a scripted adapter and a fake language-server provider. After `maxContinuations` consecutive messages the guard lets the session stop, and the count resets when a check is clean or no watched file was edited.

## Further Exploration

- [Agent Note](../../../.agents/notes/implemented/feature/2026-11-04-post-edit-guards-bounded-ports-and-glass-surfaces.md) records the rejected baseline and rollback designs.
- [`edit-validation`](../edit-validation/README.md) rolls an edit back when a configured command fails; this guard only reports.

## Model Experience

### New-error steer message

#### What the model sees

When a check finds errors the turn's edits introduced, the model receives the message below once, as a user-role message the session log records. Each error row is `<line>:<column> <message>`; a type error adds its code in parentheses, a syntax error starts `syntax: `, and a row cap adds `(<n> more not shown)`. No tool schema or system-prompt text is added, and a clean turn adds nothing.

##### Steer message

```markdown
Your edits introduced errors that were not in these files before. Fix them before finishing:
<absolute file path>
  <line>:<column> <message>
```

#### Token effect

Zero tokens in a clean turn. An affected turn adds the message, at most `maxDiagnostics` rows of at most 200 characters each, as retained history, plus the model step that answers it.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- Only files named by the watched tools are checked. `ast_replace` and shell commands that write files are not.
- The first type check of a file cannot tell an old error near the edit from a new one, and misses a new error far from it, for example in a file that imports the edited one.
- Python, YAML, and other languages have no in-process parser; they depend on a mounted language server.
