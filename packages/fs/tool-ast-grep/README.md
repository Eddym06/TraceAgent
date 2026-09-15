---
description: "Model-facing structural search over source code using the official ast-grep CLI, with bounded output and managed subprocess cancellation."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-ast-grep

English | [中文](README.zh.md)

## Summary

This package registers the read-only `ast_search` tool. It sends an AST pattern and language grammar to the official `@ast-grep/cli` binary, runs it through `ctx.subprocess`, and returns bounded, workspace-relative matches with their metavariable bindings. Structural matching distinguishes syntax from comments, strings, and unrelated text matches.

Every path is resolved, contained, and existence-checked through `ctx.fs` before the binary starts, so a search can never leave the workspace or silently skip a missing target. Results report one-based line and column positions even though ast-grep's JSON stream is zero-based.

The tool is mounted by the base bundle and requires no system installation: the package ships the platform-specific ast-grep executable. `ast_search` does not modify files; `multi_file_edit` remains the transactional literal editor, and structural rewrite will be added only once preview, validation, and rollback are connected.

## Table of Contents

- [Parameters](#parameters)
- [Configuration](#configuration)
- [Execution world and containment](#execution-world-and-containment)
- [Dev Note](#dev-note)

-----

<a id="parameters"></a>
## Parameters

- `pattern`: ast-grep pattern such as `fetch($URL)`, with optional metavariables.
- `lang`: parser grammar such as `ts`, `javascript`, `python`, or `rust`.
- `paths`: one or more workspace-relative files or directories; each must exist and stay inside the workspace.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `maxMatches` | `200` | Matches retained before an omission marker |
| `maxOutputBytes` | `4000000` | Largest ast-grep stdout the tool parses; a larger stream fails the call |
| `timeoutMs` | `60000` | Cooperative tool-call timeout budget |
| `graceMs` | `2000` | Terminate-escalation grace handed to the subprocess seam |

-----

<a id="execution-world-and-containment"></a>
## Execution world and containment

A path outside the workspace, an absent path, or a filesystem whose execution world the harness host cannot read (a remote sandbox) fails before any process starts. On Windows the tool selects the seam's direct containment because the packaged native wrapper can close the Job runner IPC channel before its result is observed; other subprocesses keep Windows Job containment. The tool declares a timeout so the normal tool timeout policy can stop a stalled search, and output is capped so a large result fails loudly instead of entering context truncated.

-----

<a id="dev-note"></a>
## Dev Note

- `src/render.ts` parses ast-grep's JSON stream and converts its zero-based line and column positions to the one-based values every other tool reports.
- `src/index.ts` validates each path through `ctx.fs` before the binary starts, so containment failures never reach the process seam.
- `tests/tool.spec.ts` covers the pure parser and the registered tool against a real workspace.

