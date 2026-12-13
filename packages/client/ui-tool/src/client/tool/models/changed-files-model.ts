import type { ToolCallBlock } from './tool-call-model.ts'

/** One file a shell call changed, copied from persisted tool presentation metadata. */
export interface ChangedFile {
  readonly path: string
  readonly change: 'created' | 'modified' | 'deleted'
}

/** The files a shell call changed; `omitted` counts those the Host did not list. */
export interface ChangedFiles {
  readonly files: readonly ChangedFile[]
  readonly omitted: number
}

/**
 * Narrow the changed-file list saved on a shell result.
 * A failed command still changed what it changed, so errors are listed too.
 * @param block - running or completed tool record.
 * @returns the list, or `null` when the result names no file.
 */
export function changedFilesModel(block: ToolCallBlock): ChangedFiles | null {
  if (!('kind' in block) || typeof block.meta !== 'object' || block.meta === null || Array.isArray(block.meta)) return null
  const saved = (block.meta as Record<string, unknown>).changedFiles
  if (typeof saved !== 'object' || saved === null) return null
  const { files, omitted } = saved as Record<string, unknown>
  if (!Array.isArray(files)) return null
  const output: ChangedFile[] = []
  for (const value of files) {
    if (typeof value !== 'object' || value === null) continue
    const { path, change } = value as Record<string, unknown>
    if (typeof path !== 'string' || (change !== 'created' && change !== 'modified' && change !== 'deleted')) continue
    output.push({ path, change })
  }
  return output.length === 0 ? null : { files: output, omitted: typeof omitted === 'number' && omitted > 0 ? omitted : 0 }
}
