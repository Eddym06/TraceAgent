import { lstat, readdir } from 'node:fs/promises'
import type { Dirent, Stats } from 'node:fs'
import { join } from 'node:path'
import { VCS_METADATA } from './tree-copy.ts'
import type { IoLimiter } from './types.ts'
import { isExcludedAsset, MAX_ASSET_BYTES } from './asset-policy.ts'

/** How large a workspace may be before copying it becomes the slowest part of starting a session. */
export interface WorkspaceSizeLimits {
  /** Most file bytes a copy may cover. */
  maxBytes: number
  /** Most files and symlinks a copy may cover. */
  maxFiles: number
}

/** File count and size of a workspace. */
export interface WorkspaceMeasurement {
  /** Whether a limit was passed; the walk stops as soon as one is, so the totals are then lower bounds. */
  exceeded: boolean
  /** Files and symlinks counted. */
  files: number
  /** File bytes counted. */
  bytes: number
}

/** Filesystem reads the measurement needs. */
export interface WorkspaceMeasureOperations {
  readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  lstat(path: string): Promise<Stats>
}

const HOST_MEASURE_FILES: WorkspaceMeasureOperations = { readdir, lstat }

/**
 * Measure what a copy of a workspace would cover, using the copy's own
 * exclusions (version-control metadata and `node_modules` directories), and
 * stop at the first limit passed. A workspace over a limit costs only the part
 * of the walk needed to pass it, so deciding "too big" stays fast on a huge tree.
 *
 * @param root - workspace root.
 * @param limits - the sizes beyond which the workspace counts as too large.
 * @param options - filesystem operations and the limiter that paces them.
 * @returns totals so far and whether a limit was passed.
 */
export async function measureWorkspace(
  root: string,
  limits: WorkspaceSizeLimits,
  options: { files?: WorkspaceMeasureOperations; limiter?: IoLimiter } = {},
): Promise<WorkspaceMeasurement> {
  const files = options.files ?? HOST_MEASURE_FILES
  const limiter = options.limiter ?? { run: task => task() }
  const total = { files: 0, bytes: 0, exceeded: false }

  async function visit(directory: string): Promise<void> {
    const children = await limiter.run(() => files.readdir(directory, { withFileTypes: true }))
    const work: Array<Promise<void>> = []
    for (const child of children) {
      if (total.exceeded) break
      if (VCS_METADATA.has(child.name) || (child.name === 'node_modules' && child.isDirectory())) continue
      if (isExcludedAsset(child.name)) continue
      const path = join(directory, child.name)
      if (child.isDirectory()) {
        work.push(visit(path))
        continue
      }
      if (child.isFile()) {
        work.push(limiter.run(async () => {
          if (total.exceeded) return
          // Read the size first: `total.bytes += await ...` would sum into a stale total across concurrent reads.
          const { size } = await files.lstat(path)
          if (size > MAX_ASSET_BYTES) return
          total.files += 1
          if (total.files > limits.maxFiles) total.exceeded = true
          total.bytes += size
          if (total.bytes > limits.maxBytes) total.exceeded = true
        }))
      } else {
        total.files += 1
        if (total.files > limits.maxFiles) total.exceeded = true
      }
    }
    await Promise.all(work)
  }

  await visit(root)
  return total
}
