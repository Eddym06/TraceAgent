/** Per-file undo of one Turn's workspace edits from its start checkpoint. */

import { randomUUID } from 'node:crypto'
import { chmod, copyFile, lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { canonicalPath } from '@eddym06/traceagent-sandbox'
import type { CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'

/** Why one requested file was not restored. */
export type RevertFailureReason = 'outside-workspace' | 'unsupported-entry' | 'write-failed'

/** One file that could not be restored. */
export interface RevertFailure {
  readonly path: string
  readonly reason: RevertFailureReason
}

/** Outcome of one undo request; every requested path appears in exactly one list. */
export interface RevertFilesResult {
  readonly reverted: readonly string[]
  readonly failed: readonly RevertFailure[]
}

/** Inputs shared by every file of one undo request. */
export interface RevertFilesPlan {
  readonly store: Pick<CheckpointStore, 'get' | 'blob'>
  /** Manifest captured at the start of the Turn being undone. */
  readonly manifestId: string
  /** Directory the Agent edited; the manifest root that matches it is used. */
  readonly physicalRoot: string
  /** Session working directory, accepted as an alternative prefix for absolute paths. */
  readonly logicalRoot?: string | undefined
  /** Directory that receives a copy of every file before it is overwritten or deleted. */
  readonly backupDir: string
}

/**
 * Express a requested path relative to the workspace root.
 * @param path - absolute path under the physical or logical root, or a root-relative path.
 * @param plan - roots that may prefix an absolute path.
 * @returns the POSIX relative path, or undefined when it is empty or escapes the root.
 */
function toRelative(path: string, plan: RevertFilesPlan): string | undefined {
  let rel = path
  if (isAbsolute(path)) {
    const prefix = [plan.physicalRoot, plan.logicalRoot].find((root) => {
      if (root === undefined) return false
      const diff = relative(resolve(root), resolve(path))
      // On Windows a path on another drive has no relative form, so `relative`
      // returns it absolute; that alone would read as inside this root.
      return !isAbsolute(diff) && !diff.startsWith('..')
    })
    if (prefix === undefined) return undefined
    rel = relative(resolve(prefix), resolve(path))
  }
  const parts = rel.split(/[\\/]+/).filter(part => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) return undefined
  return parts.join('/')
}

/**
 * Whether the target's existing parent directory resolves inside the real root.
 * @param target - absolute destination path.
 * @param root - physical workspace root.
 * @returns false when a symlinked directory leads outside the root. The walk ends at the root, which exists.
 */
export async function parentInsideRoot(target: string, root: string): Promise<boolean> {
  const realRoot = await realpath(root)
  let probe = dirname(target)
  for (;;) {
    // A missing directory has no real path yet; its nearest existing ancestor decides.
    const real = await realpath(probe).catch(() => undefined)
    if (real !== undefined) return !relative(realRoot, real).startsWith('..')
    probe = dirname(probe)
  }
}

/**
 * Restore the requested files to their state at the Turn checkpoint: files
 * present then are rewritten from the stored content, files absent then are
 * deleted. Every file is copied to `backupDir` first.
 * @param plan - checkpoint, roots, and backup location.
 * @param paths - files to restore.
 * @returns which paths were restored and which failed.
 * @throws When the checkpoint does not cover the physical root.
 */export async function revertFiles(plan: RevertFilesPlan, paths: readonly string[]): Promise<RevertFilesResult> {
  const manifest = await plan.store.get(plan.manifestId)
  // The manifest records the root as the checkpoint captured it, which on
  // Windows can be the long form of a path the caller later spells with an
  // 8.3 short name. Compare canonical identities, not spellings.
  const physicalRoot = canonicalPath(plan.physicalRoot)
  let root: (typeof manifest.roots)[number] | undefined
  for (const candidate of manifest.roots) {
    if (canonicalPath(candidate.root) === physicalRoot) {
      root = candidate
      break
    }
  }
  if (root === undefined) throw new Error(`checkpoint ${plan.manifestId} does not cover ${plan.physicalRoot}`)
  const entries = new Map(root.entries.map(entry => [entry.path, entry]))
  const reverted: string[] = []
  const failed: RevertFailure[] = []
  for (const path of paths) {
    const rel = toRelative(path, plan)
    if (rel === undefined) {
      failed.push({ path, reason: 'outside-workspace' })
      continue
    }
    const target = join(plan.physicalRoot, ...rel.split('/'))
    try {
      if (!await parentInsideRoot(target, plan.physicalRoot)) {
        failed.push({ path, reason: 'outside-workspace' })
        continue
      }
      const entry = entries.get(rel)
      if (entry !== undefined && entry.kind !== 'file') {
        failed.push({ path, reason: 'unsupported-entry' })
        continue
      }
      const current = await lstat(target).catch(() => undefined)
      if (current?.isDirectory() === true) {
        failed.push({ path, reason: 'unsupported-entry' })
        continue
      }
      if (current !== undefined) {
        const backup = join(plan.backupDir, ...rel.split('/'))
        await mkdir(dirname(backup), { recursive: true })
        await copyFile(target, backup)
      }
      if (entry === undefined) {
        await rm(target, { force: true })
      } else {
        // Manifest entries of kind `file` always carry a content hash.
        const content = await plan.store.blob(entry.hash as string)
        await mkdir(dirname(target), { recursive: true })
        const staged = `${target}.ta-undo-${randomUUID()}`
        await writeFile(staged, content, { mode: entry.executable ? 0o755 : 0o644 })
        await chmod(staged, entry.executable ? 0o755 : 0o644)
        await rename(staged, target)
      }
      reverted.push(path)
    } catch {
      // Any filesystem error leaves this file for the user to resolve; the other files still proceed.
      failed.push({ path, reason: 'write-failed' })
    }
  }
  return { reverted, failed }
}
