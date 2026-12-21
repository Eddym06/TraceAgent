# Agent Note: Code actions through the LSP seam and `lsp_code_action`

Status: implemented

## Problem

`PLAN.md` (Fase 3) left general workspace edits unpublished: `lsp_rename` applied the one edit a rename computes, but the server's code actions (quick fixes for a diagnostic, extract and inline refactorings, organize imports) were unreachable. An agent fixing a reported problem had to rewrite by hand what the server could compute exactly.

## Decision

- `packages/lsp/lsp` adds a ninth, cursor-based operation, `getCodeActions`, and an optional request field, `actionTitle`. The result is `{ kind: 'codeActions', actions, resolvedWorkspaceUri }`; each `LspCodeAction` carries its title, kind, preference, optional `changes` (per-document text edits), whether it runs a command, and a disabled reason. The seam still never writes a file or runs a command.
- `packages/lsp/lsp-stdio` collects the document's diagnostics first (pull `textDocument/diagnostic` when the server offers it, otherwise the push collector), sends `textDocument/codeAction` with the raw diagnostics on the cursor line so the server reads back its own `data`, and normalizes `CodeAction` and legacy `Command` entries. With `actionTitle` it returns only that action, resolving its edit through `codeAction/resolve` when the server advertises `resolveProvider` and left the edit out. The client advertises literal kinds, `isPreferred`, `disabled`, `data`, and resolve support for `edit`. `normalizeWorkspaceEdit` names the operation in its errors.
- `packages/lsp/tool-lsp` extracts the rename's plan-then-publish path into `planWorkspaceEdit`, which both `lsp_rename` and the new `lsp_code_action` use: one `executionSafety` transaction, version-guarded writes, `editValidation`, rollback, and the `maxRenameFiles` and `maxRenameFileBytes` limits. `lsp_code_action` lists actions without resolving any, and applies one by exact title after re-querying, so it acts on what the server offers now. Disabled and command-only actions are refused; an action with both an edit and a command applies the edit and reports the skipped command.
- `session-checkpoint-policy` tracks `lsp_code_action` as `fs-tracked`, and `edit-diagnostics` checks the files it writes by default, the same as `lsp_rename`.

## Alternatives considered

**Run server commands through `workspace/executeCommand` and accept `workspace/applyEdit`.** Rejected: a command can do anything the server allows, outside the transaction, the version guard, and validation, and the provider deliberately rejects `workspace/applyEdit`.

**Resolve every listed action eagerly.** Rejected: resolving a refactoring computes its full edit, which is slow for servers like `typescript-language-server` and wasted on actions the agent never picks.

**Select an action by index instead of title.** Rejected: indexes shift when the file or diagnostics change between the list and the apply; a title either still matches or fails loud.

## Consequences

Agents can apply quick fixes and refactorings with the same all-or-nothing guarantee as a rename. A code action query waits for push diagnostics on servers without pull diagnostics, bounded by the existing push-diagnostics budget. Selections wider than a cursor and source actions that only exist as commands are not covered. Unit coverage: `packages/lsp/tool-lsp/tests/code-action.spec.ts`, `packages/lsp/lsp-stdio/tests/instance.spec.ts`, and `packages/lsp/lsp-stdio/tests/translate.spec.ts`.
