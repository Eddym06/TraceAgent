---
description: "The model-facing codemod tool for users and maintainers choosing, configuring, or debugging how the agent makes one change across many files: ast-grep and regex steps run in order, shown as a diff with a preview id, then applied all at once or not at all."
kind: "package-reference"
---

# @eddym06/traceagent-tool-codemod

## Summary

`ta-tool-codemod` gives the agent a `codemod` tool for one change across many files. A call lists steps, each an ast-grep rewrite or a JavaScript regex replacement, and runs them in order over the files under some paths. Without `apply` it writes nothing and returns the diff with a preview id. Called again with that id, it writes every file in one transaction, or returns a new preview when a file changed since.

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

Load this plugin with a filesystem, a subprocess runtime, `ta-execution-safety`, and `ta-edit-validation`. It registers the `codemod` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, `ctx.subprocess`, `ctx.fs`, `ctx.executionSafety`, and `ctx.editValidation` services. It runs the `ripgrep` and `ast-grep` binaries that `ta-tool-fs-search` and `ta-tool-ast-grep` already ship.

### When to choose it

Choose it for agents that rename an API, move an import, or change a call shape across a codebase. Without it the agent repeats `ast_replace` or `patch` file by file, a half-done change can be left behind when one call fails, and the agent sees the whole change only after it is written.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-codemod'
```

| Field | Default | Meaning |
|---|---|---|
| `maxFiles` | `5,000` | Most files the paths and globs may select |
| `maxChangedFiles` | `500` | Most files the steps may change |
| `maxFileBytes` | `1,048,576` | Files larger than this are skipped |
| `maxOutputBytes` | `20,971,520` | Most bytes read from one ripgrep or ast-grep run |
| `regexTimeoutMs` | `10,000` | Time limit of one regex step's worker run |
| `timeoutMs` | `120,000` | Time limit of the whole call |
| `graceMs` | `2,000` | Wait after a cancel before a helper process is killed |
| `diffLines` | `200` | Most diff lines in a preview |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-codemod) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

A step is either `pattern`, `rewrite`, and `lang` for ast-grep, or `find`, `replace`, and optional `flags` (`i`, `m`, `s`, `u`) for a regex that always runs with `g`. Each step works on the text the steps before it left, so a later ast-grep step sees an earlier regex step's change. The files come from `ripgrep --files` over `paths`, filtered by `globs`, so files that git or an `.ignore` file excludes are left alone.

The preview id is a hash of the steps, the paths, the globs, and every changed file's bytes before and after. A call whose `apply` matches it writes all the files through the `ta-execution-safety` transaction after `ta-edit-validation` checks them, so they change together or not at all. When the id no longer matches, nothing is written and a new preview comes back.

### What can go wrong

Argument and step errors name the step. A selection over `maxFiles`, a change over `maxChangedFiles`, or helper output over `maxOutputBytes` stops the call with a hint to narrow it. A regex that runs past `regexTimeoutMs` is stopped with a note that it may backtrack. A file that changes between the ast-grep run and the read stops the plan. Failed validation restores every file.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **See it before it is written.** The first call only plans; the diff the agent reads is the diff the second call writes.
- **All or nothing.** The writes go through one transaction, so a failed file or a failed check leaves no half-done change.
- **Regex cannot hang the agent.** Regex steps run in a worker thread with a time limit.
- **Steps build on each other.** For an ast-grep step after a change, the changed files are copied into a temporary mirror so ast-grep reads the new text.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, the file listing, the plan, the preview, the apply, and the model-facing text |
| [`src/steps.ts`](src/steps.ts) | Step checks, step labels, the regex worker, and the preview id |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-ast-grep](../tool-ast-grep/README.md) — one pattern at a time, and the rewrite parser this tool shares.
- [tool-multi-file-edit](../tool-multi-file-edit/README.md) — literal edits across files in one transaction.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-codemod) — the exact `codemod` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why codemod asks for a preview id before it writes.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_CODEMOD` order.

##### codemod guidance

```markdown
## codemod
Use codemod for one change across many files: a sequence of steps, each an ast-grep `pattern` with a `rewrite` and a `lang`, or a JavaScript regex `find` with a `replace`, run in order over the files under `paths` (filtered by `globs`, and skipping files git ignores). A call without `apply` only previews: it returns the diff and a preview id, and writes nothing. Read the diff, then call again with the same arguments and `apply` set to that id; every file then changes together or none does, and if any file changed since the preview you get a new preview instead. For one pattern in a few files, ast_replace or patch is enough.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`codemod` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-codemod): `steps`, `paths`, `globs`, and `apply`.

#### Token effect

Fixed schema cost while `codemod` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A first line with what would change, the steps with their counts, the files, any skipped files, the diff, and the preview id. An applied result has the same lists without the diff and opens with `codemod applied:`. Renaming `fetchJson` to `getJson` in two files reads like this.

##### codemod preview

```markdown
codemod preview: the 2 steps would change 2 of 2 searched files. Nothing was written.

Steps:
1. ast `fetchJson($URL)` → `getJson($URL)` (ts): 2 changes in 1 file
2. regex /\bfetchJson\b/ → `getJson`: 2 changes in 2 files

Files:
- src/api.ts: 3 changes, +0 lines
- src/http.ts: 1 change, +0 lines

diff --git a/src/api.ts b/src/api.ts
--- a/src/api.ts
+++ b/src/api.ts
@@ -1,3 +1,3 @@
-import { fetchJson } from './http'
+import { getJson } from './http'
-export const user = (id: string) => fetchJson(`/users/${id}`)
-export const team = (id: string) => fetchJson(`/teams/${id}`)
+export const user = (id: string) => getJson(`/users/${id}`)
+export const team = (id: string) => getJson(`/teams/${id}`)
diff --git a/src/http.ts b/src/http.ts
--- a/src/http.ts
+++ b/src/http.ts
@@ -1,3 +1,3 @@
-export async function fetchJson(url: string) {
+export async function getJson(url: string) {
   return (await fetch(url)).json()
 }

To apply exactly this change, call codemod again with the same steps, paths, and globs, and apply: "9eb9be4a4f850537".
```

#### Token effect

Call-dependent and bounded by `diffLines` diff lines and 30 listed files.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **JavaScript regex.** Regex steps use JavaScript syntax and replacement rules, and skip files that are not UTF-8 text.
- **One language per ast-grep step.** An ast-grep step reads only the files of its `lang`; a mixed change needs one step per language.
- **Size limit.** Files over `maxFileBytes` are skipped and counted in the result.
- **Ignore rules.** Files git ignores are left out only inside a git repository; `.ignore` files apply everywhere.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool holds no state between calls: the preview id is recomputed from the arguments and the files on each call, and the writes go through the transaction `ta-execution-safety` owns, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
