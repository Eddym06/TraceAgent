import { chmod, copyFile, lstat, mkdir, readdir, readlink, rm, stat, symlink, utimes } from 'node:fs/promises'
import type { Dirent, Stats } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { IoLimiter } from './types.ts'
import { isExcludedAsset, MAX_ASSET_BYTES } from './asset-policy.ts'

/** File operations a workspace copy uses. */
export interface WorkspaceCopyOperations {
  lstat(path: string): Promise<Stats>
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>
  readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  readlink(path: string): Promise<string>
  symlink(target: string, path: string): Promise<void>
  copyFile(source: string, destination: string): Promise<void>
  stat(path: string): Promise<Stats>
  chmod(path: string, mode: number): Promise<void>
  /** Sets access and modification time in seconds; used on platforms whose file copy does not keep them. */
  utimes?(path: string, atime: number, mtime: number): Promise<void>
}

/** Copy operations plus the removal an incremental sync needs. */
export interface WorkspaceSyncOperations extends WorkspaceCopyOperations {
  rm(path: string, options: { recursive: boolean; force: boolean }): Promise<void>
}

/** Workspace copy operations backed by the host file system. */
export const HOST_COPY_FILES: WorkspaceSyncOperations = { lstat, mkdir, readdir, readlink, symlink, copyFile, stat, chmod, rm, utimes }

/** One source entry as it stood when the tree was copied. */
export interface WorkspaceTreeEntry {
  /** Slash-separated path relative to the tree root. */
  path: string
  kind: 'dir' | 'file' | 'symlink'
  /** Permission bits (`mode & 0o777`) of the source entry. */
  mode: number
  /** File size in bytes; files only. */
  size?: number
  /** File modification time in milliseconds; files only. */
  mtimeMs?: number
  /** Raw `readlink` value of the source link; symlinks only. */
  target?: string
  /** Target text written to the destination link after absolute-link rebasing; symlinks only. */
  placed?: string
}

/** What a copy produced, kept so a later sync touches only what changed. */
export interface WorkspaceTreeRecord {
  /** Permission bits of the tree root. */
  rootMode: number
  entries: WorkspaceTreeEntry[]
}

/** Options for copying a workspace. */
export interface WorkspaceCopyOptions {
  /** Limiter for filesystem work; omitted runs one operation at a time. */
  limiter?: IoLimiter
  /** Abort with {@link WorkspaceTooLargeError} once more than this many file bytes were seen. */
  maxBytes?: number
  /**
   * Give each copied file its source's modification time. Later checkpoints
   * recognise unchanged files by it. Defaults to every platform whose file copy
   * does not already keep it (all but Windows).
   */
  preserveTimes?: boolean
  /**
   * Record each file's size, time, and mode. A sync needs them, so the default
   * is on; a copy nobody will sync skips the `stat` per file when nothing else
   * (a size cap, preserving times) needs it, and its record is not usable for syncing.
   */
  measureFiles?: boolean
  /**
   * Leaves entries out beside the ones a copy never includes. A directory it names is not entered.
   * @param path - slash-separated path relative to the tree root.
   * @param kind - what the entry is.
   * @returns whether the entry is left out.
   */
  exclude?: (path: string, kind: WorkspaceTreeEntry['kind']) => boolean
}

/** Thrown when a workspace is too large to copy. */
export class WorkspaceTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`workspace exceeds the ${maxBytes} byte copy limit`)
    this.name = 'WorkspaceTooLargeError'
  }
}

interface Roots { source: string; destination: string }

interface ScannedEntry {
  path: string
  kind: WorkspaceTreeEntry['kind']
  from: string
}

/** Version-control directories a copy never includes. */
export const VCS_METADATA: ReadonlySet<string> = new Set(['.git', '.hg', '.svn'])

/**
 * A limiter that runs one task at a time, in submission order.
 * @returns the serial limiter.
 */
export function createSerialLimiter(): IoLimiter {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const result = tail.then(task)
      tail = result.catch(() => {})
      return result
    },
  }
}

