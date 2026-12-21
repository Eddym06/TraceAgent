# LSP navigation

English | [中文](lsp.zh.md)

The LSP seam — a [capability seam](../glossary.md#capability-seam) exposing semantic code navigation on one `ctx.lsp` service, split across packages: Service Definition ([ta-lsp](../../packages/lsp/lsp), `ctx.lsp` + the provider registry), a generic Service Provider ([ta-lsp-stdio](../../packages/lsp/lsp-stdio), a configured stdio language-server host), the shipped server catalog ([ta-lsp-defaults](../../packages/lsp/lsp-defaults), a packaged TypeScript server plus PATH-detected optional ones), and Consumer ([ta-tool-lsp](../../packages/lsp/tool-lsp), the `lsp`, `impact`, `lsp_rename`, and `lsp_code_action` tool schemas). LSP is **one optional capability**, not part of the agent-loop spine — so its vocabulary lives here, not in [core.md](core.md). A provider swap does not change how the model asks for navigation.

Source: [`packages/lsp/lsp/src/types.ts`](../../packages/lsp/lsp/src/types.ts)

## Operations and coordinates

The seam exposes nine semantic queries over three families; the union is closed, so adding one is a compile-enforced change across the seam, providers, and the tool. Six answer about a cursor — `goToDefinition`, `findReferences`, `goToImplementation`, `hover`, `rename`, which also carries `newName`, and `getCodeActions`, which may carry the `actionTitle` of the one action to resolve. Two answer about a whole document — `getDiagnostics` and `getFileOutline`. One answers about the whole workspace — `findWorkspaceSymbols`, which carries a `query` and uses its file only to pick the server. `rename` and `getCodeActions` only compute workspace edits; the seam never writes or runs a server command, so the `lsp_rename` and `lsp_code_action` tools apply an edit through `ctx.fs` inside an `executionSafety` transaction, and a server-initiated `workspace/applyEdit` stays rejected. Positions and ranges are zero-based UTF-16, matching the protocol; the model-facing tool owns the one-based cursor convention and converts on the way in and out.

```ts type-equiv
/**
 * The semantic queries the seam and model expose. A closed union: adding an operation is a
 * compile-enforced change across the seam, providers, and the tool. Call hierarchy is not an
 * operation here; it needs a different schema.
 *
 * Three families share this union. `goToDefinition`, `findReferences`, `goToImplementation`,
 * `hover`, `rename`, and `getCodeActions` answer about a CURSOR, so their request carries a
 * `position` (and `rename` a `newName`). `getDiagnostics` and `getFileOutline` answer about a WHOLE DOCUMENT, so their
 * request carries a file and no cursor. `findWorkspaceSymbols` answers about the WHOLE WORKSPACE:
 * its request carries a `query`, and its file only selects the server and the project it loads.
 *
 * `rename` and `getCodeActions` only compute edits; the seam never writes a file and never runs a
 * server command, so a caller applies a returned workspace edit through its own filesystem path.
 */
type LspOperation =
  | 'goToDefinition'
  | 'findReferences'
  | 'goToImplementation'
  | 'hover'
  | 'getDiagnostics'
  | 'getFileOutline'
  | 'findWorkspaceSymbols'
  | 'rename'
  | 'getCodeActions'
```

`isPositionalOperation` classifies an operation at runtime, so a provider can branch without repeating the family list. The provider rejects a positional request that arrives without a cursor instead of substituting `{ line: 0, character: 0 }`, because a fabricated position would answer about the wrong node.

### The impact walk

`ta-tool-lsp` registers a second read-only tool, `impact`, that answers how far a change reaches. It adds no operation to the seam: it alternates `findReferences`, which reports the sites that mention a symbol, with `getFileOutline`, which names the innermost symbol containing each site. That name is what the next hop asks about, so the walk continues outward to the callers of the callers — the fact a single reference list cannot express, because a reference is a coordinate rather than a symbol.

Composing the two also makes the walk wider than a call graph: every reference is a step, so an import, a type-only use, or a reassignment is reported as impact even though none is a call. The traversal is breadth-first, so a reached symbol's distance is the shortest hop count and the report is ordered nearest first; identity is the document plus the identifier's start, so a mutually recursive graph terminates. Documents are identified by path throughout, converted from the location URIs through the provider's canonical workspace URI.

Because a walk can stop early or fail partway, the result carries that explicitly: a `truncated` flag when the symbol cap was reached, and the names of documents whose references or outline could not be read. An impact report that omitted that would read as "nothing else is affected".

```ts type-equiv
/** A zero-based UTF-16 cursor coordinate, matching the LSP wire convention. */
interface LspPosition {
  /** Zero-based line. */
  readonly line: number
  /** Zero-based UTF-16 code-unit offset within the line. */
  readonly character: number
}
```

```ts type-equiv
/** A zero-based UTF-16 half-open range `[start, end)`. */
interface LspRange {
  readonly start: LspPosition
  readonly end: LspPosition
}
```

## Request

`workspaceRoot` is caller-supplied, `languageId` comes from the provider's registration (not the request), and consumers own timeouts and result limits — so no field needs implementation defaulting and there is no `resolve()` step. `position` is present exactly for the positional family. The provider receives the caller's request plus the derived `languageId`, which only synchronizes the transient document and never participates in selection.

```ts type-equiv
/**
 * A caller's normalized query. `workspaceRoot` is caller-supplied, `languageId` comes from the
 * provider registration (not here), and consumers own timeouts and result limits — so no field
 * needs implementation defaulting and there is no `resolve()` step.
 *
 * `position` is present exactly for the positional operations. A caller that omits it for one of
 * those is misusing the seam and the provider rejects the request, because inventing a cursor would
 * silently answer about the wrong node.
 */
interface LspQueryRequest {
  /** Which semantic query to run. */
  readonly operation: LspOperation
  /** The source file to query (relative to `workspaceRoot` or absolute; the provider canonicalizes). */
  readonly filePath: string
  /** The zero-based UTF-16 cursor position; required for the positional operations, absent otherwise. */
  readonly position?: LspPosition
  /** The new identifier; required for `rename`, absent otherwise. */
  readonly newName?: string
  /** The symbol search text; required for `findWorkspaceSymbols`, absent otherwise. */
  readonly query?: string
  /**
   * For `getCodeActions`, the title of the one action to resolve and return; absent lists every
   * action at the cursor without resolving any.
   */
  readonly actionTitle?: string
  /** The workspace root the provider resolves against and indexes; required, never defaulted. */
  readonly workspaceRoot: string
}
```

```ts type-equiv
/**
 * A request as a provider receives it: the caller's {@link LspQueryRequest} plus the `languageId`
 * the seam derived from the provider's extension mapping. The language id only synchronizes the
 * transient document; it does not participate in selection.
 */
interface LspProviderQuery extends LspQueryRequest {
  /** The LSP language id for `filePath`, from this provider's extension mapping. */
  readonly languageId: string
}
```

## Result

A CLOSED discriminated union with six arms: navigation operations normalize to `locations`, `hover` to content or `null`, `getDiagnostics` to a diagnostic list, `getFileOutline` to a document's symbol tree, `findWorkspaceSymbols` to a flat symbol list, and `rename` to per-document text edits. A rename edit that would create, rename, or delete a file is rejected as malformed, because applying it would leave the transaction's file set. Consumers `switch` on `kind` to exhaustiveness so a new arm breaks compilation until handled. `findReferences` always includes declarations — the provider enforces this internally, so callers get no flag. The `locations` variant carries `resolvedWorkspaceUri`, the provider's canonical workspace `file:` URI. A caller relativizing location URIs uses that coordinate rather than applying host-platform path rules to the possibly-symlinked request root.

Diagnostics and symbol kinds normalize the protocol's numeric ladders to names, so no consumer carries the encoding. An absent diagnostic severity becomes `error`, which is the loud choice; an unknown symbol kind becomes `other`.

```ts type-equiv
/** One resolved location: a document URI and the range within it. */
interface LspLocation {
  /** The target document URI (`file:` or otherwise), verbatim from the server. */
  readonly uri: string
  /** The range within the target document. */
  readonly range: LspRange
}
```

```ts type-equiv
/** Normalized hover content, or `null` for no hover at the position. */
interface LspHover {
  /** The normalized hover text (markdown or plaintext, provider-joined). */
  readonly contents: string
  /** The range the hover applies to, when the server supplied one. */
  readonly range?: LspRange
}
```

```ts type-equiv
/** One problem a server reports for a document. */
interface LspDiagnostic {
  /** Where the problem is. */
  readonly range: LspRange
  /** How serious it is, normalized from the protocol's numeric severity. */
  readonly severity: LspDiagnosticSeverity
  /** The server's message, verbatim. */
  readonly message: string
  /** The producer's name, when the server supplied one. */
  readonly source?: string
  /** The producer's own code, rendered as text so a number and a string are handled alike. */
  readonly code?: string
}
```

```ts type-equiv
/** One named node in a document's outline. */
interface LspDocumentSymbol {
  /** The symbol's name as the server reports it. */
  readonly name: string
  /** The symbol's kind, normalized from the protocol's numeric encoding. */
  readonly kind: LspSymbolKind
  /** The symbol's full extent, including its body. */
  readonly range: LspRange
  /** The identifier's own extent, which is the range a cursor query should use. */
  readonly selectionRange: LspRange
  /** Extra type or signature text the server supplied. */
  readonly detail?: string
  /** Nested symbols, in server order; empty when the symbol has none. */
  readonly children: readonly LspDocumentSymbol[]
}
```

```ts type-equiv
/**
 * The closed result union. Navigation operations (`goToDefinition`, `findReferences`,
 * `goToImplementation`) normalize to `locations`; `hover` normalizes to content or `null`;
 * `getDiagnostics` normalizes to a list of problems; `getFileOutline` normalizes to a document's
 * symbol tree; `findWorkspaceSymbols` normalizes to a flat symbol list; `rename` normalizes to the
 * per-document text edits that would apply it (empty when nothing can be renamed); `getCodeActions`
 * normalizes to the actions at the cursor, or to the one resolved action an `actionTitle` names
 * (empty when the server no longer offers it). Consumers
 * `switch` on `kind` to exhaustiveness so a new arm breaks compilation until handled.
 *
 * The `locations` variant carries `resolvedWorkspaceUri`: the provider's canonical `file:` URI for
 * the request's workspace root. A caller that relativizes location URIs MUST use this, not parse the
 * request's possibly symlinked process path with host-platform rules; the execution platform may
 * differ from the caller's.
 */
type LspQueryResult =
  | { readonly kind: 'locations'; readonly locations: readonly LspLocation[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'hover'; readonly hover: LspHover | null }
  | { readonly kind: 'diagnostics'; readonly diagnostics: readonly LspDiagnostic[] }
  | { readonly kind: 'symbols'; readonly symbols: readonly LspDocumentSymbol[] }
  | { readonly kind: 'workspaceSymbols'; readonly symbols: readonly LspWorkspaceSymbol[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'workspaceEdit'; readonly changes: readonly LspFileEdit[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'codeActions'; readonly actions: readonly LspCodeAction[]; readonly resolvedWorkspaceUri: string }
```

## Provider and service

A provider owns a stable branded `id` and an exclusive lowercase leading-dot extension map. `registerProvider` reserves the id and every extension atomically — an invalid or conflicting registration publishes nothing — and its disposer releases all reservations. Selection is per query and order-independent; no match throws `LspError` `LSP_UNAVAILABLE`. The seam exposes no protocol types, process/document controls, or generic JSON-RPC escape hatch.

```ts type-equiv
/**
 * A language-server backend registered on `ctx.lsp`. Each provider owns a stable {@link
 * LspProviderId} and an extension-to-language-id map (lowercase, leading-dot keys).
 * `findReferences` always includes declarations — the provider enforces this internally; callers
 * get no flag.
 */
interface LspProvider {
  /** Stable provider identity, reserved atomically with the extension mappings. */
  readonly id: LspProviderId
  /** Lowercase leading-dot extension → LSP language id (e.g. `{ '.ts': 'typescript' }`). */
  readonly extensionToLanguage: Readonly<Record<string, string>>
  /**
   * Run one query. The seam has already selected this provider and derived `languageId`.
   * @param request - the resolved provider query (caller request + derived language id).
   * @param signal - optional cancellation; the provider stops its own work when it aborts.
   * @returns the normalized, closed-union result.
   */
  query(request: LspProviderQuery, signal?: AbortSignal): Promise<LspQueryResult>
}
```

```ts type-equiv
/**
 * The LSP capability seam (`ctx.lsp`). Owns provider registration/selection and normalized query
 * execution; exposes exactly the nine operations and no protocol escape hatch.
 */
interface LspService {
  /**
   * Register a provider, atomically reserving its id and every normalized extension. Any conflict
   * or invalid input publishes nothing and throws `LspError`; the returned disposer releases all
   * reservations. Disposed with the calling fiber.
   * @param provider - the backend to register.
   * @returns a synchronous disposer releasing the id and all extension reservations.
   */
  registerProvider(provider: LspProvider): () => void
  /**
   * Select a provider by the file's extension and run one query. Selection is per-query and
   * order-independent; no match throws `LspError` `LSP_UNAVAILABLE`.
   * @param request - the normalized query.
   * @param signal - optional cancellation forwarded to the selected provider.
   * @returns the normalized, closed-union result.
   */
  query(request: LspQueryRequest, signal?: AbortSignal): Promise<LspQueryResult>
}
```

`LspProviderId` is the seam's branded id (`Branded<'LspProviderId'>` from [ta-brand](../../packages/util/brand)); `LspError` extends `HarnessError` with stable codes such as `LSP_INVALID_PROVIDER`, `LSP_CONFLICT`, `LSP_UNAVAILABLE`, `LSP_DISPOSED`, `LSP_UNSUPPORTED_OPERATION`, and `LSP_MALFORMED_RESPONSE`, which callers route on instead of parsing `message`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxlsp--lspservice"></a>

### `ctx.lsp` — `LspService`

The LSP capability seam (`ctx.lsp`). Owns provider registration/selection and normalized query execution; exposes exactly the nine operations and no protocol escape hatch.

```ts cordis-catalog
/**
 * Register a provider, atomically reserving its id and every normalized extension. Any conflict
 * or invalid input publishes nothing and throws `LspError`; the returned disposer releases all
 * reservations. Disposed with the calling fiber.
 * @param provider - the backend to register.
 * @returns a synchronous disposer releasing the id and all extension reservations.
 */
registerProvider(provider: LspProvider): () => void

/**
 * Select a provider by the file's extension and run one query. Selection is per-query and
 * order-independent; no match throws `LspError` `LSP_UNAVAILABLE`.
 * @param request - the normalized query.
 * @param signal - optional cancellation forwarded to the selected provider.
 * @returns the normalized, closed-union result.
 */
query(request: LspQueryRequest, signal?: AbortSignal): Promise<LspQueryResult>
```

Source: [`packages/lsp/lsp/src/types.ts`](../../packages/lsp/lsp/src/types.ts)
<!-- END GENERATED cordis-surface -->
