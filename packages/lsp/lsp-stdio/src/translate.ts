/**
 * Pure protocol translation for the local host: what the server's capabilities allow, and how its
 * `Location`/`LocationLink`/`Hover` payloads normalize into the seam's closed result unions. No I/O
 * or process state — every function here is a pure transform, which the fake-stdio tests pin exactly.
 * @module @eddym06/traceagent-lsp-stdio/translate
 */

import type {
  LspCodeAction,
  LspDiagnostic,
  LspDiagnosticSeverity,
  LspDocumentSymbol,
  LspFileEdit,
  LspHover,
  LspLocation,
  LspOperation,
  LspRange,
  LspSymbolKind,
  LspTextEdit,
  LspWorkspaceSymbol,
} from '@eddym06/traceagent-lsp'
import { LspError } from '@eddym06/traceagent-lsp'
import { assertNever } from '@eddym06/traceagent-util-values'
import type {
  WireCodeAction,
  WireDiagnostic,
  WireDocumentDiagnosticReport,
  WireDocumentSymbol,
  WireHover,
  WireLocation,
  WireLocationLink,
  WireMarkedString,
  WireProviderCapability,
  WirePublishDiagnosticsParams,
  WirePosition,
  WireRange,
  WireServerCapabilities,
  WireSymbolInformation,
  WireTextDocumentEdit,
  WireTextDocumentSyncKind,
  WireTextEdit,
  WireWorkspaceEdit,
  WireWorkspaceSymbol,
} from './protocol.ts'

/**
 * The request method for each LSP operation.
 * @param operation - the LSP operation to map.
 * @returns the LSP request method name.
 */
export function requestMethod(operation: LspOperation): string {
  switch (operation) {
    case 'goToDefinition': return 'textDocument/definition'
    case 'findReferences': return 'textDocument/references'
    case 'goToImplementation': return 'textDocument/implementation'
    case 'hover': return 'textDocument/hover'
    case 'getDiagnostics': return 'textDocument/diagnostic'
    case 'getFileOutline': return 'textDocument/documentSymbol'
    case 'findWorkspaceSymbols': return 'workspace/symbol'
    case 'rename': return 'textDocument/rename'
    case 'getCodeActions': return 'textDocument/codeAction'
    /* v8 ignore next -- exhaustive over the closed LspOperation union; unreachable. */
    default: return assertNever(operation, 'requestMethod')
  }
}

/** The `ServerCapabilities` provider field backing each operation. */
function capabilityValue(capabilities: WireServerCapabilities, operation: LspOperation): WireProviderCapability {
  switch (operation) {
    case 'goToDefinition': return capabilities.definitionProvider
    case 'findReferences': return capabilities.referencesProvider
    case 'goToImplementation': return capabilities.implementationProvider
    case 'hover': return capabilities.hoverProvider
    case 'getDiagnostics': return capabilities.diagnosticProvider
    case 'getFileOutline': return capabilities.documentSymbolProvider
    case 'findWorkspaceSymbols': return capabilities.workspaceSymbolProvider
    case 'rename': return capabilities.renameProvider
    case 'getCodeActions': return capabilities.codeActionProvider
    /* v8 ignore next -- exhaustive over the closed LspOperation union; unreachable. */
    default: return assertNever(operation, 'capabilityValue')
  }
}

/** A provider capability is present when the server sent `true` or an options object (not `false`/absent). */
function supportsCapability(value: WireProviderCapability): boolean {
  if (value === undefined) return false
  if (typeof value === 'boolean') return value
  return true
}

/**
 * Whether the server advertises the requested operation.
 * @param capabilities - the server's `initialize` capabilities.
 * @param operation - the LSP operation to check.
 * @returns true when the corresponding provider capability is present.
 */
export function supportsOperation(capabilities: WireServerCapabilities, operation: LspOperation): boolean {
  return supportsCapability(capabilityValue(capabilities, operation))
}

/**
 * Whether the operation must be answered from `textDocument/publishDiagnostics` notifications:
 * `getDiagnostics` against a server that does not advertise the pull `diagnosticProvider`.
 * @param capabilities - the server's `initialize` capabilities.
 * @param operation - the LSP operation to check.
 * @returns true for `getDiagnostics` without pull support.
 */
