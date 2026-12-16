/** Bounded, best-effort comparison around a completed shell call. */
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import type { FileSystem, FsTarget, FsVersion } from '@eddym06/traceagent-fs'
import type { JournalExclusions } from './change-journal.ts'
import { isExcludedJournalPath } from './change-journal.ts'

/** Limits on how much of the workspace an external snapshot reads. */
export interface ExternalSnapshotLimits {
  readonly maxFiles: number
  readonly maxBytes: number
  readonly maxFileBytes: number
}

/** One file in an external snapshot. */
export interface ExternalSnapshotEntry {
  readonly bytes: Uint8Array
  readonly hash: string
  readonly version: FsVersion
}

/** Snapshot of workspace files, for spotting changes made outside the agent. */
export interface ExternalSnapshot {
  readonly entries: ReadonlyMap<string, ExternalSnapshotEntry>
  /** Paths observed but not read, which must never be mistaken for new or deleted files. */
  readonly skipped: ReadonlySet<string>
  /** Version of each regular file left unread for the limits, so a change to it is still seen. */
  readonly unread: ReadonlyMap<string, FsVersion>
}

/** One file that differs between the snapshots taken around a shell call. */
export interface ShellFileChange {
  readonly path: string
  readonly change: 'created' | 'modified' | 'deleted'
}

/**
 * Name the files that differ between two snapshots of one workspace.
 * Content hashes decide when both sides were read; otherwise versions do.
 * @param before - snapshot taken before the call.
 * @param after - snapshot taken after it.
 * @returns the changes sorted by path; paths whose earlier or later state is unknown are left out.
 */
export function changedFiles(before: ExternalSnapshot, after: ExternalSnapshot): ShellFileChange[] {
  const paths = new Set([...before.entries.keys(), ...before.unread.keys(), ...after.entries.keys(), ...after.unread.keys()])
  const changes: ShellFileChange[] = []
  for (const path of [...paths].sort()) {
    const old = before.entries.get(path)
    const next = after.entries.get(path)
    const oldVersion = old?.version ?? before.unread.get(path)
    const nextVersion = next?.version ?? after.unread.get(path)
    if (oldVersion === undefined) {
      if (!externalPathSkipped(path, before.skipped)) changes.push({ path, change: 'created' })
    } else if (nextVersion === undefined) {
      if (!externalPathSkipped(path, after.skipped)) changes.push({ path, change: 'deleted' })
    } else if (old !== undefined && next !== undefined ? old.hash !== next.hash : oldVersion !== nextVersion) {
      changes.push({ path, change: 'modified' })
    }
  }
  return changes
}

/**
 * A skipped file or ancestor makes the state of this path unknown.
 * @param path - path to work on.
 * @param skipped - paths the snapshot could not read.
 * @returns whether the path or one of its ancestors was skipped.
 */
export function externalPathSkipped(path: string, skipped: ReadonlySet<string>): boolean {
  const parts = path.split('/')
  for (let length = 1; length <= parts.length; length += 1) {
    if (skipped.has(parts.slice(0, length).join('/'))) return true
  }
  return false
}

/**
 * What the model reads about the files its command changed.
 * @param changes - listed changes.
 * @param omitted - further changed paths that are only counted.
 * @returns one bracketed line.
 */
export function changedFilesNote(changes: readonly ShellFileChange[], omitted: number): string {
  const listed = changes.map(({ path, change }) => `${change} ${path}`).join('; ')
  return `[files changed by this command: ${listed}${omitted > 0 ? `; and ${String(omitted)} more` : ''}]`
}

/**
 * Read a stable, bounded file baseline without retaining excluded paths.
 * @param fs - filesystem service used for reads and writes.
 * @param root - workspace root directory.
 * @param limits - file-count and size limits for the snapshot.
 * @param exclusions - patterns left out of the capture.
 * @param signal - aborts the work when signalled.
 * @param previous - previous snapshot to reuse unchanged entries from.
 * @param dataHome - TraceAgent data directory, left out of the snapshot.
 * @returns resolves with the new snapshot.
 */
export async function captureExternalSnapshot(
  fs: FileSystem,
  root: string,
  limits: ExternalSnapshotLimits,
  exclusions: JournalExclusions,
  signal?: AbortSignal,
  previous?: ExternalSnapshot,
  dataHome?: string,
): Promise<ExternalSnapshot> {
  const base = await fs.resolve(root, signal === undefined ? {} : { signal })
  const result = new Map<string, ExternalSnapshotEntry>()
  const skipped = new Set<string>()
  const unread = new Map<string, FsVersion>()
  let bytes = 0
  async function visit(directory: FsTarget, prefix: string): Promise<void> {
    const directoryBefore = await fs.stat(directory, signal)
    if (directoryBefore?.type !== 'directory') throw new Error('workspace directory unavailable during external snapshot')
    for (const entry of await fs.listDir(directory, signal)) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      // Check a directory name as a parent too, before entering it.
      if (isExcludedJournalPath(entry.type === 'directory' ? `${path}/placeholder` : path, exclusions)) continue
      // The harness's own data is not the user's work, even when it sits inside the workspace.
      if (dataHome !== undefined && relative(dataHome, join(root, ...path.split('/'))) === '') continue
      const info = await fs.lstat(join(root, ...path.split('/')), undefined, signal)
      if (info === undefined) throw new Error('workspace changed during external snapshot')
      if (info.type === 'directory') {
        await visit(entry.target, path)
      } else if (info.type === 'file') {
        if (result.size >= limits.maxFiles || info.size === undefined || info.size > limits.maxFileBytes
          || bytes + info.size > limits.maxBytes) {
          skipped.add(path)
          unread.set(path, info.version)
          continue
        }
        const prior = previous?.entries.get(path)
        const content = prior?.version === info.version ? prior.bytes : await fs.readBytes(entry.target, signal, limits.maxFileBytes)
        const after = await fs.lstat(join(root, ...path.split('/')), undefined, signal)
        if (after?.type !== 'file' || after.version !== info.version) throw new Error('workspace changed during external snapshot')
        bytes += content.byteLength
        if (bytes > limits.maxBytes) throw new Error('external snapshot byte limit exceeded')
        result.set(path, {
          bytes: content,
          hash: prior?.version === info.version ? prior.hash : createHash('sha256').update(content).digest('hex'),
          version: info.version,
        })
      } else {
        skipped.add(path)
      }
    }
    const directoryAfter = await fs.stat(directory, signal)
    if (directoryAfter?.type !== 'directory' || directoryAfter.version !== directoryBefore.version) {
      throw new Error('workspace changed during external snapshot')
    }
  }
  await visit(base, '')
  return { entries: result, skipped, unread }
}
