/**
 * Pure formatting and coordinate conversion for the `lsp` tool: one-based↔zero-based UTF-16 cursor
 * conversion, workspace-grouped location rendering with `file:`-URI resolution, complete-result
 * capping, and UI presentation. No I/O — a UI may call the presenter on live streaming and on
 * replay, so it depends only on the tool arguments.
 * @module @eddym06/traceagent-tool-lsp/render
 */

import type { GenericCallView } from '@eddym06/traceagent-tools'
import type {
  LspDocumentSymbol,
  LspHover,
  LspLocation,
  LspOperation,
  LspPosition,
  LspRange,
  LspWorkspaceSymbol,
} from '@eddym06/traceagent-lsp'
import { isPositionalOperation } from '@eddym06/traceagent-lsp'
import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The read-only operations the `lsp` tool exposes, as a runtime tuple for schema enum + validation. */
export const LSP_OPERATIONS: readonly LspToolOperation[] = [
  'goToDefinition', 'findReferences', 'goToImplementation', 'hover', 'getDiagnostics', 'getFileOutline', 'findWorkspaceSymbols',
]

/** The seam operations the read-only `lsp` tool sends; `rename` and `getCodeActions` belong to the edit tools. */
export type LspToolOperation = Exclude<LspOperation, 'rename' | 'getCodeActions'>

/** Default cap on rendered locations before an omission marker is appended. */
export const DEFAULT_MAX_LOCATIONS = 100

/** Default cap on the complete rendered tool result, including truncation metadata. */
export const DEFAULT_MAX_RESULT_CHARS = 16_000

/** Default cap on rendered outline symbols before an omission marker is appended. */
export const DEFAULT_MAX_SYMBOLS = 200

/** Default cap on symbols an impact walk collects before it reports the answer as truncated. */
export const DEFAULT_MAX_IMPACT_SYMBOLS = 100

/** Validated `lsp` arguments after coordinate checks. */
export interface LspToolInput {
  readonly operation: LspToolOperation
  readonly filePath: string
  /** The symbol search text; present exactly for `findWorkspaceSymbols`. */
  readonly query?: string
  /**
   * The zero-based UTF-16 position converted from the one-based model coordinates. Present exactly
   * for the positional operations; absent for `getDiagnostics` and `getFileOutline`, which answer
   * about a whole document and have no cursor.
   */
  readonly position?: LspPosition
}

/** The raw, schema-typed argument shape. `line`/`character` are supplied for the positional operations. */
export interface LspToolArgs {
  readonly operation: string
  readonly file_path: string
  readonly line?: number
  readonly character?: number
  readonly query?: string
}

/**
 * Validate and convert model arguments: `operation` must be one of the exposed ones; `line`/`character` are
 * required for the positional operations and are positive one-based integers converted to the seam's
 * zero-based position; `query` is required for `findWorkspaceSymbols`.
 * @param args - the schema-validated raw arguments.
 * @returns the validated input, with a zero-based position for the positional operations.
 * @throws Error when the operation is unknown, the file is empty, or a coordinate is missing or not a positive integer.
 */
export function parseLspArgs(args: LspToolArgs): LspToolInput {
  if (!isOperation(args.operation)) {
    throw new Error(`operation must be one of ${LSP_OPERATIONS.join(', ')}`)
  }
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  if (args.operation === 'findWorkspaceSymbols') {
    if (args.query === undefined || args.query.trim().length === 0) {
      throw new Error('query is required for findWorkspaceSymbols')
    }
    return { operation: args.operation, filePath: args.file_path, query: args.query }
  }
  if (!isPositionalOperation(args.operation)) {
    return { operation: args.operation, filePath: args.file_path }
  }
  if (args.line === undefined || args.character === undefined) {
    throw new Error(`line and character are required for ${args.operation}`)
  }
  const line = oneBased(args.line, 'line')
  const character = oneBased(args.character, 'character')
  return {
    operation: args.operation,
    filePath: args.file_path,
    // The model counts from 1; the seam (and protocol) count from 0.
    position: { line: line - 1, character: character - 1 },
  }
}

