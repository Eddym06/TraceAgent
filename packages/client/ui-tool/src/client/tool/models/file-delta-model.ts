import type { ToolCallBlock } from './tool-call-model.ts'

/** One file's applied line-count summary, copied from persisted tool presentation metadata. */
export interface FileDeltaPill {
  readonly path: string
  readonly linesAdded: number
  readonly linesRemoved: number
}

/**
 * Narrow presentation metadata saved by filesystem mutation tools.
 * @param block - running or completed tool record.
 * @returns valid file deltas, or an empty array when unavailable.
 */
export function fileDeltaModel(block: ToolCallBlock): FileDeltaPill[] {
  if (!('kind' in block) || block.isError || block.meta === undefined
    || typeof block.meta !== 'object' || block.meta === null || Array.isArray(block.meta)) return []
  const deltas = (block.meta as Record<string, unknown>).fileDeltas
  if (!Array.isArray(deltas)) return []
  const output: FileDeltaPill[] = []
  for (const value of deltas) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const row = value as Record<string, unknown>
    if (typeof row.path !== 'string' || typeof row.linesAdded !== 'number'
      || !Number.isSafeInteger(row.linesAdded) || row.linesAdded < 0
      || typeof row.linesRemoved !== 'number' || !Number.isSafeInteger(row.linesRemoved)
      || row.linesRemoved < 0 || (row.linesAdded === 0 && row.linesRemoved === 0)) continue
    output.push({ path: row.path, linesAdded: row.linesAdded, linesRemoved: row.linesRemoved })
  }
  return output
}