export function usesPushDiagnostics(capabilities: WireServerCapabilities, operation: LspOperation): boolean {
  return operation === 'getDiagnostics' && !supportsOperation(capabilities, operation)
}

/** Identity of a document URI independent of percent-encoding and drive-letter case. */
function documentUriKey(uri: string): string {
  try {
    return parseDocumentUriKey(uri)
  } catch {
    // `new URL` or `decodeURIComponent` rejected untrusted server text; the raw text is the only
    // identity left, so it matches only an identical string.
    return uri
  }
}

/** Parse, decode, and drive-letter-fold a URI; throws on malformed URI text. */
function parseDocumentUriKey(uri: string): string {
  const parsed = new URL(uri)
  const path = decodeURIComponent(parsed.pathname).replace(/^\/([A-Za-z]):/, (_match, drive: string) => `/${drive.toLowerCase()}:`)
  return `${parsed.protocol}//${parsed.host}${path}`
}

/**
 * Whether two document URIs name the same file. Servers re-encode URIs they echo: for example
 * `typescript-language-server` publishes `file:///c%3A/dir/a.ts` for the opened `file:///C:/dir/a.ts`.
 * @param left - one URI.
 * @param right - the other URI.
 * @returns true when percent-encoding and drive-letter case are the only differences.
 */
export function sameDocumentUri(left: string, right: string): boolean {
  return documentUriKey(left) === documentUriKey(right)
}

/**
 * Read the diagnostics of a `textDocument/publishDiagnostics` notification for one document.
 * @param params - the untrusted notification params.
 * @param uri - the opened document's URI.
 * @returns the raw diagnostics array for `uri`, or `undefined` for another document or a malformed notification.
 */
export function publishedDiagnosticsFor(params: unknown, uri: string): readonly unknown[] | undefined {
  if (params === null || typeof params !== 'object') return undefined
  const record = params as WirePublishDiagnosticsParams
  if (typeof record.uri !== 'string' || !Array.isArray(record.diagnostics)) return undefined
  return sameDocumentUri(record.uri, uri) ? record.diagnostics : undefined
}

/**
 * Whether a `textDocumentSync` value permits the transient `didOpen`/`didClose` this host relies on.
 * The legacy enum form implies open/close for `Full`/`Incremental`; the options form requires an
 * explicit `openClose: true`, because the protocol defaults an omitted `openClose` to false.
 * @param sync - the server's advertised `textDocumentSync` capability.
 * @returns true when transient open/close is supported.
 */
export function supportsTransientOpen(sync: WireServerCapabilities['textDocumentSync']): boolean {
  if (sync === undefined) return false
  if (typeof sync === 'number') return isOpenCloseKind(sync)
  return sync.openClose === true
}

/** Legacy enum: `Full` (1) or `Incremental` (2) imply open/close support; `None` (0) does not. */
function isOpenCloseKind(kind: WireTextDocumentSyncKind): boolean {
  return kind === 1 || kind === 2
}

/**
 * Normalize the negotiated position encoding. An omitted encoding defaults to `utf-16`; any value
 * other than `utf-16` is a protocol error this host does not support.
 * @param encoding - the server's advertised `positionEncoding`, if any.
 * @returns the string `'utf-16'`.
 * @throws Error for any non-`utf-16` encoding.
 */
export function negotiatePositionEncoding(encoding: string | undefined): 'utf-16' {
  if (encoding === undefined || encoding === 'utf-16') return 'utf-16'
  throw new Error(`server negotiated unsupported position encoding "${encoding}"; this host requires utf-16`)
}

/** The protocol's severity ladder, by number. An absent or unknown value degrades to `error`, the loud choice. */
function severityName(severity: number | undefined): LspDiagnosticSeverity {
  switch (severity) {
    case 2: return 'warning'
    case 3: return 'information'
    case 4: return 'hint'
    default: return 'error'
  }
}

/** The protocol's symbol ladder, by number. An absent or unknown value becomes `other`. */
function symbolKindName(kind: number | undefined): LspSymbolKind {
  switch (kind) {
    case 1: return 'file'
    case 2: return 'module'
    case 3: return 'namespace'
    case 4: return 'package'
    case 5: return 'class'
    case 6: return 'method'
    case 7: return 'property'
    case 8: return 'field'
    case 9: return 'constructor'
    case 10: return 'enum'
    case 11: return 'interface'
    case 12: return 'function'
    case 13: return 'variable'
    case 14: return 'constant'
    case 23: return 'struct'
    case 24: return 'event'
    case 25: return 'operator'
    case 26: return 'typeParameter'
    default: return 'other'
  }
}

