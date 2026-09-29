/**
 * Pure `ast_search` result handling: ast-grep `--json=stream` records become bounded,
 * workspace-relative matches with one-based coordinates, and matches render back to
 * model-facing text. No I/O, so a UI may re-render a recorded result.
 * @module @eddym06/traceagent-tool-ast-grep/render
 */

import { relativePath, requireInteger, requireObject, requireString, streamRecords } from './wire.ts'

/** Diagnostics from this module name the tool the model called. */
const OPERATION = 'ast_search'

/** One structural match; line and column coordinates are one-based, matching the model convention. */
export interface AstMatch {
  /** Workspace-relative path of the matched file. */
  path: string
  /** One-based line of the match start. */
  line: number
  /** One-based UTF-8 column of the match start. */
  column: number
  /** One-based line of the match end. */
  endLine: number
  /** One-based column of the match end. */
  endColumn: number
  /** Exact matched source text. */
  text: string
  /** Metavariable bindings rendered as `NAME=value` pairs, comma-separated; empty when the pattern declares none. */
  metaVariables: string
}

/** Parsed, capped search output. */
export interface AstSearchValue {
  /** Retained matches, grouped by file in stable path order. */
  matches: AstMatch[]
  /** Number of distinct files represented in `matches`. */
  fileCount: number
  /** Matches dropped by the caller's cap. */
  omitted: number
}

/** Render the `single` metavariable bindings, which are the whole-node captures a pattern declares. */
function renderMetaVariables(value: unknown): string {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ''
  const single = (value as Record<string, unknown>).single
  if (single === null || typeof single !== 'object' || Array.isArray(single)) return ''
  const pairs: string[] = []
  for (const [name, binding] of Object.entries(single as Record<string, unknown>)) {
    if (binding === null || typeof binding !== 'object' || Array.isArray(binding)) continue
    const text = (binding as Record<string, unknown>).text
    if (typeof text === 'string') pairs.push(`${name}=${text}`)
  }
  return pairs.join(', ')
}

/**
 * Parse one ast-grep `--json=stream` payload into ordered matches.
 * @param stdout - the complete captured stdout (one JSON record per non-empty line).
 * @param workspaceRoot - execution-world path of the searched workspace, used to relativize results.
 * @returns matches sorted by path then position.
 * @throws Error when a non-empty line is not a valid ast-grep record.
 */
export function parseAstStream(stdout: string, workspaceRoot: string): AstMatch[] {
  const matches: AstMatch[] = []
  for (const { record } of streamRecords(stdout, OPERATION)) {
    const bounds = requireObject(record, 'range', OPERATION)
    const startPosition = requireObject(bounds, 'start', OPERATION)
    const endPosition = requireObject(bounds, 'end', OPERATION)
    matches.push({
      path: relativePath(requireString(record, 'file', OPERATION), workspaceRoot),
      // ast-grep's JSON stream reports zero-based lines and columns; the model reads one-based positions.
      line: requireInteger(startPosition, 'line', OPERATION) + 1,
      column: requireInteger(startPosition, 'column', OPERATION) + 1,
      endLine: requireInteger(endPosition, 'line', OPERATION) + 1,
      endColumn: requireInteger(endPosition, 'column', OPERATION) + 1,
      text: requireString(record, 'text', OPERATION),
      metaVariables: renderMetaVariables(record.metaVariables),
    })
  }
  return matches.sort((left, right) =>
    left.path < right.path
      ? -1
      : left.path > right.path
        ? 1
        : left.line - right.line || left.column - right.column)
}

/**
 * Group matches by file and apply the caller's cap.
 * @param matches - every parsed match.
 * @param maxMatches - largest number of matches retained.
 * @returns the capped value with its file count and omitted-match count.
 */
export function boundMatches(matches: readonly AstMatch[], maxMatches: number): AstSearchValue {
  const retained = matches.slice(0, maxMatches)
  return {
    matches: retained,
    fileCount: new Set(retained.map(match => match.path)).size,
    omitted: matches.length - retained.length,
  }
}

/**
 * Render the model-facing summary of one search.
 * @param value - the capped search value.
 * @param pattern - the queried ast-grep pattern, included so a transcript is self-describing.
 * @returns the rendered text, or a distinct no-match line.
 */
export function formatSearch(value: AstSearchValue, pattern: string): string {
  if (value.matches.length === 0) return `No structural matches for ${pattern}.`
  const lines = value.matches.map((match) => {
    const binding = match.metaVariables.length === 0 ? '' : `  (${match.metaVariables})`
    return `${match.path}:${String(match.line)}:${String(match.column)}  ${match.text}${binding}`
  })
  const header = `${String(value.matches.length)} match${value.matches.length === 1 ? '' : 'es'} in ${String(value.fileCount)} file${value.fileCount === 1 ? '' : 's'}`
  const omitted = value.omitted === 0 ? '' : `\n… ${String(value.omitted)} more match${value.omitted === 1 ? '' : 'es'} omitted.`
  return `${header}\n${lines.join('\n')}${omitted}`
}
