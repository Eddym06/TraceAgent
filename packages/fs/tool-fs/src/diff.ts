/**
 * Result-time contextual diff presentation for write and edit. Storage returns before/after
 * text; this model-facing layer derives one three-line-context card per applied hunk.
 * @module @eddym06/traceagent-tool-fs/src/diff
 */

import { structuredPatch } from 'diff'
import type { FileDiff } from '@eddym06/traceagent-tools'

/** Context lines shown on each side of an applied hunk. */
export const DIFF_CONTEXT = 3

/**
 * The `write`/`edit` tools' private `tool/result` `meta` payload: the applied
 * contextual-diff hunks. Attached opaquely (as `unknown`) on the tool result and
 * persisted with the session log — it must be JSON-serializable (the session
 * validates this at `append`), so `presentResult` reproduces the diff card on
 * replay. The producing tool owns and narrows this opaque shape.
 */
export type FsDiffMeta = { diffs: FileDiff[] }

/**
 * Compute one {@link FileDiff} per hunk between `before` and `after`, each carrying the
 * applied change plus {@link DIFF_CONTEXT} context lines. Pure insertions use `oldText: null`,
 * patch-only no-newline markers are omitted, and scattered replacements remain separate hunks.
 *
 * @param path - the path stamped on every produced diff (the model-facing `file_path`; the
 *   bridge relativizes it).
 * @param before - the file text before the change (the backend's LF-normalized diff basis).
 * @param after - the file text after the change, on the same basis.
 * @returns one diff per applied hunk, in file order; empty when the texts are identical.
 */
export function computeHunkDiffs(path: string, before: string, after: string): FileDiff[] {
  const patch = structuredPatch('', '', before, after, undefined, undefined, { context: DIFF_CONTEXT })
  const diffs: FileDiff[] = []
  for (const hunk of patch.hunks) {
    const oldLines: string[] = []
    const newLines: string[] = []
    for (const line of hunk.lines) {
      // The unified-diff marker for a missing trailing newline annotates the
      // patch, not the content — skip it so it never leaks into a diff block.
      if (line.startsWith('\\')) continue
      const text = line.slice(1)
      if (line.startsWith('-')) {
        oldLines.push(text)
      } else if (line.startsWith('+')) {
        newLines.push(text)
      } else {
        // A context (unchanged) line appears on both sides.
        oldLines.push(text)
        newLines.push(text)
      }
    }
    diffs.push({ path, oldText: oldLines.length > 0 ? oldLines.join('\n') : null, newText: newLines.join('\n') })
  }
  return diffs
}

/**
 * Count added and removed lines from the same complete contents used for the applied diff.
 * @param before - complete file contents before mutation.
 * @param after - complete file contents after mutation.
 * @returns inserted and deleted line counts.
 */
export function changedLineCounts(before: string, after: string): { added: number; removed: number } {
  const patch = structuredPatch('', '', before, after, undefined, undefined, { context: 0 })
  let added = 0
  let removed = 0
  for (const hunk of patch.hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added++
      else if (line.startsWith('-')) removed++
    }
  }
  return { added, removed }
}

/** Whether `value` is a valid {@link FileDiff} (defensive narrowing from opaque `meta`). */
function isFileDiff(value: unknown): value is FileDiff {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const { path, oldText, newText } = value as Record<string, unknown>
  return typeof path === 'string'
    && (oldText === null || typeof oldText === 'string')
    && typeof newText === 'string'
}

/**
 * Narrow opaque live or replayed result metadata to non-empty file diffs. Malformed metadata
 * returns `undefined` so presentation can fall back instead of throwing during replay.
 * @param meta - result metadata.
 * @returns validated hunks, or `undefined` for absent or malformed data.
 */
export function diffsFromMeta(meta: unknown): FileDiff[] | undefined {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return undefined
  const diffs = (meta as Record<string, unknown>).diffs
  if (!Array.isArray(diffs) || diffs.length === 0 || !diffs.every(isFileDiff)) return undefined
  return diffs
}

/** Output schema of a tool that reports the file text before and after it changed. */
export const BEFORE_AFTER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    before: { type: 'string', required: true },
    after: { type: 'string', required: true },
  },
} as const

/**
 * Presentation metadata for one changed file: its applied hunks and line counts.
 * @param path - the file as the call named it.
 * @param before - the prior text, or null for a newly created file.
 * @param after - the text now on disk.
 * @returns the diffs and file delta the tool card renders.
 */
export function changePresentation(
  path: string,
  before: string | null,
  after: string,
): {
  diffs: { path: string; oldText: string | null; newText: string }[]
  fileDeltas: { path: string; linesAdded: number; linesRemoved: number }[]
} {
  const delta = changedLineCounts(before ?? '', after)
  return {
    diffs: before === null
      ? []
      : computeHunkDiffs(path, before, after).map(({ path: file, oldText, newText }) => ({ path: file, oldText, newText })),
    fileDeltas: [{ path, linesAdded: delta.added, linesRemoved: delta.removed }],
  }
}

/**
 * The diff card a finished edit shows from its recorded metadata.
 * @param path - the file as the call named it.
 * @param result - the tool result.
 * @returns the card, or undefined for errors and malformed replay metadata.
 */
export function appliedDiffView(
  path: string,
  result: { isError?: boolean; meta?: unknown },
): { card: 'diff'; title: string; diffs: FileDiff[] } | undefined {
  if (result.isError) return undefined
  const diffs = diffsFromMeta(result.meta)
  if (diffs === undefined) return undefined
  return { card: 'diff' as const, title: `Edit ${path}`, diffs }
}
