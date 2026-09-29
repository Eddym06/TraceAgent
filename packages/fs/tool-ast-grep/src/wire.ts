/**
 * Shared ast-grep `--json=stream` parsing primitives. One JSON object per
 * non-empty line; required fields are read through one code path so the search
 * and rewrite readers reject malformed input with the same diagnostics and the
 * same names for the same fields.
 * @module @eddym06/traceagent-tool-ast-grep/wire
 */

/**
 * Reject a stream line that is not exactly one JSON object.
 * @param line - one trimmed, non-empty line of the stream.
 * @param index - zero-based index of the raw line, used in the diagnostic.
 * @param operation - tool name used in diagnostics.
 * @returns the parsed record.
 * @throws Error when the line is not valid JSON or is not a JSON object.
 */
export function parseRecord(line: string, index: number, operation: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    throw new Error(`${operation} received malformed JSON on line ${String(index + 1)} of the ast-grep stream`)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${operation} received a non-object record on line ${String(index + 1)} of the ast-grep stream`)
  }
  return value as Record<string, unknown>
}

/**
 * Read a required non-negative integer field.
 * @param source - the record to read from.
 * @param key - the field name.
 * @param operation - tool name used in diagnostics.
 * @returns the field value.
 * @throws Error when the field is absent or is not a non-negative safe integer.
 */
export function requireInteger(source: Record<string, unknown>, key: string, operation: string): number {
  const value = source[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${operation} received a record without a valid "${key}"`)
  }
  return value
}

/**
 * Read a required non-empty string field.
 * @param source - the record to read from.
 * @param key - the field name.
 * @param operation - tool name used in diagnostics.
 * @returns the field value.
 * @throws Error when the field is absent or is not a non-empty string.
 */
export function requireString(source: Record<string, unknown>, key: string, operation: string): string {
  const value = source[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${operation} received a record without a valid "${key}"`)
  }
  return value
}

/**
 * Read a required non-empty plain object field.
 * @param source - the record to read from.
 * @param key - the field name.
 * @param operation - tool name used in diagnostics.
 * @returns the field value.
 * @throws Error when the field is absent, an array, or not an object.
 */
export function requireObject(
  source: Record<string, unknown>,
  key: string,
  operation: string,
): Record<string, unknown> {
  const value = source[key]
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${operation} received a record without a ${key}`)
  }
  return value as Record<string, unknown>
}

/**
 * Convert an execution-world path to a workspace-relative display path in POSIX form.
 * @param file - the execution-world path to convert.
 * @param workspaceRoot - execution-world path of the workspace that bounds it.
 * @returns the workspace-relative path, or the normalized input when it lies outside the root.
 */
export function relativePath(file: string, workspaceRoot: string): string {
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
 * Split captured stdout into its records. Blank lines are skipped, and each
 * record keeps the index of the raw line it came from so a diagnostic can name
 * the position in the stream the model's tool actually produced.
 * @param stdout - the complete captured stdout.
 * @param operation - tool name used in diagnostics.
 * @returns one parsed record per non-empty line, in stream order.
 * @throws Error when a non-empty line is not a JSON object.
 */
export function streamRecords(
  stdout: string,
  operation: string,
): { readonly index: number; readonly record: Record<string, unknown> }[] {
  const records: { index: number; record: Record<string, unknown> }[] = []
  for (const [index, raw] of stdout.split('\n').entries()) {
    const line = raw.trim()
    if (line.length === 0) continue
    records.push({ index, record: parseRecord(line, index, operation) })
  }
  return records
}
