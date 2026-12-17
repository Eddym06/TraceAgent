/**
 * Pure `ast_replace` planning: ast-grep `--json=stream` records become exact
 * byte-range rewrites, and a file's rewrites are applied to its bytes in memory.
 * No I/O, so a preview and an applied run share one planner and one renderer.
 *
 * ast-grep reports both a zero-based `range.byteOffset` pair and the computed
 * `replacement` text for every match, so a rewrite is an exact splice of the
 * matched node rather than a re-search for its text. Positions are bytes into
 * the raw file, which is why the applier works on bytes and never decodes.
 * @module @eddym06/traceagent-tool-ast-grep/replace
 */

import { relativePath, requireInteger, requireObject, requireString, streamRecords } from './wire.ts'

/** Diagnostics from this module name the tool the model called. */
const OPERATION = 'ast_replace'

/** One exact rewrite of one byte range in one file. */
export interface AstRewrite {
  /** Workspace-relative display path of the file. */
  readonly path: string
  /** Execution-world path of the file; rewrites group by this value. */
  readonly file: string
  /** Zero-based inclusive byte offset where the matched node starts. */
  readonly startByte: number
  /** Zero-based exclusive byte offset where the matched node ends. */
  readonly endByte: number
  /** The text ast-grep computed for this match; empty deletes the matched node. */
  readonly replacement: string
  /** The exact matched source text. */
  readonly text: string
  /** One-based line of the match start. */
  readonly line: number
  /** One-based column of the match start. */
  readonly column: number
}

/** One file's contribution to a replace run. */
export interface AstReplaceFile {
  /** Workspace-relative path. */
  path: string
  /** Rewrites applied to this file. */
  rewrites: number
  /** Line-count change from applying them; negative when the edit removed lines. */
  lineDelta: number
}

/** The tool's result value. */
export interface AstReplaceValue {
  /** Whether the run published the rewrites or only reported them. */
  mode: 'apply' | 'preview'
  /** Distinct files whose content the rewrites change. */
  changedFiles: number
  /** Total rewrites across those files. */
  totalRewrites: number
  /** Per-file rewrite counts in path order. */
  files: AstReplaceFile[]
  /** Bounded unified diff of every changed file; present only on a preview that changes something. */
  diff?: string
}

/**
 * Read the rewrite text ast-grep computed for one match.
 * @param record - one parsed stream record.
 * @returns the replacement text, which is empty when the rewrite deletes the node.
 * @throws Error when the record carries no replacement, which means ast-grep ran without `--rewrite`.
 */
function requireReplacement(record: Record<string, unknown>): string {
  const value = record.replacement
  if (typeof value !== 'string') {
    throw new Error(`${OPERATION} received a record without a replacement; the command must request one`)
  }
  return value
}

/**
 * Parse one ast-grep `--json=stream` rewrite payload. Requires the command to have
 * asked for rewrites; a search-only payload has no replacement and is rejected.
 * @param stdout - the complete captured stdout (one JSON record per non-empty line).
 * @param workspaceRoot - execution-world path of the workspace, used to relativize results.
 * @returns rewrites sorted by file then position.
 * @throws Error when a non-empty line is not a valid ast-grep rewrite record.
 */
export function parseAstRewriteStream(stdout: string, workspaceRoot: string): AstRewrite[] {
  const rewrites: AstRewrite[] = []
  for (const { record } of streamRecords(stdout, OPERATION)) {
    const range = requireObject(record, 'range', OPERATION)
    const offsets = requireObject(range, 'byteOffset', OPERATION)
    const start = requireObject(range, 'start', OPERATION)
    const file = requireString(record, 'file', OPERATION)
    rewrites.push({
      path: relativePath(file, workspaceRoot),
      file,
      startByte: requireInteger(offsets, 'start', OPERATION),
      endByte: requireInteger(offsets, 'end', OPERATION),
      replacement: requireReplacement(record),
      text: requireString(record, 'text', OPERATION),
      line: requireInteger(start, 'line', OPERATION) + 1,
      column: requireInteger(start, 'column', OPERATION) + 1,
    })
  }
  return rewrites.sort((left, right) =>
    left.path < right.path
      ? -1
      : left.path > right.path
        ? 1
        : left.startByte - right.startByte)
}

/**
 * Group rewrites by the execution-world file they belong to, preserving first-seen order.
 * @param rewrites - every parsed rewrite.
 * @returns one entry per file, each holding that file's rewrites in byte order.
 */
export function groupRewritesByFile(rewrites: readonly AstRewrite[]): Map<string, AstRewrite[]> {
  const grouped = new Map<string, AstRewrite[]>()
  for (const rewrite of rewrites) {
    const existing = grouped.get(rewrite.file)
    if (existing === undefined) grouped.set(rewrite.file, [rewrite])
    else existing.push(rewrite)
  }
  return grouped
}

