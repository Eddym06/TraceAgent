/**
 * Pure `ast_search` result handling: ast-grep `--json=stream` records become bounded,
 * workspace-relative matches with one-based coordinates, and matches render back to
 * model-facing text. No I/O, so a UI may re-render a recorded result.
 * @module @deepseek-ai/dsh-tool-ast-grep/render
 */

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

/** Reject a stream that is not one JSON object per non-empty line. */
function parseRecord(line: string, index: number): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    throw new Error(`ast_search received malformed JSON on line ${index + 1} of the ast-grep stream`)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`ast_search received a non-object record on line ${index + 1} of the ast-grep stream`)
  }
  return value as Record<string, unknown>
}

/** Read a required non-negative integer field, or throw the owning diagnostic. */
function requireInteger(source: Record<string, unknown>, key: string): number {
  const value = source[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`ast_search received a record without a valid "${key}"`)
  }
  return value
}

/** Read a required non-empty string field, or throw the owning diagnostic. */
function requireString(source: Record<string, unknown>, key: string): string {
  const value = source[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`ast_search received a record without a valid "${key}"`)
  }
  return value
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

/** Convert an execution-world path to a workspace-relative display path in POSIX form. */
function relativePath(file: string, workspaceRoot: string): string {
  const root = workspaceRoot.endsWith('/') || workspaceRoot.endsWith('\\')
    ? workspaceRoot.slice(0, -1)
    : workspaceRoot
  const normalized = file.replaceAll('\\', '/')
  const normalizedRoot = root.replaceAll('\\', '/')
  if (normalized === normalizedRoot) return '.'
  const prefix = `${normalizedRoot}/`
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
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
  const lines = stdout.split('\n')
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (line.length === 0) continue
    const record = parseRecord(line, index)
    const range = record.range
    if (range === null || typeof range !== 'object' || Array.isArray(range)) {
      throw new Error('ast_search received a record without a range')
    }
    const bounds = range as Record<string, unknown>
    const start = bounds.start
    const end = bounds.end
    if (start === null || typeof start !== 'object' || end === null || typeof end !== 'object') {
      throw new Error('ast_search received a record without start/end positions')
    }
    const startPosition = start as Record<string, unknown>
    const endPosition = end as Record<string, unknown>
    matches.push({
      path: relativePath(requireString(record, 'file'), workspaceRoot),
      // ast-grep's JSON stream reports zero-based lines and columns; the model reads one-based positions.
      line: requireInteger(startPosition, 'line') + 1,
      column: requireInteger(startPosition, 'column') + 1,
      endLine: requireInteger(endPosition, 'line') + 1,
      endColumn: requireInteger(endPosition, 'column') + 1,
      text: requireString(record, 'text'),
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