/** A range as a server sends one: either end may be missing, whatever the declaration says. */
interface WireRangeInput {
  readonly start?: WirePosition | undefined
  readonly end?: WirePosition | undefined
}

/** Read a range the server must have sent, or fail loud rather than answer about an invented span. */
function requireWireRange(range: WireRangeInput | undefined, operation: string): LspRange {
  if (range?.start === undefined || range.end === undefined) {
    throw new Error(`${operation} received a record without a range`)
  }
  return { start: range.start, end: range.end }
}

/**
 * Normalize a `textDocument/diagnostic` payload.
 *
 * The protocol offers three report kinds. `full` carries `items`; `unchanged` deliberately omits
 * them, and this host answers with an empty list because it keeps no previous result to reuse.
 * Anything else, including a server that sends items without a kind, is read from `items`.
 *
 * @param payload - the raw result.
 * @returns the normalized diagnostics, in server order.
 * @throws Error when the payload is neither a report object nor an array.
 */
export function normalizeDiagnostics(payload: unknown): LspDiagnostic[] {
  const items = Array.isArray(payload)
    ? payload
    : payload !== null && typeof payload === 'object'
      ? (payload as WireDocumentDiagnosticReport).items ?? []
      : undefined
  if (items === undefined) {
    throw new Error('getDiagnostics received a result that is neither a report nor a diagnostic array')
  }
  return items.map((item) => {
    const diagnostic = item as WireDiagnostic
    if (typeof diagnostic.message !== 'string' || diagnostic.message.length === 0) {
      throw new Error('getDiagnostics received a diagnostic without a message')
    }
    return {
      range: requireWireRange(diagnostic.range, 'getDiagnostics'),
      severity: severityName(diagnostic.severity),
      message: diagnostic.message,
      ...diagnostic.source === undefined ? {} : { source: diagnostic.source },
      ...diagnostic.code === undefined ? {} : { code: String(diagnostic.code) },
    }
  })
}

/**
 * Normalize a `textDocument/documentSymbol` payload.
 *
 * A server answers with either the hierarchical `DocumentSymbol[]` or the flat
 * `SymbolInformation[]`; the flat form carries no children and is read as leaves. The hierarchy is
 * preserved because a caller reading an outline wants the nesting.
 *
 * @param payload - the raw result.
 * @returns the normalized symbol tree, in server order.
 * @throws Error when the payload is not an array of symbol records.
 */
export function normalizeDocumentSymbols(payload: unknown): LspDocumentSymbol[] {
  if (!Array.isArray(payload)) {
    throw new Error('getFileOutline received a result that is not an array of symbols')
  }
  return payload.map((entry) => {
    // A server answers one of the two forms, so only the fields both carry are
    // present on every record.
    const record = entry as Partial<WireDocumentSymbol> & Partial<WireSymbolInformation>
    if (typeof record.name !== 'string' || record.name.length === 0) {
      throw new Error('getFileOutline received a symbol without a name')
    }
    // The flat form nests its span under `location`; the hierarchical one carries it directly.
    const range = record.range ?? record.location?.range
    const selectionRange = record.selectionRange ?? range
    const normalized: LspDocumentSymbol = {
      name: record.name,
      kind: symbolKindName(record.kind),
      range: requireWireRange(range, 'getFileOutline'),
      selectionRange: requireWireRange(selectionRange, 'getFileOutline'),
      children: record.children === undefined ? [] : normalizeDocumentSymbols(record.children),
      ...record.detail === undefined ? {} : { detail: record.detail },
    }
    return normalized
  })
}

/**
 * Normalize a `workspace/symbol` payload.
 *
 * A server answers with the flat `SymbolInformation[]` or the newer `WorkspaceSymbol[]`, whose
 * location may omit the range; `null` means no match. A record without a name or a document URI
 * is malformed: answering about it would point the caller at nothing.
 *
 * @param payload - the raw result.
 * @returns the normalized symbols, in server order.
 * @throws {LspError} `LSP_MALFORMED_RESPONSE` when the payload is not an array of symbol records.
 */
