/**
 * Resolve a declaration name to the line window `read` should return, through the optional
 * language-server seam's document outline.
 * @module @eddym06/traceagent-tool-fs/src/read-symbol
 */

import type { Context } from '@eddym06/cordis'
import type { LspDocumentSymbol } from '@eddym06/traceagent-lsp'
import type {} from '@eddym06/traceagent-lsp'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { sessionCwd } from './session-cwd.ts'

/** The most symbol names a not-found error lists. */
const MAX_LISTED_SYMBOLS = 30

/** One-based line window covering a declaration. */
export interface SymbolWindow {
  /** First line of the declaration. */
  readonly offset: number
  /** Number of lines it spans. */
  readonly limit: number
  /** How many other declarations share the name, when the name was ambiguous. */
  readonly others: readonly number[]
}

/**
 * Find every symbol a possibly dotted name matches. A single name matches at any depth; `A.b`
 * matches `b` directly inside `A`, wherever `A` is.
 * @param symbols - the outline to search.
 * @param parts - the name split on dots.
 * @returns the matches in document order.
 */
export function findSymbols(symbols: readonly LspDocumentSymbol[], parts: readonly string[]): LspDocumentSymbol[] {
  const found: LspDocumentSymbol[] = []
  const visit = (nodes: readonly LspDocumentSymbol[]): void => {
    for (const node of nodes) {
      if (node.name === parts[0]) {
        let level: readonly LspDocumentSymbol[] = [node]
        for (const part of parts.slice(1)) level = level.flatMap(item => item.children.filter(child => child.name === part))
        found.push(...level)
      }
      visit(node.children)
    }
  }
  visit(symbols)
  return found
}

/**
 * The one-based window a symbol's full range covers. A range that ends at the start of a line
 * does not include that line.
 * @param symbol - the declaration.
 * @returns its first line and line count.
 */
export function symbolLines(symbol: LspDocumentSymbol): { offset: number; limit: number } {
  const { start, end } = symbol.range
  const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line
  return { offset: start.line + 1, limit: Math.max(1, last - start.line + 1) }
}

/**
 * Ask the language server where a declaration is.
 * @param ctx - the plugin context; its optional `lsp` service answers the outline.
 * @param exec - the read call, supplying the workspace root and cancellation.
 * @param filePath - the path the model asked for.
 * @param displayPath - the resolved path, for messages.
 * @param symbol - the declaration name, possibly dotted.
 * @returns the window covering the first match.
 * @throws an `Error` the model can act on when no server is mounted, the outline fails, or nothing matches.
 */
export async function resolveSymbolWindow(
  ctx: Context,
  exec: ToolExecution,
  filePath: string,
  displayPath: string,
  symbol: string,
): Promise<SymbolWindow> {
  const lsp = ctx.get('lsp')
  if (lsp === undefined) {
    throw new Error('reading by symbol needs a language server, and none is mounted; read with offset and limit instead')
  }
  const workspaceRoot = await sessionCwd(ctx, exec, filePath)
  if (workspaceRoot === undefined) {
    throw new Error('reading by symbol needs a session workspace; read with offset and limit instead')
  }
  let outline: readonly LspDocumentSymbol[]
  try {
    const result = await lsp.query({ operation: 'getFileOutline', filePath, workspaceRoot }, exec.signal)
    // The seam answers an outline request with symbols; any other kind is a provider bug.
    outline = result.kind === 'symbols' ? result.symbols : []
  } catch (error) {
    exec.signal.throwIfAborted()
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`could not outline ${displayPath} to find "${symbol}" (${reason}); read with offset and limit instead`)
  }
  const matches = findSymbols(outline, symbol.split('.'))
  const first = matches[0]
  if (first === undefined) {
    const names = outline.map(item => item.name)
    const listed = names.slice(0, MAX_LISTED_SYMBOLS).join(', ')
    const more = names.length > MAX_LISTED_SYMBOLS ? `, and ${names.length - MAX_LISTED_SYMBOLS} more` : ''
    throw new Error(names.length === 0
      ? `"${symbol}" was not found in ${displayPath}, which has no symbols the language server reports`
      : `"${symbol}" was not found in ${displayPath}; its top-level symbols are ${listed}${more}`)
  }
  return { ...symbolLines(first), others: matches.slice(1).map(match => match.range.start.line + 1) }
}