/**
 * Apply one file's rewrites to its bytes.
 *
 * Rewrites are spliced from the highest byte offset down, so every offset still
 * refers to the original content: each splice only ever rewrites bytes above the
 * region already rewritten. Overlapping matches are rejected rather than resolved,
 * because ast-grep never reports them for a normal pattern and silently choosing a
 * winner would corrupt the file.
 *
 * @param bytes - the file's original bytes.
 * @param rewrites - that file's rewrites.
 * @returns the rewritten bytes, or the input unchanged when there is nothing to apply.
 * @throws Error when a range is invalid or two rewrites overlap.
 */
export function applyRewrites(bytes: Uint8Array, rewrites: readonly AstRewrite[]): Uint8Array {
  const encoder = new TextEncoder()
  const ordered = [...rewrites].sort((left, right) =>
    right.startByte - left.startByte || right.endByte - left.endByte)
  let result = bytes
  let ceiling = bytes.byteLength
  for (const rewrite of ordered) {
    if (rewrite.startByte >= rewrite.endByte || rewrite.endByte > bytes.byteLength) {
      throw new Error(`${OPERATION}: ast-grep reported an invalid byte range ${String(rewrite.startByte)}-${String(rewrite.endByte)} in ${rewrite.path}`)
    }
    if (rewrite.endByte > ceiling) {
      throw new Error(`${OPERATION}: ast-grep reported overlapping matches in ${rewrite.path}; narrow the pattern so matched nodes cannot nest`)
    }
    const replacement = encoder.encode(rewrite.replacement)
    const next = new Uint8Array(result.byteLength - (rewrite.endByte - rewrite.startByte) + replacement.byteLength)
    next.set(result.subarray(0, rewrite.startByte), 0)
    next.set(replacement, rewrite.startByte)
    next.set(result.subarray(rewrite.endByte), rewrite.startByte + replacement.byteLength)
    result = next
    ceiling = rewrite.startByte
  }
  return result
}

/**
 * Whether two byte spans are equal. A rewrite whose replacement reproduces the
 * matched text leaves the file unchanged, and writing it anyway would publish a
 * new version and re-notify every observer for no reason.
 * @param left - one byte span.
 * @param right - the other byte span.
 * @returns whether the two spans hold identical bytes.
 */
export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false
  for (let index = 0; index < left.byteLength; index++) {
    if (left[index] !== right[index]) return false
  }
  return true
}

/**
 * Count the lines a byte span occupies, so a rewrite's line delta is measurable
 * without decoding the whole file.
 * @param text - text to measure.
 * @returns one plus the number of newline characters.
 */
function countLines(text: Uint8Array): number {
  let lines = 1
  for (const byte of text) {
    if (byte === 10) lines++
  }
  return lines
}

/**
 * Build the tool value for one run.
 * @param files - per-file rewrite counts and byte spans, in path order.
 * @param mode - whether the run published the rewrites or only reported them.
 * @param diff - the bounded unified diff a preview reports; omitted on an applied run.
 * @returns the result value.
 */
export function buildReplaceValue(
  files: readonly AstReplaceFile[],
  mode: 'apply' | 'preview',
  diff?: string,
): AstReplaceValue {
  return {
    mode,
    changedFiles: files.length,
    totalRewrites: files.reduce((total, file) => total + file.rewrites, 0),
    files: [...files],
    ...diff === undefined ? {} : { diff },
  }
}

/**
 * Measure one file's line delta from its before and after bytes.
 * @param before - the file's original bytes.
 * @param after - the file's rewritten bytes.
 * @returns the line-count change; negative when the edit removed lines.
 */
export function lineDelta(before: Uint8Array, after: Uint8Array): number {
  return countLines(after) - countLines(before)
}

/**
 * Render the model-facing summary of one replace run.
 * @param value - the result value.
 * @param pattern - the queried pattern, included so a transcript is self-describing.
 * @param rewrite - the requested rewrite, included for the same reason.
 * @returns the rendered text, or a distinct no-match line.
 */
export function formatReplace(value: AstReplaceValue, pattern: string, rewrite: string): string {
  const verb = value.mode === 'preview' ? 'would rewrite' : 'rewrote'
  if (value.totalRewrites === 0) return `No structural matches for ${pattern}; nothing to rewrite.`
  const lines = value.files.map(file =>
    `${file.path}: ${String(file.rewrites)} ${file.rewrites === 1 ? 'rewrite' : 'rewrites'} (${file.lineDelta >= 0 ? '+' : ''}${String(file.lineDelta)} lines)`)
  const header = `${verb} ${String(value.totalRewrites)} match${value.totalRewrites === 1 ? '' : 'es'} in ${String(value.changedFiles)} file${value.changedFiles === 1 ? '' : 's'}: ${pattern} → ${rewrite}`
  const trailer = value.mode === 'preview' ? '\nPreview only: no file was changed.' : ''
  const diff = value.diff === undefined || value.diff === '' ? '' : `\n\n${value.diff}`
  return `${header}\n${lines.join('\n')}${trailer}${diff}`
}
