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
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `ta` base bundle mounts the guard, so there is nothing to wire. Tune it when you want other tools watched or tighter limits:

```yaml
- name: '@eddym06/traceagent-edit-diagnostics'
  config:
    tools: [edit, write, replace_lines, multi_file_edit]
    maxFiles: 8
    maxDiagnostics: 10
    maxFileBytes: 1000000
    lspBudgetMs: 4000
    maxContinuations: 2
    crossFile: true
    maxImporters: 6
    maxScanFiles: 2000
    scanBudgetMs: 1500
```

| Field | Default | Meaning |
|---|---|---|
| `tools` | `edit`, `write`, `replace_lines`, `multi_file_edit` | Tools whose `file_path` or `edits[].file_path` arguments name files to check |
| `maxFiles` | `8` | Most files checked in one turn; further files are skipped |
| `maxDiagnostics` | `10` | Most errors quoted in one message; the rest are counted |
| `maxFileBytes` | `1000000` | A larger file is not read or checked |
| `lspBudgetMs` | `4000` | Total time the language-server queries of one check may take |
| `maxContinuations` | `2` | Consecutive messages one session receives before it may stop with errors unresolved |
| `crossFile` | `true` | Also check the edited module's imports and the files that import it |
| `maxImporters` | `6` | Most importing files whose language-server errors are read per edited module |
| `maxScanFiles` | `2000` | Most script files listed when looking for importers |
| `scanBudgetMs` | `1500` | Total time the importer search of one check may take |

A limit that is not a positive integer fails at startup.

### What it checks

- **Syntax**, always, with fast parsers:
  - In process: scripts (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`) use the TypeScript parser; `.json` is parsed strictly; `tsconfig*.json`, `jsconfig*.json`, `.jsonc`, and files under `.vscode` are parsed with comments allowed; `.yaml`/`.yml`, `.toml`, and `.css` have their own parsers. A YAML custom tag such as `!!js` is not an error.
  - With the interpreter when it is installed: `.py` through Python's `ast`, and `.sh`/`.bash` through `bash -n` (not on Windows). A missing interpreter adds nothing.
- **Imports and importers**, for scripts, without a language server (`crossFile`):
  - A relative import the edit added that resolves to no file.
  - An export the edit removed (named, default, or used through `import * as ns`) that another file in the same package still imports or uses. The package is the nearest folder with a `package.json` or `tsconfig.json`; `node_modules` and build folders are skipped.
- **Types**, only when a language server is mounted (`ctx.lsp`): error-severity diagnostics for files that parse, and for importers on the lines that use an export whose signature changed. A missing, failing, or slow server adds nothing.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

`tools/pre-execute` snapshots a watched file's text before its first edit of the turn. `agent/turn-stopping` reads each touched file again and compares:

- A syntax error is new when its message is absent from the snapshot's errors.
- An import or export problem is new when the edit created it: the import was not there before, or the export existed before and is gone now.
- A type error in the edited file is new when it lies within three lines of the changed span (the first check of a file has no earlier result), or, on later checks, when its code and message were not reported at the previous check.
- A type error in an importer counts when its line uses a name whose export signature changed.

New errors go to the model with `agent.steer`, which the session log records as a plugin message. `check.ts` holds the pure helpers and `index.ts` the plugin; the specs drive a real agent loop with a scripted adapter and a fake language-server provider. After `maxContinuations` consecutive messages the guard lets the session stop, and the count resets when a check is clean or no watched file was edited.

## Further Exploration

- [Agent Note](../../../.agents/notes/implemented/feature/2026-11-04-post-edit-guards-bounded-ports-and-motion-scale.md) records the rejected baseline and rollback designs.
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
- Without a language server, a type error in an importer is not found; only removed exports and unresolved imports are. A signature change that keeps the name is visible only through the language server.
- The first type check of an edited file cannot tell an old error near the edit from a new one, and misses a new error far from it.
- Importers are found by relative specifier inside one package. Package-name imports, `require` calls, and dynamic `import()` are not followed.
- Rust, Go, Java, and other languages have no parser here; they depend on a mounted language server.

<a id="dev-note"></a>
### Dev Note

The guard compares a file's diagnostics before and after the turn instead of trusting the language server's current output, because a server reports the whole file and the model is only responsible for what it changed. `maxContinuations` bounds the fix-and-recheck loop so a model that keeps reintroducing errors cannot hold the turn open. No runtime invariant companion is published because every diagnostic comparison runs once per turn from fresh snapshots without persistent cross-turn state.
