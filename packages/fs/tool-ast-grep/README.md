---
description: "Model-facing structural search and rewrite over source code using the official ast-grep CLI, with bounded output, transactional publication, and managed subprocess cancellation."
kind: "package-reference"
---

# @eddym06/traceagent-tool-ast-grep

English | [中文](README.zh.md)

## Summary

This package registers two structural tools. `ast_search` sends an AST pattern and language grammar to the official `@ast-grep/cli` binary and returns bounded, workspace-relative matches with their metavariable bindings. `ast_replace` sends a pattern and a rewrite template that reuses the same metavariables, then publishes the resulting node substitutions. Structural matching ignores the same text inside a comment or a string.

Both tools ship the platform-specific executable, so no system installation is required. `ast_search` never modifies a file. `ast_replace` writes through an `ctx.executionSafety` transaction, so every affected file changes together or none does.

## Table of Contents

- [Search parameters](#search-parameters)
- [Rewrite parameters](#rewrite-parameters)
- [Configuration](#configuration)
- [Execution world and containment](#execution-world-and-containment)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="search-parameters"></a>
## Search parameters

- `pattern`: ast-grep pattern such as `fetch($URL)`, with optional metavariables.
- `lang`: parser grammar such as `ts`, `javascript`, `python`, or `rust`.
- `paths`: one or more workspace-relative files or directories; each must exist and stay inside the workspace.

-----

<a id="rewrite-parameters"></a>
## Rewrite parameters

- `pattern`: the ast-grep pattern whose matched nodes are replaced.
- `rewrite`: the replacement template, reusing the pattern's metavariables — `fetch($URL)` with `request($URL)` binds `$URL` from the match.
- `lang`, `paths`: as for `ast_search`.
- `preview`: when true, plan and validate every rewrite, then roll the transaction back and report the plan, plus a unified diff of every changed file bounded to 200 lines, without changing a file.

ast-grep is asked for rewrites but never told to apply them: the command runs without `--update-all`, so matches and replacement text come back as data. Rewrites are spliced by the exact byte range ast-grep reports, from the highest offset down, so every offset still refers to the original content. Overlapping ranges are refused rather than resolved. Publication uses raw-byte writes, because a byte range is exact and line-ending normalization would invalidate it.

Three failure modes fail the whole call instead of applying part of it, because a partial rewrite would leave the tree in a state the model never described: a plan over `maxRewrites`, a rewrite that reproduces the matched text, and any write the provider rejects. A rewrite that reproduces its match reports zero changed files rather than publishing a new version.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `maxMatches` | `200` | Matches retained before an omission marker |
| `maxRewrites` | `500` | Rewrites one `ast_replace` call may plan; a larger plan fails the call |
| `maxOutputBytes` | `4000000` | Largest ast-grep stdout the tool parses; a larger stream fails the call |
| `timeoutMs` | `60000` | Cooperative tool-call timeout budget |
| `graceMs` | `2000` | Terminate-escalation grace handed to the subprocess seam |

-----

<a id="execution-world-and-containment"></a>
## Execution world and containment

A path outside the workspace, an absent path, or a filesystem whose execution world the harness host cannot read (a remote sandbox) fails before any process starts. On Windows the tools select the seam's direct containment because the packaged native wrapper can close the Job runner IPC channel before its result is observed; other subprocesses keep Windows Job containment. Both tools declare a timeout so the normal tool timeout policy can stop a stalled run, and output is capped so a large result fails loudly instead of entering context truncated.

A rewrite under a confining filesystem backend is additionally fenced by that backend's policy: `ast_replace` resolves the calling session's standing policy with `ctx.executionSafety.standingPolicy`, stamps it on every write, and opens the transaction under it, so the preview, the apply, and the rollback all run under the session's mode and workspace root, not the deployment default. Also, a successful run records `fs/observed` so the read-before-edit policy stays coherent for later tools.

-----
<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the LSP tool's order, so the structural guidance sits with the other code-understanding tools. It appears whenever this package is mounted.

##### ast-grep guidance

```markdown
Use ast_search to find or verify code by syntax structure instead of text, so comments, strings, and same-named identifiers cannot produce false matches. Supply a pattern, a language grammar, and explicit workspace paths; results are workspace-relative positions with their metavariable bindings. Use ast_replace to rewrite matched nodes by structure, passing a pattern and a rewrite template that reuse the same metavariables; it reports what it changed and rolls back whole if any file fails. Run ast_replace with preview first when the pattern is new: it validates and reports the same plan without touching a file. Both are bounded — a plan over the rewrite limit fails instead of applying partially.
```

#### Token effect

Fixed guidance cost on every request in that composition.

#### KV Cache effect

Prefix-stable while the section text and its order are unchanged.

### Tool schemas

#### What the model sees

The model sees the generated [`ast_search` and `ast_replace` schemas](../../../docs/tool-catalog.md#eddym06traceagent-tool-ast-grep), with snake_case arguments and the pattern, language, and path parameters the tools require. Scoped tool restrictions can remove either definition for one agent.

#### Token effect

Fixed schema cost on every request in that tool view.

#### KV Cache effect

Prefix-stable while the visible tool definitions and order are unchanged. Registration lifecycle or scoped restrictions may invalidate reuse from the first changed schema token.

### Search result

#### What the model sees

A result with matches renders as `<n> matches in <m> files`, then one line per match as `<path>:<line>:<column>  <text>`, with the metavariable bindings in parentheses when the pattern captured any. When more matches existed than `maxMatches` retained, the text ends with `… <n> more matches omitted.` A search with no match renders exactly `No structural matches for <pattern>.`

#### Token effect

Bounded by `maxMatches`; the retained call and result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Rewrite result

#### What the model sees

A rewrite renders as `would rewrite <n> matches in <m> files: <pattern> → <rewrite>` in preview mode or `rewrote …` when applied, then one line per file as `<path>: <n> rewrites (<delta> lines)`. A preview then prints `Preview only: no file was changed.`, a blank line, and a unified diff of every changed file with workspace-relative headers, cut to 200 whole lines with a closing `… <n> more diff lines omitted.` line when longer. A pattern that matched nothing renders exactly `No structural matches for <pattern>; nothing to rewrite.` A plan over `maxRewrites`, a rewrite that reproduces its match, and any write the provider rejects fail the whole call with the per-file reasons joined by `; `.

#### Token effect

Bounded by `maxRewrites`, and a preview's diff by its 200-line budget; the retained call and result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **A rewrite is planned, never delegated** — the CLI runs without `--update-all`, so matches and replacement text return as data and this package publishes them; a range ast-grep reports that overlaps another is refused rather than resolved.
- **Publication is a raw-byte write** — a byte range is exact and line-ending normalization would invalidate it, so a rewrite does not pass through text normalization.
- **A partial rewrite never ships** — a plan over `maxRewrites`, a rewrite that reproduces its matched text, and any rejected write fail the whole call, because a partial result would leave a tree the model never described.
- **No `replace_all`-style selection** — the pattern chooses every match it finds; there is no per-file occurrence limit or interactive confirmation.
- **Matching needs a grammar and explicit paths** — the tools accept no glob, ignore file, or directory walk, so a caller must name what to search.

-----
<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tools observe no package-local relationship that independent callers could disagree about; the transaction they publish through is owned by `ta-execution-safety`, and the rewrite plan is validated against ast-grep's own output before any byte is written.

- `src/wire.ts` holds the shared `--json=stream` primitives, so both parsers reject malformed input with the same field names and the same diagnostics.
- `src/render.ts` parses search records and converts ast-grep's zero-based line and column positions to the one-based values every other tool reports.
- `src/replace.ts` plans rewrites from byte ranges and applies one file's rewrites in memory; `applyRewrites` is pure, which is what lets a preview and an applied run share one planner.
- `src/index.ts` validates each path through `ctx.fs` before the binary starts, so containment failures never reach the process seam, and `publishRewrites` is the narrow publication seam a test can wrap to fail one write on purpose.
- `tests/tool.spec.ts` covers the pure parsers, the byte applier, the registered tools against a real workspace, and the rollback of a partially published plan under an injected write failure.
