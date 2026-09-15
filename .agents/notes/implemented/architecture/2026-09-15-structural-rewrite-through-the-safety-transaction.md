# Agent Note: Structural rewrite publishes through the execution-safety transaction

Status: implemented

## Problem

`ast_search` gave the model structural matching but no structural mutation, so a rename across a codebase fell back to `multi_file_edit` and a literal `old_string`. A literal rewrite matches text rather than syntax: it cannot exclude a comment or a string that repeats the same characters, and it cannot reuse the metavariables the search pattern already bound.

The obvious implementation, ast-grep's `--update-all`, is unusable here. It writes files itself, so no `ctx.fs` operation, sandbox policy, version guard, or `executionSafety` snapshot observes the write, and a failure partway through a multi-file rewrite leaves the tree half-rewritten with nothing to restore it.

## Decision

`ast_replace` runs ast-grep without `--update-all`. The command returns each match's byte range and computed replacement as data, and the tool applies them itself.

- Rewrites are spliced by the exact byte range ast-grep reports, from the highest offset down, so every offset still refers to the original content. `applyRewrites` is pure and rejects overlapping ranges instead of resolving them.
- Publication goes through `publishRewrites`, which opens one `ctx.executionSafety` transaction over every affected file and writes each through `ctx.fs.writeBytes` under a `replaceIfVersion` guard. Any failure rolls back every file already written and rethrows; the message names any file the rollback could not restore.
- `preview: true` runs the identical write sequence and rolls it back, so a preview validates the real publication path — version guards, sandbox policy, and per-file limits included — rather than predicting it.
- Publication writes raw bytes rather than text. A byte range from ast-grep is exact, and line-ending normalization would shift it.
- Three conditions fail the whole call instead of applying part of it: a plan over `maxRewrites`, overlapping ranges, and any write the provider rejects. A rewrite that reproduces the matched text reports zero changed files and writes nothing.

## Alternatives considered

**ast-grep `--update-all`.** Rejected: it bypasses `ctx.fs` entirely, so no version guard, sandbox policy, or snapshot covers the write, and a partial failure leaves no restoration path.

**A separate package for the mutating tool.** Rejected: `tool-fs` already registers both read and write tools for one concern, and the two structural tools share the pattern vocabulary, the language grammar, the path validation, and the stream format. Splitting them would duplicate all four.

**Reusing `ctx.fs.editText` with the matched text as `oldString`.** Rejected: a literal search re-finds text rather than a node, so a comment or string holding the same characters could be rewritten, and a repeated match would need `replaceAll` with no uniqueness guarantee.

**A literal-diff `meta` payload for the Web diff card.** Deferred, not rejected. The result already carries each file's rewrite count and line delta, and `FileDiff` presentation lives in `tool-fs`'s `diff` module; duplicating the hunk computation here would create a second home for one fact.

## Consequences

`tool-ast-grep` injects `ctx.executionSafety`, so a deployment mounting it mounts that service too; the base bundle already does.

Both tools share one stream vocabulary: `src/wire.ts` holds the record primitives, and each parser names its own tool in diagnostics, so a malformed payload identifies the failing call.

Tests cover the pure parsers, the byte applier, both registered tools against a real workspace, and the rollback of a partially published plan under a write failure injected through the `RewriteSink` seam.
