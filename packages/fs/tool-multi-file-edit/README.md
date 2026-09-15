---
description: "Atomic literal multi-file editing with explicit targets, bounded previews, and execution-safety rollback."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-multi-file-edit

English | [中文](README.zh.md)

## Summary

`multi_file_edit` applies one exact literal replacement to several explicitly named UTF-8 files. It opens an `ctx.executionSafety` transaction before the first write, uses guarded `ctx.fs.editText` operations, and restores every target if any file is stale, missing, or fails to match. It does not interpret regular expressions or claim AST semantics.

Use `lsp` first when symbol identity matters. Use this tool for a deliberately repeated textual change whose complete file list is already known. AST/LSP refactoring will be added as a separate provider.

## Behavior

- Maximum 100 explicit file entries.
- Duplicate paths are rejected before any write.
- Each `old_string` must be non-empty and differ from `new_string`.
- `replace_all` is false by default and can replace every literal occurrence per file.
- `preview` validates and applies the complete operation inside a transaction, then rolls it back and reports the affected paths without changing files.
- A successful result reports only the changed paths and count; the transaction owns the full rollback state.
- Filesystem sandbox and approval services continue to authorize the underlying writes.
