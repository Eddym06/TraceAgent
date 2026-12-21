/**
 * LSP seam vocabulary: the normalized request, provider, and result contracts. Types only — the
 * {@link LspError} taxonomy and the {@link LspProviderId} brand factory are runtime and live in
 * `index.ts`. Positions and ranges are zero-based UTF-16, matching the protocol; the model-facing
 * tool owns the one-based cursor convention. The seam exposes no protocol types, process or document
 * controls, or generic JSON-RPC escape hatch — only the nine semantic operations.
 * @module @eddym06/traceagent-lsp/types
 */

import type { LspProviderId } from './brand.ts'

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
export type LspOperation =
  | 'goToDefinition'
  | 'findReferences'
  | 'goToImplementation'
  | 'hover'
  | 'getDiagnostics'
  | 'getFileOutline'
  | 'findWorkspaceSymbols'
  | 'rename'
  | 'getCodeActions'

/** The operations whose request carries a {@link LspQueryRequest.position}. */
export type LspPositionalOperation = 'goToDefinition' | 'findReferences' | 'goToImplementation' | 'hover' | 'rename' | 'getCodeActions'

/** The operations that answer about a whole document and take no cursor. */
export type LspDocumentOperation = 'getDiagnostics' | 'getFileOutline'

/** The operations that answer about the whole workspace and take a query instead of a cursor. */
export type LspWorkspaceOperation = 'findWorkspaceSymbols'

const POSITIONAL_OPERATIONS: ReadonlySet<LspOperation> = new Set<LspPositionalOperation>([
  'goToDefinition', 'findReferences', 'goToImplementation', 'hover', 'rename', 'getCodeActions',
])

/**
 * Whether an operation answers about a cursor rather than a whole document or workspace.
 * @param operation - the operation to classify.
 * @returns true when the operation requires a position.
 */
export function isPositionalOperation(operation: LspOperation): operation is LspPositionalOperation {
  return POSITIONAL_OPERATIONS.has(operation)
}

/** A zero-based UTF-16 cursor coordinate, matching the LSP wire convention. */
export interface LspPosition {
  /** Zero-based line. */
  readonly line: number
  /** Zero-based UTF-16 code-unit offset within the line. */
  readonly character: number
}

/** A zero-based UTF-16 half-open range `[start, end)`. */
export interface LspRange {
  readonly start: LspPosition
  readonly end: LspPosition
}

/**
 * A caller's normalized query. `workspaceRoot` is caller-supplied, `languageId` comes from the
 * provider registration (not here), and consumers own timeouts and result limits — so no field
 * needs implementation defaulting and there is no `resolve()` step.
 *
 * `position` is present exactly for the positional operations. A caller that omits it for one of
 * those is misusing the seam and the provider rejects the request, because inventing a cursor would
 * silently answer about the wrong node.
 */
export interface LspQueryRequest {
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

/**
 * A request as a provider receives it: the caller's {@link LspQueryRequest} plus the `languageId`
 * the seam derived from the provider's extension mapping. The language id only synchronizes the
 * transient document; it does not participate in selection.
 */
export interface LspProviderQuery extends LspQueryRequest {
  /** The LSP language id for `filePath`, from this provider's extension mapping. */
  readonly languageId: string
}

/** One resolved location: a document URI and the range within it. */
export interface LspLocation {
  /** The target document URI (`file:` or otherwise), verbatim from the server. */
  readonly uri: string
  /** The range within the target document. */
  readonly range: LspRange
}

/** Normalized hover content, or `null` for no hover at the position. */
export interface LspHover {
  /** The normalized hover text (markdown or plaintext, provider-joined). */
  readonly contents: string
  /** The range the hover applies to, when the server supplied one. */
  readonly range?: LspRange
}

/** The LSP severity ladder, normalized to names so no consumer carries the numeric encoding. */
export type LspDiagnosticSeverity = 'error' | 'warning' | 'information' | 'hint'

/** One problem a server reports for a document. */
export interface LspDiagnostic {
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

/** The symbol kinds this seam names; an unknown protocol value becomes `'other'`. */
export type LspSymbolKind =
  | 'file' | 'module' | 'namespace' | 'package' | 'class' | 'method' | 'property' | 'field'
  | 'constructor' | 'enum' | 'interface' | 'function' | 'variable' | 'constant' | 'struct'
  | 'event' | 'operator' | 'typeParameter' | 'other'

/** One named node in a document's outline. */
export interface LspDocumentSymbol {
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

/** One replacement inside a document: the zero-based UTF-16 range and the text that replaces it. */
export interface LspTextEdit {
  readonly range: LspRange
  readonly newText: string
}

/** Every replacement a workspace edit makes in one document, in server order. */
export interface LspFileEdit {
  /** The document URI, verbatim from the server. */
  readonly uri: string
  /** The replacements; their ranges refer to the document before any of them is applied. */
  readonly edits: readonly LspTextEdit[]
}

/**
 * One code action a server offers at a cursor: a quick fix, a refactoring, or a source action. An
 * action is applicable when it carries `changes` and is neither `disabled` nor `command`-only.
 */
export interface LspCodeAction {
  /** The server's title, which also identifies the action in a later `actionTitle` request. */
  readonly title: string
  /** The action kind (`quickfix`, `refactor.extract`, `source.organizeImports`, …), when supplied. */
  readonly kind?: string
  /** Whether the server marks it as the preferred fix. */
  readonly preferred: boolean
  /** The text edits it makes, when the server supplied or resolved them. */
  readonly changes?: readonly LspFileEdit[]
  /** True when the action runs a server command, which this seam does not execute. */
  readonly command: boolean
  /** The server's reason the action cannot run now, when it offers it disabled. */
  readonly disabled?: string
}

/** One symbol a workspace-wide search found. */
export interface LspWorkspaceSymbol {
  /** The symbol's name as the server reports it. */
  readonly name: string
  /** The symbol's kind, normalized from the protocol's numeric encoding. */
  readonly kind: LspSymbolKind
  /** The document that declares it, verbatim from the server. */
  readonly uri: string
  /** The declaration's range, when the server resolved one. */
  readonly range?: LspRange
  /** The enclosing symbol's name (class, namespace, module), when the server supplied one. */
  readonly containerName?: string
}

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
export type LspQueryResult =
  | { readonly kind: 'locations'; readonly locations: readonly LspLocation[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'hover'; readonly hover: LspHover | null }
  | { readonly kind: 'diagnostics'; readonly diagnostics: readonly LspDiagnostic[] }
  | { readonly kind: 'symbols'; readonly symbols: readonly LspDocumentSymbol[] }
  | { readonly kind: 'workspaceSymbols'; readonly symbols: readonly LspWorkspaceSymbol[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'workspaceEdit'; readonly changes: readonly LspFileEdit[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'codeActions'; readonly actions: readonly LspCodeAction[]; readonly resolvedWorkspaceUri: string }

/**
 * A language-server backend registered on `ctx.lsp`. Each provider owns a stable {@link
 * LspProviderId} and an extension-to-language-id map (lowercase, leading-dot keys).
 * `findReferences` always includes declarations — the provider enforces this internally; callers
 * get no flag.
 */
export interface LspProvider {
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

/**
 * The LSP capability seam (`ctx.lsp`). Owns provider registration/selection and normalized query
 * execution; exposes exactly the nine operations and no protocol escape hatch.
 */
export interface LspService {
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
