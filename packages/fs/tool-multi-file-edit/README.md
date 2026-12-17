---
description: "Atomic literal multi-file editing with explicit targets, bounded previews, and execution-safety rollback."
kind: "package-reference"
---

# @eddym06/traceagent-tool-multi-file-edit

English | [中文](README.zh.md)

## Summary

`multi_file_edit` applies one exact literal replacement to several explicitly named UTF-8 files. It opens an `ctx.executionSafety` transaction before the first write, uses guarded `ctx.fs.editText` operations, and restores every target if any file is stale, missing, or fails to match. It does not interpret regular expressions or claim AST semantics.

Use `lsp` first when symbol identity matters. Use this tool for a deliberately repeated textual change whose complete file list is already known. AST/LSP refactoring will be added as a separate provider.

## Table of Contents

- [Behavior](#behavior)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="behavior"></a>
## Behavior

- Maximum 100 explicit file entries.
- Duplicate paths are rejected before any write.
- Each `old_string` must be non-empty and differ from `new_string`.
- `replace_all` is false by default and can replace every literal occurrence per file.
- `preview` validates and applies the complete operation inside a transaction, then rolls it back and reports the affected paths, plus a unified diff of every file bounded to 200 lines, without changing files.
- Each successful or preview result reports per-file match counts and added/removed line counts; the transaction owns the full rollback state.
- Filesystem sandbox and approval services continue to authorize the underlying writes. Every edit, `checkpoint_restore` write and removal, and the transaction rollback carry the session's standing sandbox policy from `ctx.executionSafety.standingPolicy`, so a session mode of `danger-full-access`, or a `workspace-write` root different from the deployment root, applies to these tools as it does to `write` and `edit`.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the edit tool's order, so the atomic literal editor sits with the other editing tools. It appears whenever this package is mounted.

##### multi-file edit guidance

```markdown
Use multi_file_edit only when one exact literal change must be applied to several explicitly named files. It is atomic: if any file is stale, missing, or does not match, every file is restored. Use ast_search or lsp first when symbol identity or syntax matters.
```

#### Token effect

Fixed guidance cost on every request in that composition.

#### KV Cache effect

Prefix-stable while the section text and its order are unchanged.

### Tool schemas

#### What the model sees

The model sees the generated [`multi_file_edit` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-multi-file-edit), whose `edits` array carries one file path, an `old_string`, a `new_string`, and an optional `replace_all` per entry, plus the top-level `preview` flag. Scoped tool restrictions can remove the definition for one agent.

#### Token effect

Fixed schema cost on every request in that tool view; the call arguments themselves grow with the number of files named.

#### KV Cache effect

Prefix-stable while the visible tool definitions and order are unchanged. Registration lifecycle or scoped restrictions may invalidate reuse from the first changed schema token.

### Edit result

#### What the model sees

An applied result renders as `Applied literal edits for <n> files atomically:`, then one line per file as `<path>  (+<n> -<m>)`. The counts are also persisted as presentation metadata so the chat can show one compact line-count pill per file. A preview reports the same counts without retaining file changes, then a blank line and a unified diff of every file: one combined change per file from its content before the first entry to its content after the last, headers relative to the workspace root, cut to 200 whole lines with a closing `… <n> more diff lines omitted.` line when longer. A rejected edit reports the failing path and reason, and the transaction has already restored every file it had written.

#### Token effect

Bounded by the 100-entry limit on `edits`, and a preview's diff by its 200-line budget; the retained call and result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Tool errors

#### What the model sees

Failures are normalized as `Error: <message>`. The stable validation messages are `old_string and new_string must differ for <path>`, the duplicate-path rejection, and the entry-count rejection, each naming the path that caused it. A stale or unmatched target fails the whole call with its reason rather than reporting a partial application.

#### Token effect

Only a failing call adds these retained tokens.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Literal matching only** — no regular expression, AST, or LSP semantics; a change whose target text is not already known byte for byte is not expressible.
- **Every file must be named up front** — the tool does not discover files, so a change whose complete file list is unknown requires a search first.
- **At most 100 entries per call** — a larger set of files fails rather than splitting into several operations.
- **One identical replacement across all targets** — each entry carries its own `old_string` and `new_string`, but the tool offers no pattern-level rewrite across files; `ast_replace` owns structural rewrites.
- **AST/LSP matching is not implemented here** — the tool is the shipped literal editor, and no semantic provider replaces it yet.

-----

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool holds no state between calls: each call resolves its paths, plans its edits, and hands the whole set to the transaction `ta-execution-safety` owns, so there is no package-local relationship for a companion to observe.

- `execute()` opens the `ctx.executionSafety` transaction before the first write and rolls every target back when any file is stale, missing, or unmatched.
- Each path is resolved and contained through `ctx.fs`, so a target outside the workspace fails before the transaction opens.
- `tests/tool.spec.ts` covers atomic apply, rollback, preview, match counting, and containment rejection.