export function normalizeWorkspaceSymbols(payload: unknown): LspWorkspaceSymbol[] {
  if (payload === null) return []
  if (!Array.isArray(payload)) {
    throw malformedResponse('findWorkspaceSymbols received a result that is not an array of symbols')
  }
  return payload.map((entry) => {
    const record = (entry ?? {}) as Partial<WireWorkspaceSymbol>
    if (typeof record.name !== 'string' || record.name.length === 0) {
      throw malformedResponse('findWorkspaceSymbols received a symbol without a name')
    }
    const location = record.location
    if (location === undefined || typeof location.uri !== 'string') {
      throw malformedResponse('findWorkspaceSymbols received a symbol without a document')
    }
    return {
      name: record.name,
      kind: symbolKindName(record.kind),
      uri: location.uri,
      ...isRange(location.range) ? { range: toRange(location.range) } : {},
      ...typeof record.containerName === 'string' && record.containerName.length > 0
        ? { containerName: record.containerName }
        : {},
    }
  })
}

/**
 * Normalize the `WorkspaceEdit` a `textDocument/rename` answers with, or a code action carries.
 *
 * Both encodings are read: the `changes` map and `documentChanges` of `TextDocumentEdit`s. A
 * resource operation (create, rename, or delete a file) is rejected rather than skipped, because
 * applying only the text half of such an edit would leave the workspace inconsistent. Edits for the
 * same document are merged in server order. `null` means the server found nothing to rename.
 *
 * @param payload - the raw result.
 * @param operation - the operation named in an error: `rename` or `getCodeActions`.
 * @returns one entry per document, in first-seen order.
 * @throws {LspError} `LSP_MALFORMED_RESPONSE` for a payload this host cannot apply exactly.
 */
export function normalizeWorkspaceEdit(payload: unknown, operation: 'rename' | 'getCodeActions' = 'rename'): LspFileEdit[] {
  if (payload === null) return []
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw malformedResponse(`${operation} received a result that is not a workspace edit`)
  }
  const edit = payload as WireWorkspaceEdit
  const byUri = new Map<string, LspTextEdit[]>()
  const add = (uri: unknown, edits: unknown): void => {
    if (typeof uri !== 'string' || uri.length === 0) {
      throw malformedResponse(`${operation} received an edit without a document`)
    }
    if (!Array.isArray(edits)) {
      throw malformedResponse(`${operation} received a document edit without an edit list`)
    }
    let list = byUri.get(uri)
    if (list === undefined) {
      list = []
      byUri.set(uri, list)
    }
    for (const item of edits) list.push(toTextEdit(item, operation))
  }
  if (edit.documentChanges !== undefined) {
    if (!Array.isArray(edit.documentChanges)) {
      throw malformedResponse(`${operation} received documentChanges that is not an array`)
    }
    for (const change of edit.documentChanges) {
      const record = (change ?? {}) as Partial<WireTextDocumentEdit> & { kind?: unknown }
      if (record.kind !== undefined) {
        throw malformedResponse(`${operation} asked to create, move, or delete a file, which this host does not apply`)
      }
      add(record.textDocument?.uri, record.edits)
    }
  } else if (edit.changes !== undefined) {
    const changes: unknown = edit.changes
    if (changes === null || typeof changes !== 'object') {
      throw malformedResponse(`${operation} received changes that is not a map of documents`)
    }
    for (const [uri, edits] of Object.entries(changes)) add(uri, edits)
  }
  return [...byUri].map(([uri, edits]) => ({ uri, edits }))
}

/** Read one `TextEdit`, or fail loud on a record that names no exact span or replacement. */
function toTextEdit(value: unknown, operation: 'rename' | 'getCodeActions'): LspTextEdit {
  const record = (value ?? {}) as Partial<WireTextEdit>
  if (!isRange(record.range) || typeof record.newText !== 'string') {
    throw malformedResponse(`${operation} received a text edit without a range or replacement`)
  }
  return { range: toRange(record.range), newText: record.newText }
}

/** Convert a wire range to the seam's range (structurally identical, but re-shaped as `readonly`). */
function toRange(range: WireRange): LspRange {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  }
}

