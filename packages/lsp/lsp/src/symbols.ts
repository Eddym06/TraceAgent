/**
 * Pure helpers over a document outline (`getFileOutline` results): find declarations by a possibly
 * dotted name and turn a declaration's range into whole lines. Consumers that anchor reads or edits
 * on a declaration share these, so a name means the same thing to every tool.
 * @module @eddym06/traceagent-lsp/symbols
 */

import type { LspDocumentSymbol } from './types.ts'

/**
 * Find every declaration a possibly dotted name matches. A single name matches at any depth;
 * `A.b` matches `b` directly inside `A`, wherever `A` is.
 * @param symbols - the outline to search.
 * @param name - the declaration name, such as `parse` or `Parser.parse`.
 * @returns the matches in document order.
 */
export function findDocumentSymbols(symbols: readonly LspDocumentSymbol[], name: string): LspDocumentSymbol[] {
  const parts = name.split('.')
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
 * The zero-based, inclusive line span a declaration's full range covers. A range that ends at the
 * start of a line does not include that line.
 * @param symbol - the declaration.
 * @returns its first and last line.
 */
export function symbolLineSpan(symbol: LspDocumentSymbol): { first: number; last: number } {
  const { start, end } = symbol.range
  const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line
  return { first: start.line, last: Math.max(start.line, last) }
}
