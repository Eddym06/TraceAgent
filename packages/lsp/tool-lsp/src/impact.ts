/**
 * Which symbols a change reaches: a bounded walk outward from a cursor.
 *
 * One language-server query cannot answer this. `findReferences` reports the sites that mention a
 * symbol, but a site is a coordinate, not a symbol, so a chain of references alone cannot walk from
 * a function to whatever calls its caller — there is no name to ask about next. The missing step is
 * naming the site, and `getFileOutline` already supplies it: the innermost symbol whose extent
 * contains a reference position is the symbol that reference lives in.
 *
 * Composing those two operations is what makes the walk possible, and it also makes it wider than a
 * call graph would be: an import, a type-only use, or a reassignment is a reference with no call,
 * and every one of them is impact a caller-only view would hide.
 *
 * Every document in the walk is identified by a path — what a provider accepts as a query target and
 * what the model reads — so a file reached through a reference and the same file named directly are
 * one node, not two.
 *
 * Breadth-first, so `depth` is the shortest number of hops to each symbol and the reported order is
 * nearest first. A symbol already entered is never re-entered, which also makes a recursive or
 * mutually recursive reference graph terminate.
 *
 * The two operations are injected as a graph so the algorithm is tested against a scripted one, with
 * no language server and no process. {@link LspImpactGraph} is the real one over the LSP seam.
 *
 * @module @eddym06/traceagent-tool-lsp/impact
 */

import type { LspDocumentSymbol, LspPosition, LspRange, LspService, LspSymbolKind } from '@eddym06/traceagent-lsp'
import { renderUri } from './render.ts'

/** One symbol the walk reached, and where the reference that led to it sits. */
export interface ImpactEntry {
  /** The symbol's name as the server reports it. */
  readonly name: string
  /** The symbol's kind, normalized from the protocol's numeric encoding. */
  readonly kind: LspSymbolKind
  /** The document holding the symbol, as a path a provider accepts and a model reads. */
  readonly file: string
  /** The identifier's own extent, which is the range a further query about this symbol should use. */
  readonly selectionRange: LspRange
  /** Zero at the queried symbol, one for the symbols that directly mention it, and so on. */
  readonly depth: number
  /** The site that mentions the symbol one hop closer to the cursor. */
  readonly reference: LspRange
}

/** The walk's outcome: what it reached, and what stopped it. */
export interface ImpactResult {
  /** Symbols reached, nearest first. Empty when nothing references the queried symbol. */
  readonly symbols: readonly ImpactEntry[]
  /** Whether a symbol was left unvisited because the walk hit `maxSymbols`. */
  readonly truncated: boolean
  /**
   * Documents whose outline or references could not be read. The walk is incomplete through each
   * of them, so the report must present itself as partial rather than quietly understating impact.
   */
  readonly unread: readonly string[]
}

/** One named symbol as the walk needs it, without the outline tree around it. */
export interface ImpactSymbol {
  /** The symbol's name. */
  readonly name: string
  /** The symbol's normalized kind. */
  readonly kind: LspSymbolKind
  /** The symbol's identifier extent. */
  readonly selectionRange: LspRange
}

/** One referencing site the walk can follow: the document, and where in it. */
export interface ImpactSite {
  /** The document that mentions the symbol, as a path a provider accepts. */
  readonly file: string
  /** The range the mention occupies. */
  readonly range: LspRange
}

/** The two seam operations the walk composes. */
export interface ImpactGraph {
  /**
   * Every site that mentions the symbol at a position, including its declaration.
   * @param filePath - the document to query.
   * @param position - the zero-based UTF-16 cursor.
   * @param signal - optional cancellation.
   * @returns the referencing sites.
   */
  references(filePath: string, position: LspPosition, signal?: AbortSignal): Promise<readonly ImpactSite[]>
  /**
   * A document's symbols, as a tree.
   * @param filePath - the document to outline.
   * @param signal - optional cancellation.
   */
  outline(filePath: string, signal?: AbortSignal): Promise<readonly LspDocumentSymbol[]>
}

/** Whether a range contains a position, half-open at the end so adjacent spans do not both claim it. */
function contains(range: LspRange, position: LspPosition): boolean {
  return !startsBefore(position, range.start) && startsBefore(position, range.end)
}

/** Whether `left` starts before `right` in document order. */
function startsBefore(left: LspPosition, right: LspPosition): boolean {
  return left.line < right.line || (left.line === right.line && left.character < right.character)
}

/**
 * The innermost symbol whose extent contains a position.
 *
 * Innermost is what makes the answer useful: an outline nests a method inside its class, and the
 * method is the symbol a change to the referenced name reaches, while the class is only its home.
 *
 * @param symbols - the document's symbol tree.
 * @param position - the zero-based UTF-16 position to locate.
 * @returns the innermost containing symbol, or `null` when none contains it.
 */
export function enclosingSymbol(symbols: readonly LspDocumentSymbol[], position: LspPosition): ImpactSymbol | null {
  for (const symbol of symbols) {
    if (!contains(symbol.range, position)) continue
    // A nested match wins over this symbol: it is strictly closer to the position.
    return enclosingSymbol(symbol.children, position) ?? {
      name: symbol.name,
      kind: symbol.kind,
      selectionRange: symbol.selectionRange,
    }
  }
  return null
}

/** A symbol's identity across queries: its document plus the start of its identifier. */
function identity(file: string, symbol: ImpactSymbol): string {
  const start = symbol.selectionRange.start
  return `${file}\u0000${String(start.line)}:${String(start.character)}`
}