/** Whether a record is a `LocationLink` (has `targetUri` + `targetSelectionRange`). */
function isLocationLink(value: Record<string, unknown>): boolean {
  return typeof value.targetUri === 'string' && isRange(value.targetSelectionRange)
}

/** Whether a record is a `Location` (has string `uri` + a range). */
function isLocation(value: Record<string, unknown>): boolean {
  return typeof value.uri === 'string' && isRange(value.range)
}

/** Structural range guard used by both location shapes. */
function isRange(value: unknown): value is WireRange {
  if (value === null || typeof value !== 'object') return false
  const range = value as Record<string, unknown>
  return isPosition(range.start) && isPosition(range.end)
}

/** Structural position guard. */
function isPosition(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const position = value as Record<string, unknown>
  return isProtocolCoordinate(position.line) && isProtocolCoordinate(position.character)
}

/** Whether a wire coordinate is a valid nonnegative integer. */
function isProtocolCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/**
 * Normalize a navigation result (`Location`, `Location[]`, `LocationLink[]`, or `null`) to the seam's
 * locations. `Location` maps directly; `LocationLink` maps `targetUri` + `targetSelectionRange`.
 * @param payload - the raw `textDocument/definition|references|implementation` result.
 * @returns the normalized locations (empty for `null`/`[]`).
 * @throws Error when an element is neither a `Location` nor a `LocationLink`.
 */
export function normalizeLocations(payload: unknown): LspLocation[] {
  if (payload === null) return []
  if (payload === undefined) throw malformedResponse('LSP navigation result was missing')
  const elements = Array.isArray(payload) ? payload : [payload]
  const locations: LspLocation[] = []
  for (const element of elements) {
    if (element === null || typeof element !== 'object') {
      throw malformedResponse('LSP navigation result contained a non-object entry')
    }
    const record = element as Record<string, unknown>
    if (isLocationLink(record)) {
      const link = record as unknown as WireLocationLink
      locations.push({ uri: link.targetUri, range: toRange(link.targetSelectionRange) })
    } else if (isLocation(record)) {
      const location = record as unknown as WireLocation
      locations.push({ uri: location.uri, range: toRange(location.range) })
    } else {
      throw malformedResponse('LSP navigation result contained neither a Location nor a LocationLink')
    }
  }
  return locations
}

/** Render one `MarkedString` (string form verbatim; object form as a language-tagged fenced block). */
function renderMarkedString(value: WireMarkedString): string {
  if (typeof value === 'string') return value
  return `\`\`\`${value.language}\n${value.value}\n\`\`\``
}

/**
 * Normalize a `Hover` (or `null`) to the seam's hover. `MarkupContent` uses its `value`; a string
 * `MarkedString` is verbatim; a language-tagged `MarkedString` becomes a fenced code block; an array
 * joins its rendered parts with one blank line. The model-facing tool owns the complete result cap.
 * @param payload - the raw `textDocument/hover` result.
 * @returns the normalized hover, or `null` when there is no content.
 * @throws Error when the payload is a non-null, non-object, or structurally invalid hover.
 */
export function normalizeHover(payload: unknown): LspHover | null {
  if (payload === null) return null
  if (payload === undefined) throw malformedResponse('LSP hover result was missing')
  if (typeof payload !== 'object') throw malformedResponse('LSP hover result was not an object')
  const hover = payload as unknown as WireHover
  const contents = renderHoverContents(hover.contents)
  if (contents === '') return null
  const range = hover.range
  if (range === undefined) return { contents }
  if (!isRange(range)) throw malformedResponse('LSP hover result contained a malformed range')
  return { contents, range: toRange(range) }
}

/** Render the three `Hover.contents` encodings into one string (input is untrusted wire data). */
function renderHoverContents(contents: unknown): string {
  if (contents === null || contents === undefined) {
    throw malformedResponse('LSP hover result had no contents')
  }
  if (typeof contents === 'string') return contents
  if (Array.isArray(contents)) {
    return contents.map((value) => {
      if (isMarkedString(value)) return renderMarkedString(value)
      throw malformedResponse('LSP hover contents contained a malformed MarkedString')
    }).join('\n\n')
  }
  if (typeof contents !== 'object') {
    throw malformedResponse('LSP hover contents were not MarkupContent, MarkedString, or an array')
  }
  const record = contents as Record<string, unknown>
  if (record.kind === 'markdown' || record.kind === 'plaintext') {
    if (typeof record.value !== 'string') {
      throw malformedResponse('LSP hover MarkupContent value was not a string')
    }
    return record.value
  }
  if (typeof record.language === 'string' && typeof record.value === 'string') {
    return renderMarkedString({ language: record.language, value: record.value })
  }
  throw malformedResponse('LSP hover contents were not MarkupContent, MarkedString, or an array')
}