/**
 * Run every task through the limiter and settle them all before reporting the
 * first failure, so no task keeps writing after the caller sees the error.
 * Tasks queued behind a failure skip their work.
 */
async function runAll(limiter: IoLimiter, tasks: Array<() => Promise<void>>): Promise<void> {
  let failure: { error: unknown } | undefined
  await Promise.all(tasks.map(task => limiter.run(async () => {
    if (failure !== undefined) return
    try { await task() } catch (error) { failure ??= { error } }
  })))
  if (failure !== undefined) throw failure.error
}

function slash(parent: string, name: string): string {
  return parent === '' ? name : `${parent}/${name}`
}

/** Walk a tree with parallel `readdir`s and classify its entries without touching file contents. */
async function scanTree(
  source: string, files: WorkspaceCopyOperations, limiter: IoLimiter, exclude: NonNullable<WorkspaceCopyOptions['exclude']> = () => false,
): Promise<ScannedEntry[]> {
  const found: ScannedEntry[] = []
  async function visit(directory: string, relativeDirectory: string): Promise<void> {
    const children = await limiter.run(() => files.readdir(directory, { withFileTypes: true }))
    const nested: Array<Promise<void>> = []
    for (const child of children) {
      if (VCS_METADATA.has(child.name)) continue
      if (child.name === 'node_modules' && child.isDirectory()) continue
      if (isExcludedAsset(child.name)) continue
      const from = join(directory, child.name)
      const path = slash(relativeDirectory, child.name)
      const kind = child.isDirectory() ? 'dir' : child.isSymbolicLink() ? 'symlink' : 'file'
      if (exclude(path, kind)) continue
      if (child.isDirectory()) {
        found.push({ path, kind: 'dir', from })
        nested.push(visit(from, path))
      } else if (child.isSymbolicLink()) {
        found.push({ path, kind: 'symlink', from })
      } else if (child.isFile()) {
        if ((await limiter.run(() => files.lstat(from))).size > MAX_ASSET_BYTES) continue
        found.push({ path, kind: 'file', from })
      } else {
        throw new Error(`unsupported workspace entry: ${from}`)
      }
    }
    await Promise.all(nested)
  }
  await visit(source, '')
  return found
}

async function lstatRoot(source: string, files: WorkspaceCopyOperations): Promise<number> {
  const info = await files.lstat(source)
  if (info.isSymbolicLink()) throw new Error(`workspace root must not be a symlink: ${source}`)
  if (!info.isDirectory()) throw new Error(`workspace root must be a directory: ${source}`)
  return info.mode & 0o777
}

/** Where a copied link must point: absolute links into the source root follow the destination root. */
function placedTarget(target: string, roots: Roots): string {
  return isAbsolute(target) ? join(roots.destination, relative(roots.source, resolve(target))) : target
}

