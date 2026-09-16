# Agent Note: The LSP seam gains document operations

Status: implemented

## Problem

The seam exposed four operations, every one of which answers about a cursor. That shape could not express the two questions an agent asks most often about a file it has just changed: does this still compile, and what is in here? Both fell back to text search, which cannot see a type error at all and spends a full read's tokens to recover a file's structure.

The request type blocked the extension. `LspQueryRequest.position` was required, and the closed `LspOperation` union had no room for an operation that answers about a document rather than a position. Adding one meant deciding what a request without a cursor looks like, and every consumer's `switch` had to keep compiling.

## Decision

`LspOperation` now names two families. `goToDefinition`, `findReferences`, `goToImplementation`, and `hover` answer about a cursor and require a position; `getDiagnostics` and `getFileOutline` answer about a whole document and carry none. `position` became optional, `isPositionalOperation` classifies an operation at runtime, and `LspQueryResult` gained `diagnostics` and `symbols` arms.

Four choices inside that shape carry the weight.

- **A cursor operation with no cursor is refused, not defaulted.** The provider throws `LSP_INVALID_QUERY` rather than sending `{ line: 0, character: 0 }`. A fabricated position answers about the wrong node and looks like a correct answer, which is worse than a failure.
- **Diagnostics and symbol kinds normalize to names.** The protocol encodes severity and kind as numbers; mapping them once here means no consumer, log, or rendered line carries `severity: 1`.
- **An absent diagnostic severity degrades to `error`.** The loud choice: a server that omitted the field gets its problem surfaced, not hidden.
- **The tool's outline value is flat, tagged with `depth`.** The tool schema DSL cannot express a recursive node, and the rendered text carries the nesting anyway. Flattening keeps one home for the hierarchy instead of duplicating it in the value and the rendering.

Diagnostics read the pull report's `full` form and treat both `unchanged` and a bare array as valid input. `unchanged` carries no items, so it normalizes to an empty list: this host keeps no previous result to reuse, and reporting a stale one would be a lie.

## Alternatives considered

**A separate tool for each document operation.** Rejected: both share the provider, the workspace root, the path handling, the caps, and the timeout, so a second tool would duplicate five decisions to vary two.

**Make `getFileOutline` return a nested tree in the tool value.** Rejected on evidence: the schema DSL has no self-reference, and the integration test forced the choice by failing to accept a recursive node type. The rendered text is where a reader needs the nesting.

**Keep `position` required and pass a sentinel for document operations.** Rejected: a sentinel cursor is the same fabrication the provider now refuses, only moved into the caller.

**Accumulate diagnostics across edits inside the seam.** Out of scope. A server's diagnostics are a property of the document it last parsed; accumulating them would require freshness rules the seam does not own, and the README records the limit rather than implying a guarantee.

## Consequences

A provider that does not implement the new operations keeps working: the capability check reports `LSP_UNSUPPORTED_OPERATION` only when a query actually asks for one, and the two new capability fields are optional.

The tool's `line` and `character` parameters became optional. The integration test caught this: the unit tests call `parseLspArgs` directly and never exercise the tool schema, so the schema kept `required: true` and every document query failed validation before reaching the handler. The integration test is the only place in the suite that goes through `ctx.tools.execute`, which is why it found it.

`docs/subsystems/lsp.md` carries `type-equiv` blocks for the changed types, so `verify-type-equiv` fails until the page matches the source; the Chinese counterpart's blocks stay byte-identical to the English ones so they reuse the same manifest entries rather than acquiring their own.

## Deferred

Call hierarchy needs a different schema and is not an operation here. Mutations — rename, code actions, formatting — need separate tools with preview, permission, and write-policy integration, which is the shape `ast_replace` and `multi_file_edit` already follow for edits.