/** Whether a string is one of the exposed operations. */
function isOperation(value: string): value is LspToolOperation {
  return (LSP_OPERATIONS as readonly string[]).includes(value)
}

/** The raw, schema-typed argument shape of the `impact` tool. */
export interface ImpactToolArgs {
  readonly file_path: string
  readonly line: number
  readonly character: number
}

/** Validated `impact` arguments, in the seam's zero-based coordinates. */
export interface ImpactToolInput {
  readonly filePath: string
  readonly position: LspPosition
}

/**
 * Validate and convert the `impact` tool's arguments. The cursor is always required: the walk
 * starts from a symbol, so a call without one has no defined subject.
 * @param args - the schema-validated raw arguments.
 * @returns the validated input, with a zero-based position.
 * @throws Error when the file is empty or a coordinate is not a positive integer.
 */
export function parseImpactArgs(args: ImpactToolArgs): ImpactToolInput {
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  const line = oneBased(args.line, 'line')
  const character = oneBased(args.character, 'character')
  return {
    filePath: args.file_path,
    // The model counts from 1; the seam (and protocol) count from 0.
    position: { line: line - 1, character: character - 1 },
  }
}

/** Validate a one-based coordinate is a positive integer. */
function oneBased(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer (one-based)`)
  }
  return value
}

/**
 * Render a locations result grouped by file, converting each zero-based location back to a one-based
 * `path:line:character` entry. A `file:` URI inside the workspace becomes a workspace-relative path;
 * outside it, a URI-derived absolute path; a non-`file:` URI is kept verbatim. Applies `maxLocations` and
 * appends an omission marker when it truncates by count, then applies the complete result cap.
 * @param locations - the seam's locations (possibly empty).
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @param maxLocations - the cap before truncation.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when there are none.
 */
export function formatLocations(
  locations: readonly LspLocation[],
  workspaceUri: string,
  maxLocations: number,
  maxResultChars: number,
): string {
  if (locations.length === 0) return boundResult('No results.', maxResultChars, 'locations')
  const shown = locations.slice(0, maxLocations)
  const omitted = locations.length - shown.length
  const grouped = new Map<string, string[]>()
  for (const location of shown) {
    const path = renderUri(location.uri, workspaceUri)
    const line = location.range.start.line + 1
    const character = location.range.start.character + 1
    const entries = grouped.get(path) ?? []
    entries.push(`${path}:${line}:${character}`)
    grouped.set(path, entries)
  }
  const lines: string[] = []
  for (const entries of grouped.values()) lines.push(...entries)
  if (omitted > 0) {
    lines.push(`… ${omitted} more location${omitted === 1 ? '' : 's'} omitted (limit ${maxLocations}).`)
  }
  return boundResult(lines.join('\n'), maxResultChars, 'locations')
}

/**
 * Render a hover result, applying `maxResultChars` last and keeping its marker within the cap.
 * @param hover - the normalized hover, or `null` for no hover.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered hover text; a distinct no-result line for `null`.
 */
export function formatHover(hover: LspHover | null, maxResultChars: number): string {
  const text = hover === null ? 'No hover information.' : hover.contents
  return boundResult(text, maxResultChars, 'hover')
}

/**
 * Render a diagnostics result as one `line:character severity message [source(code)]` entry per
 * problem, ordered as the server reported them so a build log and this output agree.
 * @param diagnostics - the seam's diagnostics (possibly empty).
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when the document is clean.
 */
export function formatDiagnostics(diagnostics: readonly LspDiagnosticEntry[], maxResultChars: number): string {
  if (diagnostics.length === 0) return 'No diagnostics.'
  const lines = diagnostics.map((diagnostic) => {
    const line = diagnostic.range.start.line + 1
    const character = diagnostic.range.start.character + 1
    const origin = diagnostic.source === undefined
      ? ''
      : ` [${diagnostic.source}${diagnostic.code === undefined ? '' : `(${diagnostic.code})`}]`
    return `${line}:${character} ${diagnostic.severity} ${diagnostic.message}${origin}`
  })
  return boundResult(lines.join('\n'), maxResultChars, 'diagnostics')
}

/**
 * One diagnostic as the tool's result schema types it. `severity` is a plain string because the
 * schema expresses the ladder as a string; the seam's narrower union is assignable to it.
 */
export interface LspDiagnosticEntry {
  /** Where the problem is. */
  readonly range: LspRange
  /** The normalized severity name. */
  readonly severity: string
  /** The server's message, verbatim. */
  readonly message: string
  /** The producer's name, when the server supplied one. */
  readonly source?: string
  /** The producer's own code, as text. */
  readonly code?: string
}

/** One flattened outline entry: a symbol plus the depth it sits at in the tree. */
export interface LspOutlineEntry {
  /** The symbol's name as the server reports it. */
  readonly name: string
  /** The symbol's normalized kind. A plain string, matching how the result schema types it. */
  readonly kind: string
  /** One-based line of the symbol's identifier. */
  readonly line: number
  /** One-based UTF-16 column of the symbol's identifier. */
  readonly character: number
  /** Nesting depth, zero for a top-level symbol. */
  readonly depth: number
  /** Extra type or signature text, when the server supplied it. */
  readonly detail?: string
}

/**
 * Flatten a symbol tree into a depth-tagged list, in document order.
 *
 * The tool's result schema cannot express a recursive type, and the rendered text already carries
 * the nesting through `depth`; flattening keeps one home for the hierarchy instead of duplicating
 * it in the value and the rendering.
 *
 * @param symbols - the seam's symbol tree.
 * @param depth - the depth the given symbols sit at.
 * @returns the flattened entries.
 */
export function flattenSymbols(symbols: readonly LspDocumentSymbol[], depth = 0): LspOutlineEntry[] {
  const entries: LspOutlineEntry[] = []
  for (const symbol of symbols) {
    entries.push({
      name: symbol.name,
      kind: symbol.kind,
      // The model counts from 1; the seam (and protocol) count from 0.
      line: symbol.selectionRange.start.line + 1,
      character: symbol.selectionRange.start.character + 1,
      depth,
      ...symbol.detail === undefined ? {} : { detail: symbol.detail },
    })
    entries.push(...flattenSymbols(symbol.children, depth + 1))
  }
  return entries
}

/**
 * Render a flattened outline as an indented list. Each line carries the symbol's kind, name,
 * one-based position, and detail, so a caller can pick a cursor to query without reading the file.
 * @param entries - the flattened entries, in document order.
 * @param maxSymbols - the cap on rendered entries before an omission marker is appended.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line for a document with no symbols.
 */
export function formatSymbols(
  entries: readonly LspOutlineEntry[],
  maxSymbols: number,
  maxResultChars: number,
): string {
  if (entries.length === 0) return 'No symbols.'
  const shown = entries.slice(0, maxSymbols)
  const omitted = entries.length - shown.length
  const lines = shown.map((entry) => {
    const detail = entry.detail === undefined ? '' : ` — ${entry.detail}`
    return `${'  '.repeat(entry.depth)}${entry.kind} ${entry.name} (${String(entry.line)}:${String(entry.character)})${detail}`
  })
  if (omitted > 0) {
    lines.push(`… ${omitted} more symbol${omitted === 1 ? '' : 's'} omitted (limit ${maxSymbols}).`)
  }
  return boundResult(lines.join('\n'), maxResultChars, 'symbols')
}

/** One workspace symbol as the tool's result schema types it. */
export interface LspWorkspaceSymbolEntry {
  /** The symbol's name as the server reports it. */
  readonly name: string
  /** The symbol's normalized kind, as the result schema types it. */
  readonly kind: string
  /** Workspace-relative display path of the declaring document. */
  readonly path: string
  /** One-based line of the declaration, when the server resolved a range. */
  readonly line?: number
  /** One-based UTF-16 column of the declaration, when the server resolved a range. */
  readonly character?: number
  /** The enclosing symbol's name, when the server supplied one. */
  readonly container?: string
}

/**
 * Convert the seam's workspace symbols to the tool's one-based, path-rendered entries.
 * @param symbols - the seam's symbols.
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @returns the entries, in server order.
 */
export function workspaceSymbolEntries(symbols: readonly LspWorkspaceSymbol[], workspaceUri: string): LspWorkspaceSymbolEntry[] {
  return symbols.map(symbol => ({
    name: symbol.name,
    kind: symbol.kind,
    path: renderUri(symbol.uri, workspaceUri),
    // The model counts from 1; the seam (and protocol) count from 0.
    ...symbol.range === undefined
      ? {}
      : { line: symbol.range.start.line + 1, character: symbol.range.start.character + 1 },
    ...symbol.containerName === undefined ? {} : { container: symbol.containerName },
  }))
}

/**
 * Render a workspace symbol search as one `path:line:character kind name (in Container)` line per
 * match, so the model can jump to any of them with a cursor query without reading the files.
 * @param entries - the converted entries, in server order.
 * @param maxSymbols - the cap on rendered entries before an omission marker is appended.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when nothing matched.
 */
export function formatWorkspaceSymbols(
  entries: readonly LspWorkspaceSymbolEntry[],
  maxSymbols: number,
  maxResultChars: number,
): string {
  if (entries.length === 0) return 'No matching symbols.'
  const shown = entries.slice(0, maxSymbols)
  const omitted = entries.length - shown.length
  const lines = shown.map((entry) => {
    const position = entry.line === undefined ? '' : `:${String(entry.line)}:${String(entry.character)}`
    const container = entry.container === undefined ? '' : ` (in ${entry.container})`
    return `${entry.path}${position} ${entry.kind} ${entry.name}${container}`
  })
  if (omitted > 0) {
    lines.push(`… ${omitted} more symbol${omitted === 1 ? '' : 's'} omitted (limit ${maxSymbols}).`)
  }
  return boundResult(lines.join('\n'), maxResultChars, 'symbols')
}

/** Bound a complete rendered result, including the truncation notice itself. */
function boundResult(text: string, maxChars: number, label: string): string {
  if (text.length <= maxChars) return text
  const notice = `\n… ${label} truncated (limit ${maxChars} characters).`
  if (notice.length >= maxChars) return notice.slice(0, maxChars)
  return `${text.slice(0, maxChars - notice.length)}${notice}`
}

/** One reached symbol as the `impact` tool's result schema types it. */
export interface ImpactRenderEntry {
  /** Workspace-relative display path of the symbol's document. */
  readonly path: string
  /** One-based line of the symbol's identifier. */
  readonly line: number
  /** One-based UTF-16 column of the symbol's identifier. */
  readonly character: number
  /** The symbol's name. */
  readonly name: string
  /** The symbol's kind, as the result schema types it. */
  readonly kind: string
  /** Hops from the queried symbol; one is a direct reference. */
  readonly depth: number
  /** `path:line:character` of the site that mentions this symbol. */
  readonly reference: string
}

/**
 * Render reached symbols as one line each, nearest first, then any truncation or read-failure
 * notice. The distance is part of every line because it is the reason the operation exists: a model
 * deciding whether an edit is local reads the farthest depth first.
 * @param entries - the reached symbols, already ordered by the walk.
 * @param truncated - whether the walk stopped at its cap.
 * @param unread - documents the walk could not read.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-impact line when nothing was reached.
 */
export function formatImpact(
  entries: readonly ImpactRenderEntry[],
  truncated: boolean,
  unread: readonly string[],
  maxResultChars: number,
): string {
  const notices: string[] = []
  if (truncated) notices.push('… more symbols were reached than this cap allows; treat the list as partial.')
  if (unread.length > 0) {
    notices.push(`… ${String(unread.length)} document(s) could not be read, so the walk is incomplete through them: ${unread.join(', ')}.`)
  }
  if (entries.length === 0) {
    const empty = ['No referenced symbols; changing this symbol reaches nothing else it can see.']
    return boundResult([...empty, ...notices].join('\n'), maxResultChars, 'impact')
  }
  const lines = entries.map(entry =>
    `${entry.path}:${String(entry.line)}:${String(entry.character)} ${entry.kind} ${entry.name} (depth ${String(entry.depth)}, referenced at ${entry.reference})`)
  return boundResult([...lines, ...notices].join('\n'), maxResultChars, 'impact')
}


/**
 * Resolve a location URI without applying the harness host's path rules. A valid `file:` URI becomes
 * workspace-relative when it is under the provider's canonical workspace URI, or a URI-derived
 * absolute path otherwise; malformed and non-`file:` URIs remain verbatim.
 * @param uri - the target URI from the seam.
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @returns the display path or the verbatim URI.
 */
export function renderUri(uri: string, workspaceUri: string): string {
  if (!uri.startsWith('file:')) return uri
  let target: URL
  let workspace: URL
  try {
    target = new URL(uri)
    workspace = new URL(workspaceUri)
  } catch {
    return uri
  }
  if (workspace.protocol !== 'file:') return uri
  // A `file:` URI does not carry its world's OS, so a leading `/X:` segment is
  // read as a Windows drive. A POSIX workspace literally rooted at `/c:/...`
  // would mis-render (display only; edits and reads use the exact URI).
  const drivePath = /^\/[a-z](?::|%3A)/iu
  const windowsWorld = workspace.hostname.length > 0 || drivePath.test(workspace.pathname)
  const targetWindowsWorld = windowsWorld && (target.hostname.length > 0 || drivePath.test(target.pathname))
  const workspacePath = filePath(workspace, windowsWorld)
  const targetPath = filePath(target, targetWindowsWorld)
  if (workspacePath === undefined || targetPath === undefined) return uri
  if (windowsWorld !== targetWindowsWorld) return targetPath
  const path = windowsWorld ? win32 : posix
  const relative = path.relative(workspacePath, targetPath)
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
  const rendered = relative === '' ? '.' : outside ? targetPath : relative
  return windowsWorld ? rendered.replaceAll('\\', '/') : rendered
}

/** Decode a file URL for its execution world while containing malformed URL failures. */
function filePath(url: URL, windows: boolean): string | undefined {
  try {
    const path = fileURLToPath(url, { windows })
    return path.includes('\0') ? undefined : path
  } catch {
    // `fileURLToPath` rejects malformed escapes, authorities, and encoded path separators.
    return undefined
  }
}

/**
 * UI presentation for a pending `lsp` call. Uses a generic search card; the title carries the
 * operation and, for a cursor query, its one-based position, and `locations` focuses the queried
 * line. The shared location shape has no character, so the title preserves the column. A document
 * query has no cursor, so its title is just the operation and file.
 * @param args - the raw tool arguments.
 * @returns the generic call view.
 */
export function presentLspCall(args: LspToolArgs): GenericCallView {
  const cursor = args.line === undefined
    ? args.query === undefined ? '' : ` "${args.query}"`
    : `:${String(args.line)}:${String(args.character ?? 1)}`
  return {
    card: 'generic',
    kind: 'search',
    title: `LSP ${args.operation} ${args.file_path}${cursor}`,
    locations: args.line === undefined
      ? [{ path: args.file_path }]
      : [{ path: args.file_path, line: args.line }],
  }
}