/** Read the facts about every scanned entry that a copy or a diff needs. */
async function describeEntries(
  scanned: ScannedEntry[],
  files: WorkspaceCopyOperations,
  roots: Roots,
  limiter: IoLimiter,
  maxBytes: number | undefined,
  measureFiles: boolean,
): Promise<WorkspaceTreeEntry[]> {
  const entries: WorkspaceTreeEntry[] = []
  let bytes = 0
  await runAll(limiter, scanned.map(item => async () => {
    if (item.kind === 'dir') {
      entries.push({ path: item.path, kind: 'dir', mode: (await files.lstat(item.from)).mode & 0o777 })
    } else if (item.kind === 'symlink') {
      const target = await files.readlink(item.from)
      entries.push({ path: item.path, kind: 'symlink', mode: 0, target, placed: placedTarget(target, roots) })
    } else if (!measureFiles) {
      entries.push({ path: item.path, kind: 'file', mode: 0 })
    } else {
      const info = await files.stat(item.from)
      bytes += info.size
      if (maxBytes !== undefined && bytes > maxBytes) throw new WorkspaceTooLargeError(maxBytes)
      entries.push({ path: item.path, kind: 'file', mode: info.mode & 0o777, size: info.size, mtimeMs: info.mtimeMs })
    }
  }))
  // Paths are unique, so a strict comparison is a total order.
  return entries.sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** Windows' file copy already carries the modification time across. */
function defaultPreserveTimes(): boolean {
  return process.platform !== 'win32'
}

function absolute(root: string, path: string): string {
  return join(root, ...path.split('/'))
}

async function writeFiles(
  entries: WorkspaceTreeEntry[],
  source: string,
  destination: string,
  files: WorkspaceCopyOperations,
  limiter: IoLimiter,
  preserveTimes: boolean,
  /** Clears whatever sits at a path before it is rewritten; omitted for a copy into an empty tree. */
  clear?: (path: string) => Promise<void>,
): Promise<void> {
  await runAll(limiter, entries.map(entry => async () => {
    const to = absolute(destination, entry.path)
    if (clear !== undefined) await clear(to)
    if (entry.kind === 'symlink') {
      await files.symlink(entry.placed as string, to)
      return
    }
    // The file copy carries the source's permission bits, so no chmod follows.
    await files.copyFile(absolute(source, entry.path), to)
    if (preserveTimes && files.utimes !== undefined) {
      const seconds = (entry.mtimeMs as number) / 1000
      await files.utimes(to, seconds, seconds)
    }
  }))
}

/**
 * Copy a workspace tree: directories first, then files and symlinks in
 * parallel through the limiter, then the final directory permissions. Version
 * control metadata and `node_modules` directories are skipped. The scan runs
 * to completion before any write, so an unsupported entry fails with nothing
 * copied.
 *
 * @param source - workspace root to read.
 * @param destination - directory to create and fill.
 * @param files - filesystem operations.
 * @param roots - source and final destination roots used to rebase absolute symlinks.
 * @param options - limiter and size cap.
 * @returns the record of what was copied, for later incremental syncs.
 */
export async function copyWorkspaceTree(
  source: string,
  destination: string,
  files: WorkspaceCopyOperations = HOST_COPY_FILES,
  roots: Roots = { source, destination },
  options: WorkspaceCopyOptions = {},
): Promise<WorkspaceTreeRecord> {
  const limiter = options.limiter ?? createSerialLimiter()
  const preserveTimes = options.preserveTimes ?? defaultPreserveTimes()
  const rootMode = await lstatRoot(source, files)
  const scanned = await scanTree(source, files, limiter, options.exclude)
  const entries = await describeEntries(
    scanned, files, roots, limiter, options.maxBytes,
    (options.measureFiles ?? true) || preserveTimes || options.maxBytes !== undefined,
  )
  await files.mkdir(destination, { recursive: true, mode: 0o700 })
  const directories = entries.filter(entry => entry.kind === 'dir')
  await runAll(limiter, directories.map(entry => async () => {
    await files.mkdir(absolute(destination, entry.path), { recursive: true, mode: 0o700 })
  }))
  await writeFiles(entries.filter(entry => entry.kind !== 'dir'), source, destination, files, limiter, preserveTimes)
  await runAll(limiter, [
    ...directories.map(entry => async () => { await files.chmod(absolute(destination, entry.path), entry.mode) }),
    async () => { await files.chmod(destination, rootMode) },
  ])
  return { rootMode, entries }
}

function sameFile(previous: WorkspaceTreeEntry, current: WorkspaceTreeEntry): boolean {
  return previous.size === current.size && previous.mtimeMs === current.mtimeMs && previous.mode === current.mode
}

/** Entries that are gone or changed kind, minus those already covered by a removed ancestor. */
function removedPaths(previous: WorkspaceTreeEntry[], current: Map<string, WorkspaceTreeEntry>): string[] {
  const removed: string[] = []
  for (const entry of previous) {
    if (current.get(entry.path)?.kind === entry.kind) continue
    const last = removed.at(-1)
    if (last !== undefined && entry.path.startsWith(`${last}/`)) continue
    removed.push(entry.path)
  }
  return removed
}

/** Never recursively remove a directory that contains excluded assets or dependencies. */
async function hasProtectedDescendant(path: string, files: WorkspaceSyncOperations): Promise<boolean> {
  let info: Stats
  try { info = await files.lstat(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
  if (info.isFile() && info.size > MAX_ASSET_BYTES) return true
  if (!info.isDirectory() || info.isSymbolicLink()) return false
  for (const child of await files.readdir(path, { withFileTypes: true })) {
    if (VCS_METADATA.has(child.name) || isExcludedAsset(child.name) || child.name === 'node_modules') return true
    if ((child.isDirectory() || child.isFile()) && await hasProtectedDescendant(join(path, child.name), files)) return true
  }
  return false
}

/**
 * Bring a previously copied tree up to date with its source by touching only
 * what changed since `previous` was recorded: new and changed files are
 * recopied, vanished entries removed, links re-created when their placed
 * target differs (a moved tree needs absolute links rebased).
 *
 * @param source - workspace root to read.
 * @param destination - directory holding the earlier copy.
 * @param previous - record returned by the copy or sync that produced `destination`.
 * @param files - filesystem operations.
 * @param roots - source and final destination roots used to rebase absolute symlinks.
 * @param options - limiter and size cap.
 * @returns the record describing `destination` after the sync.
 */
export async function syncWorkspaceTree(
  source: string,
  destination: string,
  previous: WorkspaceTreeRecord,
  files: WorkspaceSyncOperations = HOST_COPY_FILES,
  roots: Roots = { source, destination },
  options: WorkspaceCopyOptions = {},
): Promise<WorkspaceTreeRecord> {
  const limiter = options.limiter ?? createSerialLimiter()
  const rootMode = await lstatRoot(source, files)
  const scanned = await scanTree(source, files, limiter)
  const entries = await describeEntries(scanned, files, roots, limiter, options.maxBytes, true)
  const before = new Map(previous.entries.map(entry => [entry.path, entry]))
  const now = new Map(entries.map(entry => [entry.path, entry]))

  // A read-only directory refuses new children, so open the ones we may touch.
  await files.chmod(destination, 0o700)
  await runAll(limiter, previous.entries.filter(entry => entry.kind === 'dir' && now.get(entry.path)?.kind === 'dir').map(entry => async () => {
    await files.chmod(absolute(destination, entry.path), 0o700)
  }))
  // Older spare records can contain assets now excluded from new scans. Do not
  // treat them, or their ancestors, as disposable merely because they are absent.
  const removals = removedPaths(previous.entries.filter(entry => !entry.path.split('/').some(isExcludedAsset)), now)
  await runAll(limiter, removals.map(path => async () => {
    const target = absolute(destination, path)
    if (await hasProtectedDescendant(target, files)) {
      throw new Error(`cannot sync workspace view without removing protected assets: ${path}`)
    }
    await files.rm(target, { recursive: true, force: true })
  }))
  const createdDirectories = entries.filter(entry => entry.kind === 'dir' && before.get(entry.path)?.kind !== 'dir')
  await runAll(limiter, createdDirectories.map(entry => async () => {
    await files.mkdir(absolute(destination, entry.path), { recursive: true, mode: 0o700 })
  }))
  const stale = entries.filter((entry) => {
    const old = before.get(entry.path)
    if (entry.kind === 'dir') return false
    if (old?.kind !== entry.kind) return true
    return entry.kind === 'file' ? !sameFile(old, entry) : old.placed !== entry.placed
  })
  const preserveTimes = options.preserveTimes ?? defaultPreserveTimes()
  await writeFiles(stale, source, destination, files, limiter, preserveTimes, path => files.rm(path, { recursive: false, force: true }))
  await runAll(limiter, [
    ...entries.filter(entry => entry.kind === 'dir').map(entry => async () => { await files.chmod(absolute(destination, entry.path), entry.mode) }),
    async () => { await files.chmod(destination, rootMode) },
  ])
  return { rootMode, entries }
}
