# Agent Note: `getDiagnostics` falls back to pushed diagnostics

Status: implemented

## Problem

`lsp` maps `getDiagnostics` onto the pull request `textDocument/diagnostic`. `typescript-language-server`, the server this repository launches for TypeScript workspaces, does not implement pull diagnostics: it sends `textDocument/publishDiagnostics` notifications after `didOpen`. Against that server the operation failed every time with `LSP_UNSUPPORTED_OPERATION`, so the tool the model reaches for after an edit was unusable in the most common workspace.

## Decision

`LspInstance.query` detects a `getDiagnostics` query against a server that does not advertise `diagnosticProvider` and answers it from the pushed notifications instead.

- **Subscribe before `didOpen`.** A server may publish on the write callback, so the collector is constructed first and disposed in the same `finally` that closes the document.
- **Settle on silence, not on the first publication.** The collector keeps the latest publication for the document and resolves after `pushDiagnosticsQuietMs` of silence following at least one publication, or at `pushDiagnosticsTimeoutMs` with whatever it last saw. A server that publishes the parse errors first and the semantic errors a moment later therefore returns the semantic set; resolving on the first notification would report a partial answer as the answer.
- **A silent server yields an empty list, not an error.** No publication within the budget means the server has nothing to report yet, which is the same fact the pull path reports with an empty `items` array.
- **Notifications match the document, not the URI string.** `typescript-language-server` publishes `file:///c%3A/dir/a.ts` for the opened `file:///C:/dir/a.ts`; `sameDocumentUri` folds percent-encoding and drive-letter case so a differently spelled URI still counts as the opened document.
- **Both timings are validated `Config` fields.** A deployment with a slow server widens the quiet window or the budget from cordis.yml instead of patching constants.

## Alternatives considered

**Add a new `diagnostics` operation and leave `getDiagnostics` unsupported.** Rejected: the capability seam already names the operation, and the model asks for diagnostics after an edit regardless of which protocol the server speaks. A second operation would expose the transport's shape to the caller.

**Wait a fixed interval and read whatever arrived.** Rejected: too short loses the semantic pass, too long delays every query. A quiet window after the latest publication scales with the server's own behaviour.

**Reject the query when the server publishes nothing.** Rejected: "nothing yet" and "no problems" are indistinguishable to the client, and an error would make a clean file look like a failure.

## Consequences

`packages/lsp/lsp-stdio/src/push-diagnostics.ts` owns the collection and `translate.ts` owns the URI folding and the notification filter; `instance.ts` chooses between the push and pull paths from the advertised capabilities.

`config-catalog.md` gained the two timing fields, so the generated catalog was refreshed in the same change. The [Spanish README](../../../../packages/lsp/lsp-stdio/README.es.md) documents the fallback beside the English one.

Tests cover a publication after the open, a later publication replacing an earlier one, a silent server timing out with an empty list, a publication for a different document being ignored, percent-encoding and drive-letter differences matching, and a connection failure rejecting the query. The full `lsp-stdio` suite passes (167 tests).
