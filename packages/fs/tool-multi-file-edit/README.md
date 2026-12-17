---
description: "Atomic literal multi-file editing with explicit targets, bounded previews, and execution-safety rollback."
kind: "package-reference"
---

# @eddym06/traceagent-tool-multi-file-edit

English | [中文](README.zh.md)

## Summary

`multi_file_edit` applies one exact literal replacement to several explicitly named UTF-8 files. `patch` applies several operations in one all-or-nothing call: tolerant replace, replace or insert by declaration name through the language server, create, delete, and unified or `*** Begin Patch` diffs. Both open one `ctx.executionSafety` transaction and restore every target when anything fails. `patch` refuses changes that add syntax errors and answers with a bounded diff.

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
- `patch` takes up to 100 operations, applied in order in memory; each sees the result of the ones before it, and nothing is written unless every one succeeds.
- `patch` `replace` matches exactly first, then whole lines ignoring trailing whitespace, then ignoring indentation, which it re-applies to the new text. More than one match is an error unless `replace_all` is set. A miss names the line where the first line of `old_string` appears, when it does.
- `patch` `replace_symbol` and `insert` find the declaration through the `lsp` service outline (`getFileOutline`); a dotted name such as `Parser.parse` picks a member, and comments or decorators right above a declaration move with it. Without a language server for the file, these operations fail.
- `patch` `diff` reads a unified diff (by its hunk counts, `/dev/null` for added and removed files) or a `*** Begin Patch` envelope with `Update File`, `Add File`, `Delete File`, `@@` anchors, and `*** End of File`. Renames are rejected. Hunks find their place by anchor and context, so line numbers may be off.
- `patch` parses the result of every changed TypeScript, JavaScript, JSON, YAML, TOML, and CSS file with `syntaxIssues` from `edit-diagnostics` and refuses a change that adds errors, unless `allow_syntax_errors` is set.
- `patch` warns, without failing, when a file was not read in the conversation or changed since it was last read; those come from the `fs/write-intent` observation policy.
- `patch` results show a unified diff with three lines of context and paths from the workspace root (`/dev/null` for a created or removed file), cut at `patchDiffLines` whole lines, then a count of the lines left out. `multi_file_edit` previews show the same kind of diff, cut at 200 lines.
- The five earlier edit tools (`edit`, `replace_lines`, `write`, `str_replace_editor`, `multi_file_edit`) stay registered with their schemas unchanged; `patch` adds to them instead of replacing them.
- Filesystem sandbox and approval services continue to authorize the underlying writes. Every edit, `checkpoint_restore` write and removal, and the transaction rollback carry the session's standing sandbox policy from `ctx.executionSafety.standingPolicy`, so a session mode of `danger-full-access`, or a `workspace-write` root different from the deployment root, applies to these tools as it does to `write` and `edit`.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers two guidance sections at the edit tool's order, so both editors sit with the other editing tools. They appear whenever this package is mounted.

##### multi-file edit guidance

```markdown
Use multi_file_edit only when one exact literal change must be applied to several explicitly named files. It is atomic: if any file is stale, missing, or does not match, every file is restored. Use ast_search or lsp first when symbol identity or syntax matters.
```

##### patch guidance

```markdown
Use patch for any change of more than one spot, any change across files, and any change you can name by declaration. One call holds several operations, applied in order and all or nothing: replace (old_string, new_string, replace_all) matches exactly first, then ignoring trailing whitespace, then ignoring indentation; replace_symbol (symbol such as parse or Parser.parse, new_string) swaps a whole declaration found by the language server, so you need not copy its body; insert (new_string, position before or after, optional symbol) adds text next to a declaration, or at the start or end of the file without one; create (content) and delete add or remove a file; diff (patch) applies a unified diff or a *** Begin Patch envelope with Update, Add, and Delete File sections. A change that would add syntax errors is refused before anything is written; pass allow_syntax_errors only when a later operation in another call will fix it. The result is a short diff and any warnings, such as a file that changed since you read it. Read the result instead of reading the file again. Use preview to check a large change first.
```

#### Token effect

Fixed guidance cost on every request in that composition.

#### KV Cache effect

Prefix-stable while the section text and its order are unchanged.

### Tool schemas

#### What the model sees

The model also sees the `patch` schema, whose `operations` array carries `op` (`replace`, `replace_symbol`, `insert`, `create`, `delete`, `diff`) with the fields each needs, plus top-level `preview` and `allow_syntax_errors` flags. The model sees the generated [`multi_file_edit` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-multi-file-edit), whose `edits` array carries one file path, an `old_string`, a `new_string`, and an optional `replace_all` per entry, plus the top-level `preview` flag. Scoped tool restrictions can remove the definition for one agent.

#### Token effect

Fixed schema cost on every request in that tool view; the call arguments themselves grow with the number of files named.

#### KV Cache effect

Prefix-stable while the visible tool definitions and order are unchanged. Registration lifecycle or scoped restrictions may invalidate reuse from the first changed schema token.

### Edit result

#### What the model sees

An applied result renders as `Applied literal edits for <n> files atomically:`, then one line per file as `<path>  (+<n> -<m>)`. The counts are also persisted as presentation metadata so the chat can show one compact line-count pill per file. A preview reports the same counts without retaining file changes, then a blank line and a unified diff of every file: one combined change per file from its content before the first entry to its content after the last, headers relative to the workspace root, cut to 200 whole lines with a closing `… <n> more diff lines omitted.` line when longer. A rejected edit reports the failing path and reason, and the transaction has already restored every file it had written. A `patch` result opens with `Applied:` or `Previewed (nothing written):` and the per-file counts, then the diff, then one `Warning:` line per warning; a failed operation reads `operation <i> of <n> (<path>) failed, so nothing was written: <reason>`.

##### patch result

```markdown
Applied: src/a.ts +1 -1

diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
 export function greet() {
-  return 'hi'
+  return 'hello'
 }

Warning: src/a.ts changed since you last read it; the change was applied to its current text.
```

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
- **`multi_file_edit` has no AST/LSP matching** — `patch` adds declaration-level edits through the language server; structural pattern rewrites stay with `ast_replace`.
- **`patch` has no rename or move** — a diff that renames a file is rejected.
- **`patch` does not format or run tests** — formatting, import fixes, and a test run after the edit are deferred.

-----

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool holds no state between calls: each call resolves its paths, plans its edits, and hands the whole set to the transaction `ta-execution-safety` owns, so there is no package-local relationship for a companion to observe.

- `execute()` opens the `ctx.executionSafety` transaction before the first write and rolls every target back when any file is stale, missing, or unmatched.
- Each path is resolved and contained through `ctx.fs`, so a target outside the workspace fails before the transaction opens.
- `tests/tool.spec.ts` covers atomic apply, rollback, preview, match counting, and containment rejection.
