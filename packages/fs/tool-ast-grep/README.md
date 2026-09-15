---
description: "Model-facing structural search and rewrite over source code using the official ast-grep CLI, with bounded output, transactional publication, and managed subprocess cancellation."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-ast-grep

English | [中文](README.zh.md)

## Summary

This package registers two structural tools. `ast_search` sends an AST pattern and language grammar to the official `@ast-grep/cli` binary, runs it through `ctx.subprocess`, and returns bounded, workspace-relative matches with their metavariable bindings. `ast_replace` sends a pattern and a rewrite template that reuses the same metavariables, then publishes the resulting node substitutions. Structural matching distinguishes syntax from comments, strings, and unrelated text, so neither tool is fooled by the same text in a comment — and neither rewrites one.

Every path is resolved, contained, and existence-checked through `ctx.fs` before the binary starts, so a call can never leave the workspace or silently skip a missing target. Results report one-based line and column positions even though ast-grep's JSON stream is zero-based.

Both tools are mounted by the base bundle and require no system installation: the package ships the platform-specific ast-grep executable. `ast_search` never modifies a file. `ast_replace` writes through an `ctx.executionSafety` transaction, so every affected file changes together or none does; `multi_file_edit` remains the transactional literal editor for known file lists.

## Table of Contents

- [Search parameters](#search-parameters)
- [Rewrite parameters](#rewrite-parameters)
- [Configuration](#configuration)
- [Execution world and containment](#execution-world-and-containment)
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
- `preview`: when true, plan and validate every rewrite, then roll the transaction back and report the plan without changing a file.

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

A rewrite under a confining filesystem backend is additionally fenced by that backend's policy, and a successful run records `fs/observed` so the read-before-edit policy stays coherent for later tools.

-----

<a id="dev-note"></a>
## Dev Note

- `src/wire.ts` holds the shared `--json=stream` primitives, so both parsers reject malformed input with the same field names and the same diagnostics.
- `src/render.ts` parses search records and converts ast-grep's zero-based line and column positions to the one-based values every other tool reports.
- `src/replace.ts` plans rewrites from byte ranges and applies one file's rewrites in memory; `applyRewrites` is pure, which is what lets a preview and an applied run share one planner.
- `src/index.ts` validates each path through `ctx.fs` before the binary starts, so containment failures never reach the process seam, and `publishRewrites` is the narrow publication seam a test can wrap to fail one write on purpose.
- `tests/tool.spec.ts` covers the pure parsers, the byte applier, the registered tools against a real workspace, and the rollback of a partially published plan under an injected write failure.

