/**
 * The subset of LSP wire types this generic host reads and writes: initialize capabilities, the four
 * request results (`Location`, `LocationLink`, `Hover`), and the `textDocumentSync` shapes used to
 * decide transient-open support. Types only. Fields absent from a real server payload stay optional;
 * the translation layer normalizes them into the seam's closed unions.
 * @module @eddym06/traceagent-lsp-stdio/protocol
 */

/** A zero-based UTF-16 position on the wire (the protocol's `Position`). */
export interface WirePosition {
  readonly line: number
  readonly character: number
}

/** A wire range (`Range`). */
export interface WireRange {
  readonly start: WirePosition
  readonly end: WirePosition
}

/** A `Location`: a document URI plus a range. */
export interface WireLocation {
  readonly uri: string
  readonly range: WireRange
}

/** A `LocationLink`: the target uri plus the selection range to focus. */
export interface WireLocationLink {
  readonly targetUri: string
  readonly targetSelectionRange: WireRange
  readonly targetRange?: WireRange
}

/** A `MarkupContent` hover body (`markdown` or `plaintext`). */
export interface WireMarkupContent {
  readonly kind: 'markdown' | 'plaintext'
  readonly value: string
}

/** A `MarkedString` object form (`{ language, value }`); the string form is a bare `string`. */
export interface WireMarkedStringObject {
  readonly language: string
  readonly value: string
}

/** One `MarkedString`: a raw string or a language-tagged code block. */
export type WireMarkedString = string | WireMarkedStringObject

/** A `Hover`: contents in any of the protocol's three encodings, plus an optional range. */
export interface WireHover {
  readonly contents: WireMarkupContent | WireMarkedString | readonly WireMarkedString[]
  readonly range?: WireRange
}

/** One `Diagnostic` item. `severity` is the numeric ladder (`1` Error … `4` Hint); `code` may be either type. */
export interface WireDiagnostic {
  readonly range: WireRange
  readonly severity?: number
  readonly message: string
  readonly source?: string
  readonly code?: string | number
}

/**
 * The pull-diagnostics response. The protocol has three kinds; `full` carries the items and
 * `unchanged` answers that the previous result still holds, which this host reports as an empty
 * list rather than a stale one, because it never keeps a previous result to reuse.
 */
export interface WireDocumentDiagnosticReport {
  readonly kind?: string
  readonly items?: readonly WireDiagnostic[]
}

/** The `textDocument/publishDiagnostics` notification params; every field is untrusted wire data. */
export interface WirePublishDiagnosticsParams {
  readonly uri?: unknown
  readonly version?: number
  readonly diagnostics?: unknown
}

/** One `DocumentSymbol`, whose `children` nest. `kind` is the numeric symbol ladder. */
export interface WireDocumentSymbol {
  readonly name: string
  readonly kind: number
  readonly range: WireRange
  readonly selectionRange?: WireRange
  readonly detail?: string
  readonly children?: readonly WireDocumentSymbol[]
}

/**
 * One `SymbolInformation`, the flat alternative a server may return instead of `DocumentSymbol[]`.
 * It carries no children, so normalization reads it as a leaf.
 */
export interface WireSymbolInformation {
  readonly name: string
  readonly kind: number
  readonly location: WireLocation
}

/**
 * One `WorkspaceSymbol` (LSP 3.17), the newer answer to `workspace/symbol`: its `location` may carry
 * only a `uri` when the server resolves the range lazily.
 */
export interface WireWorkspaceSymbol {
  readonly name: string
  readonly kind: number
  readonly location: { readonly uri: string; readonly range?: WireRange }
  readonly containerName?: string
}

/** One `TextEdit`: the range it replaces and the replacement text. */
export interface WireTextEdit {
  readonly range: WireRange
  readonly newText: string
}

/** One `TextDocumentEdit` inside `WorkspaceEdit.documentChanges`. */
export interface WireTextDocumentEdit {
  readonly textDocument: { readonly uri: string; readonly version?: number | null }
  readonly edits: readonly WireTextEdit[]
}

/** The `WorkspaceEdit` a `textDocument/rename` answers with, and a code action carries. */
export interface WireWorkspaceEdit {
  readonly changes?: Readonly<Record<string, readonly WireTextEdit[]>>
  readonly documentChanges?: readonly unknown[]
}

/**
 * One entry of a `textDocument/codeAction` answer: a `CodeAction`, or the legacy bare `Command`
 * (`title` plus a string `command`). `data` is opaque server state for `codeAction/resolve`.
 */
export interface WireCodeAction {
  readonly title: string
  readonly kind?: string
  readonly isPreferred?: boolean
  readonly edit?: WireWorkspaceEdit
  readonly command?: unknown
  readonly disabled?: { readonly reason?: string }
  readonly data?: unknown
}

/** The legacy enum form of `textDocumentSync` (`0` None, `1` Full, `2` Incremental). */
export type WireTextDocumentSyncKind = 0 | 1 | 2

/** The options form of `textDocumentSync` (`{ openClose, change }`). */
export interface WireTextDocumentSyncOptions {
  readonly openClose?: boolean
  readonly change?: WireTextDocumentSyncKind
}

/** A `ServerCapabilities.provider` slot: a boolean or an options object (both mean "supported"). */
export type WireProviderCapability = boolean | Record<string, unknown> | undefined

/** The `ServerCapabilities` fields this host inspects. */
export interface WireServerCapabilities {
  readonly positionEncoding?: string
  readonly textDocumentSync?: WireTextDocumentSyncKind | WireTextDocumentSyncOptions
  readonly definitionProvider?: WireProviderCapability
  readonly referencesProvider?: WireProviderCapability
  readonly implementationProvider?: WireProviderCapability
  readonly hoverProvider?: WireProviderCapability
  /** Advertised as a boolean or a `DiagnosticOptions`/registration object; both mean supported. */
  readonly diagnosticProvider?: WireProviderCapability
  readonly documentSymbolProvider?: WireProviderCapability
  readonly workspaceSymbolProvider?: WireProviderCapability
  readonly renameProvider?: WireProviderCapability
  /** A boolean or `CodeActionOptions`; `resolveProvider: true` enables `codeAction/resolve`. */
  readonly codeActionProvider?: WireProviderCapability
}

/** The `initialize` result envelope. */
export interface WireInitializeResult {
  readonly capabilities: WireServerCapabilities
}