/**
 * Walk outward from a cursor and report every named symbol a change reaches.
 *
 * Stops at `maxSymbols` and at any query the server refuses, and says so in the result: an impact
 * report that silently stops early reads as "nothing else is affected", which is the one answer
 * this operation must never give by accident.
 *
 * @param graph - the reference and outline queries, real or scripted.
 * @param filePath - the document holding the cursor.
 * @param position - the zero-based UTF-16 cursor.
 * @param maxSymbols - the largest number of symbols to collect before reporting truncation.
 * @param signal - optional cancellation forwarded to every query.
 * @returns the reached symbols, nearest first, with truncation and read failures.
 */
export async function collectImpact(
  graph: ImpactGraph,
  filePath: string,
  position: LspPosition,
  maxSymbols: number,
  signal?: AbortSignal,
): Promise<ImpactResult> {
  const unread: string[] = []
  const symbols: ImpactEntry[] = []
  const visited = new Set<string>()
  const outlines = new Map<string, readonly LspDocumentSymbol[]>()

  /** Read a document's outline once; a repeated failure is recorded once. */
  const outlineOf = async (path: string): Promise<readonly LspDocumentSymbol[] | null> => {
    const cached = outlines.get(path)
    if (cached !== undefined) return cached
    try {
      const tree = await graph.outline(path, signal)
      outlines.set(path, tree)
      return tree
    } catch {
      // A server may refuse one document while answering the rest, so record the gap and keep
      // walking: one unreadable file must not discard the callers already found.
      unread.push(path)
      return null
    }
  }

  /** Read the references at a position, or `null` when the server refuses. */
  const referencesAt = async (path: string, at: LspPosition) => {
    try {
      return await graph.references(path, at, signal)
    } catch {
      unread.push(path)
      return null
    }
  }

  // The cursor's own symbol is the root and is never reported as impact; the walk answers what a
  // change to it reaches, not what it is.
  const rootOutline = await outlineOf(filePath)
  const root = rootOutline === null ? null : enclosingSymbol(rootOutline, position)
  if (root !== null) visited.add(identity(filePath, root))

  let frontier: readonly { readonly file: string; readonly symbol: ImpactSymbol; readonly depth: number }[] =
    root === null
      // Without a named symbol at the cursor the walk can still report the direct references,
      // because a reference needs no name to be impact.
      ? [{ file: filePath, symbol: { name: '', kind: 'other', selectionRange: { start: position, end: position } }, depth: 0 }]
      : [{ file: filePath, symbol: root, depth: 0 }]

  let truncated = false

  while (frontier.length > 0 && !truncated) {
    const next: { readonly file: string; readonly symbol: ImpactSymbol; readonly depth: number }[] = []
    for (const current of frontier) {
      const references = await referencesAt(current.file, current.symbol.selectionRange.start)
      if (references === null) continue
      for (const reference of references) {
        const tree = await outlineOf(reference.file)
        if (tree === null) continue
        const owner = enclosingSymbol(tree, reference.range.start)
        // A reference that lands in no symbol (a top-level import, a file with no outline) carries
        // no symbol to name or to continue from; it is impact but not a step in the walk.
        if (owner === null || owner.name.length === 0) continue
        const key = identity(reference.file, owner)
        if (visited.has(key)) continue
        if (symbols.length >= maxSymbols) {
          truncated = true
          break
        }
        visited.add(key)
        const entry: ImpactEntry = {
          name: owner.name,
          kind: owner.kind,
          file: reference.file,
          selectionRange: owner.selectionRange,
          depth: current.depth + 1,
          reference: reference.range,
        }
        symbols.push(entry)
        next.push({ file: reference.file, symbol: owner, depth: entry.depth })
      }
      if (truncated) break
    }
    if (truncated) break
    frontier = next
  }

  return { symbols, truncated, unread: [...new Set(unread)] }
}

/**
 * The real walk, over the LSP seam's existing `findReferences` and `getFileOutline` operations.
 *
 * It needs no call-hierarchy capability, which is why it works against any server that can already
 * navigate references and outline a document, and why it reports imports and type-only uses that a
 * call graph would omit.
 *
 * The seam answers in URIs while a query takes a path, so this translates as it goes: the provider's
 * own canonical workspace URI decides how each target URI becomes a path — the same value the seam
 * hands a location result, rather than a host-platform guess at a symlinkable process path.
 */
export class LspImpactGraph implements ImpactGraph {
  /** The provider's canonical workspace URI, learned from the first location result. */
  private workspaceUri: string | undefined

  /**
   * @param lsp - the LSP service whose providers answer the walk.
   * @param workspaceRoot - the workspace the providers index; required, never defaulted.
   */
  constructor(private readonly lsp: LspService, private readonly workspaceRoot: string) {}

  /** @inheritdoc */
  async references(filePath: string, position: LspPosition, signal?: AbortSignal) {
    const result = await this.lsp.query({
      operation: 'findReferences',
      filePath,
      position,
      workspaceRoot: this.workspaceRoot,
    }, signal)
    if (result.kind !== 'locations') return []
    this.workspaceUri = result.resolvedWorkspaceUri
    return result.locations.map(location => ({ file: this.pathOf(location.uri), range: location.range }))
  }

  /** @inheritdoc */
  async outline(filePath: string, signal?: AbortSignal) {
    const result = await this.lsp.query({
      operation: 'getFileOutline',
      filePath,
      workspaceRoot: this.workspaceRoot,
    }, signal)
    return result.kind === 'symbols' ? result.symbols : []
  }

  /** A location URI as the path a later query and the model both use. */
  private pathOf(uri: string): string {
    return this.workspaceUri === undefined ? uri : renderUri(uri, this.workspaceUri)
  }
}