/** Whether an untrusted value is either form of `MarkedString`. */
function isMarkedString(value: unknown): value is WireMarkedString {
  if (typeof value === 'string') return true
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.language === 'string' && typeof record.value === 'string'
}

/** Create the stable structured error used for malformed server result payloads. */
function malformedResponse(message: string): LspError {
  return new LspError(message, 'LSP_MALFORMED_RESPONSE')
}

/** One normalized code action and the raw record `codeAction/resolve` must receive back. */
export interface NormalizedCodeAction {
  readonly action: LspCodeAction
  readonly raw: WireCodeAction
}

/**
 * Normalize a `textDocument/codeAction` answer, or one `codeAction/resolve` answer wrapped in an array.
 *
 * A legacy bare `Command` (a string `command` and no `kind` or `edit`) becomes a command-only action.
 * A `CodeAction` keeps its kind, preference, disabled reason, and edit; an action that also names a
 * `command` is marked, because this host never runs server commands. `null` means no actions.
 *
 * @param payload - the raw result.
 * @returns the actions in server order, each with its raw record.
 * @throws {LspError} `LSP_MALFORMED_RESPONSE` for a non-array answer, an entry without a title, or an edit this host cannot apply exactly.
 */
export function normalizeCodeActions(payload: unknown): NormalizedCodeAction[] {
  if (payload === null) return []
  if (!Array.isArray(payload)) {
    throw malformedResponse('getCodeActions received a result that is not an array of actions')
  }
  return payload.map((entry) => {
    const raw = (entry ?? {}) as WireCodeAction
    if (typeof raw.title !== 'string' || raw.title.length === 0) {
      throw malformedResponse('getCodeActions received an action without a title')
    }
    if (typeof raw.command === 'string') {
      return { action: { title: raw.title, preferred: false, command: true }, raw }
    }
    const changes = raw.edit === undefined ? undefined : normalizeWorkspaceEdit(raw.edit, 'getCodeActions')
    const reason = raw.disabled?.reason
    return {
      action: {
        title: raw.title,
        ...typeof raw.kind === 'string' && raw.kind.length > 0 ? { kind: raw.kind } : {},
        preferred: raw.isPreferred === true,
        ...changes === undefined ? {} : { changes },
        command: raw.command !== undefined && raw.command !== null,
        ...raw.disabled === undefined ? {} : { disabled: typeof reason === 'string' && reason.length > 0 ? reason : 'disabled' },
      },
      raw,
    }
  })
}

/**
 * Whether the server resolves a code action's edit lazily through `codeAction/resolve`.
 * @param capabilities - the server's `initialize` capabilities.
 * @returns true when `codeActionProvider` is an options object with `resolveProvider: true`.
 */
export function supportsCodeActionResolve(capabilities: WireServerCapabilities): boolean {
  const value = capabilities.codeActionProvider
  return typeof value === 'object' && value.resolveProvider === true
}

/**
 * The raw diagnostics from a pull report or a publication whose range covers a line, verbatim, so
 * a server reads back the `data` it attached when it computes the fixes for them.
 * @param payload - a pull report, a diagnostic array, or anything else (read as no diagnostics).
 * @param line - the zero-based line of the cursor.
 * @returns the diagnostics that start at or before `line` and end at or after it.
 */
export function diagnosticsOnLine(payload: unknown, line: number): unknown[] {
  const items: unknown = Array.isArray(payload)
    ? payload
    : payload !== null && typeof payload === 'object' ? (payload as WireDocumentDiagnosticReport).items : undefined
  if (!Array.isArray(items)) return []
  return items.filter((item) => {
    const range = (item as Partial<WireDiagnostic> | null)?.range
    return isRange(range) && range.start.line <= line && range.end.line >= line
  })
}
