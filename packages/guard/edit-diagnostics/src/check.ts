/**
 * Pure helpers of the post-edit diagnostics guard: which files a tool call names, which lines an
 * edit changed, and the model-facing report.
 * @module @eddym06/traceagent-edit-diagnostics/check
 */

import type { Issue, LineRegion } from './types.ts'

/**
 * File paths named by a file-editing tool call: `file_path`, `edits[].file_path`, or `operations[].file_path`.
 * @param args - the call's raw arguments.
 * @returns the paths, in call order, without duplicates.
 */
export function collectPaths(args: unknown): string[] {
  const value = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
  const names: unknown[] = [value.file_path]
  for (const list of [value.edits, value.operations]) {
    if (Array.isArray(list) && value.preview !== true) {
      names.push(...list.map(entry => (entry as { file_path?: unknown } | null)?.file_path))
    }
  }
  return [...new Set(names.filter((name): name is string => typeof name === 'string' && name.length > 0))]
}

/**
 * The lines of `after` that differ from `before`, as the span between their common first and last
 * lines. Several separate edits in one file widen the span to cover everything between them.
 * @param before - text before the edits; empty for a new file.
 * @param after - text after the edits.
 * @returns the changed span, one-based and inclusive.
 */
export function changedLines(before: string, after: string): LineRegion {
  const oldLines = before.split('\n')
  const newLines = after.split('\n')
  let start = 0
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1
  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  return { from: start + 1, to: newEnd }
}

/**
 * Whether a line lies in the changed span or within `margin` lines of it.
 * @param region - the changed span.
 * @param line - one-based line to test.
 * @param margin - lines of tolerance on each side.
 * @returns true when the line is inside.
 */
export function inRegion(region: LineRegion, line: number, margin: number): boolean {
  return line >= region.from - margin && line <= Math.max(region.from, region.to) + margin
}

/** First line of the end-of-turn steer message. */
const END_OF_TURN_HEADING = 'Your edits introduced errors that were not in these files before. Fix them before finishing:'

/**
 * Render issues as the steer message the model receives.
 * @param issues - new errors, grouped by file in the order given.
 * @param limit - most issues quoted; the rest are counted.
 * @param heading - the first line; defaults to the end-of-turn wording.
 * @returns the message text.
 */
export function formatReport(issues: readonly Issue[], limit: number, heading = END_OF_TURN_HEADING): string {
  const shown = issues.slice(0, limit)
  const lines = [heading]
  let current = ''
  for (const issue of shown) {
    if (issue.path !== current) {
      current = issue.path
      lines.push(issue.path)
    }
    lines.push(`  ${String(issue.line)}:${String(issue.column)} ${issue.message}`)
  }
  if (issues.length > shown.length) lines.push(`(${String(issues.length - shown.length)} more not shown)`)
  return lines.join('\n')
}
