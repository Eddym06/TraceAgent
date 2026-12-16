import { createHash } from 'node:crypto'
import { lstat, readlink, readdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { CheckpointInstabilityError, type CheckpointManifest, type IoLimiter, type ManifestEntry, type RootManifest } from './types.ts'
import { isExcludedAsset, isOversizedAsset } from './asset-policy.ts'
import type { AssetPolicy } from './asset-policy.ts'

/** One workspace root as captured in a checkpoint. */
export interface CapturedRoot {
  manifest: RootManifest
  blobs: Map<string, Buffer>
  /** Paths whose bytes this scan read; every other file reused a known hash. Absent from scans that do not report it. */
  readPaths?: ReadonlySet<string>
  /**
   * Modification time of every directory the scan listed, keyed by path relative to the root (`''` is the root).
   * Lets verification notice added or removed entries without listing again.
   */
  dirStamps?: ReadonlyMap<string, number>
  /** Wall-clock time in milliseconds when the scan began. */
  startedAt?: number
}

/** Hash hints for files whose bytes the store already holds, so unchanged files are not read again. */
export interface HashIndex {
  /**
   * The hash recorded for a file identity, once its blob is confirmed present.
   * @param path - slash-separated path relative to the capture root.
   * @param size - current file size in bytes.
   * @param mtimeMs - current modification time in milliseconds.
   * @returns the content hash, or `undefined` when the identity is unknown or its blob is gone.
   */
  lookup(path: string, size: number, mtimeMs: number): Promise<string | undefined>
}

/** Optional behaviour of one capture; the defaults bound concurrency and read every changed file. */
export interface CaptureTuning {
  limiter?: IoLimiter
  hashIndex?: HashIndex
  assetPolicy?: AssetPolicy
  /** Receives the bytes of each file that had to be read, instead of the scan retaining them. */
  sink?: (hash: string, bytes: Buffer) => Promise<void>
}

/** File operations a capture uses. */
export interface CaptureFileSystem {
  readdir(path: string, options: { withFileTypes: true }): Promise<Array<{ name: string }>>
  lstat(path: string): Promise<{
    mode: number
    size: number
    mtimeMs: number
    isSymbolicLink(): boolean
    isDirectory(): boolean
    isFile(): boolean
  }>
  readFile(path: string): Promise<Buffer>
  readlink(path: string): Promise<string>
}

const HOST_FILE_SYSTEM: CaptureFileSystem = { readdir, lstat, readFile, readlink }

/** Width of the limiter used when the caller supplies none; keeps open descriptors well below host limits. */
const DEFAULT_IO_WIDTH = 32

/**
 * A limiter that runs at most `width` tasks at once, oldest waiter first. A
 * finishing task hands its slot straight to the next waiter so the width is
 * never exceeded between release and wake-up.
 *
 * A scan queues one task per directory entry at once, so the line of waiters can
 * hold tens of thousands of tasks. It is a linked list: taking the next waiter
 * from an array with `shift()` copies the rest of the array each time, which
 * made a scan quadratic in the number of files.
 *
 * @param width - most tasks running at once.
 * @returns the limiter.
 */
export function createBoundedLimiter(width: number = DEFAULT_IO_WIDTH): IoLimiter {
  interface Waiter { readonly wake: () => void; next: Waiter | undefined }
  let running = 0
  let first: Waiter | undefined
  let last: Waiter | undefined
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (running >= width) {
        await new Promise<void>((wake) => {
          const waiter: Waiter = { wake, next: undefined }
          if (last === undefined) first = waiter
          else last.next = waiter
          last = waiter
        })
      } else {
        running += 1
      }
      try {
        return await task()
      } finally {
        const next = first
        if (next === undefined) {
          running -= 1
        } else {
          first = next.next
          if (first === undefined) last = undefined
          next.wake()
        }
      }
    },
  }
}

function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function modeBits(mode: number): Pick<ManifestEntry, 'executable' | 'readonly'> {
  return { executable: (mode & 0o111) !== 0, readonly: (mode & 0o222) === 0 }
}

async function walk(
  root: string,
  captureNodeModules: boolean,
  keepBlobs: boolean,
  fs: CaptureFileSystem,
  reuseFrom?: RootManifest,
  forceReadPaths: ReadonlySet<string> = new Set(),
  tuning: CaptureTuning = {},
): Promise<CapturedRoot> {
  const limiter = tuning.limiter ?? createBoundedLimiter()
  const entries: ManifestEntry[] = []
  const blobs = new Map<string, Buffer>()
  const readPaths = new Set<string>()
  const oldEntries = new Map((reuseFrom?.entries ?? []).map(entry => [entry.path, entry]))
  const dirStamps = new Map<string, number>()
  const startedAt = Date.now()
  async function visit(directory: string, directoryPath: string, stampedMtime: number): Promise<void> {
    dirStamps.set(directoryPath, stampedMtime)
    const children = await limiter.run(() => fs.readdir(directory, { withFileTypes: true }))
    children.sort((a, b) => a.name.localeCompare(b.name, 'en'))
    await Promise.all(children.map(async (child) => {
      if (child.name === '.git' || child.name === '.hg' || child.name === '.svn') return
      if (tuning.assetPolicy !== undefined && isExcludedAsset(child.name, tuning.assetPolicy)) return
      const fullPath = resolve(directory, child.name)
      const stat = await limiter.run(() => fs.lstat(fullPath))
      if (child.name === 'node_modules' && !captureNodeModules && stat.isDirectory() && !stat.isSymbolicLink()) return
      const path = relative(root, fullPath).split(sep).join('/')
      const attrs = modeBits(stat.mode)
      if (stat.isSymbolicLink()) {
        entries.push({ path, kind: 'symlink', target: await limiter.run(() => fs.readlink(fullPath)), ...attrs })
      } else if (stat.isDirectory()) {
        entries.push({ path, kind: 'dir', ...attrs })
        await visit(fullPath, path, stat.mtimeMs)
      } else if (stat.isFile()) {
        if (isOversizedAsset(stat.size, tuning.assetPolicy)) return
        const previous = oldEntries.get(path)
        const reusable = previous?.kind === 'file'
          && previous.hash !== undefined
          && previous.size === stat.size
          && previous.mtimeMs === stat.mtimeMs
          && !forceReadPaths.has(path)
        const indexed = reusable || forceReadPaths.has(path) || tuning.hashIndex === undefined
          ? undefined
          : await limiter.run(() => (tuning.hashIndex as HashIndex).lookup(path, stat.size, stat.mtimeMs))
        if (reusable) {
          entries.push({ path, kind: 'file', hash: previous.hash as string, size: stat.size, mtimeMs: stat.mtimeMs, ...attrs })
        } else if (indexed !== undefined) {
          entries.push({ path, kind: 'file', hash: indexed, size: stat.size, mtimeMs: stat.mtimeMs, ...attrs })
        } else {
          const bytes = await limiter.run(() => fs.readFile(fullPath))
          const hash = sha256(bytes)
          if (tuning.sink !== undefined) await tuning.sink(hash, bytes)
          else if (keepBlobs) blobs.set(hash, bytes)
          readPaths.add(path)
          entries.push({ path, kind: 'file', hash, size: bytes.byteLength, mtimeMs: stat.mtimeMs, ...attrs })
        }
      } else {
        throw new Error(`unsupported workspace entry: ${fullPath}`)
      }
    }))
  }
  const rootStat = await limiter.run(() => fs.lstat(root))
  await visit(root, '', rootStat.mtimeMs)
  entries.sort((a, b) => a.path.localeCompare(b.path, 'en'))
  return { manifest: { root, entries, generation: sha256(JSON.stringify(entries)) }, blobs, readPaths, dirStamps, startedAt }
}

/** Resolves false when the examined path disappeared or changed type, which is the change verification looks for. */
async function unlessVanished(check: Promise<boolean>): Promise<boolean> {
  try {
    return await check
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (['ENOENT', 'ESTALE', 'ENOTDIR'].includes(code)) return false
    throw error
  }
}

/**
 * A directory whose modification time is this close to the scan start may have changed within the
 * clock's resolution, so its listing is compared by name instead of trusting the time.
 */
const RACY_WINDOW_MS = 2000

/**
 * Check that nothing a scan recorded changed while it ran, without listing the
 * whole tree again: each recorded entry is re-examined by path (no directory
 * listing), a directory's recorded modification time stands for its list of
 * names, and a directory modified within the racy window is listed and
 * compared by name. Files the scan read are read again and must hash the same.
 *
 * @param scanned - the scan to verify; it must carry `dirStamps`.
 * @param captureNodeModules - whether the scan descended into `node_modules`.
 * @returns whether the recorded tree still matches the disk.
 * @param fs - filesystem service used for reads and writes.
 * @param limiter - the limiter.
 * @param assetPolicy - the asset policy.
 */
export async function verifyScan(
  scanned: CapturedRoot,
  captureNodeModules: boolean,
  fs: CaptureFileSystem = HOST_FILE_SYSTEM,
  limiter: IoLimiter = createBoundedLimiter(),
  assetPolicy?: AssetPolicy,
): Promise<boolean> {
  const { root, entries } = scanned.manifest
  const stamps = scanned.dirStamps as ReadonlyMap<string, number>
  const startedAt = scanned.startedAt as number
  const readPaths = scanned.readPaths ?? new Set<string>()
  const names = new Map<string, Set<string>>()
  for (const entry of entries) {
    const cut = entry.path.lastIndexOf('/')
    const parent = cut === -1 ? '' : entry.path.slice(0, cut)
    const siblings = names.get(parent) ?? new Set<string>()
    siblings.add(entry.path.slice(cut + 1))
    names.set(parent, siblings)
  }
  const ignored = (name: string): boolean => name === '.git' || name === '.hg' || name === '.svn'
    || (name === 'node_modules' && !captureNodeModules)
    || (assetPolicy !== undefined && isExcludedAsset(name, assetPolicy))
  async function sameDirectory(path: string, mtimeMs: number): Promise<boolean> {
    const full = path === '' ? root : resolve(root, path)
    const stat = await limiter.run(() => fs.lstat(full))
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mtimeMs !== mtimeMs) return false
    if (mtimeMs < startedAt - RACY_WINDOW_MS) return true
    const candidates = (await limiter.run(() => fs.readdir(full, { withFileTypes: true }))).filter(child => !ignored(child.name))
    const listed = (await Promise.all(candidates.map(async (child) => {
      if (assetPolicy !== 'standard-v3') return child
      const info = await limiter.run(() => fs.lstat(resolve(full, child.name)))
      return info.isFile() && isOversizedAsset(info.size, assetPolicy) ? undefined : child
    }))).filter(child => child !== undefined)
    const recorded = names.get(path) ?? new Set<string>()
    return listed.length === recorded.size && listed.every(child => recorded.has(child.name))
  }
  async function sameEntry(entry: ManifestEntry): Promise<boolean> {
    const full = resolve(root, entry.path)
    const stat = await limiter.run(() => fs.lstat(full))
    const attrs = modeBits(stat.mode)
    if (attrs.executable !== entry.executable || attrs.readonly !== entry.readonly) return false
    if (entry.kind === 'symlink') return stat.isSymbolicLink() && await limiter.run(() => fs.readlink(full)) === entry.target
    if (entry.kind === 'dir') return !stat.isSymbolicLink() && stat.isDirectory()
    if (!stat.isFile() || stat.size !== entry.size || stat.mtimeMs !== entry.mtimeMs) return false
    if (!readPaths.has(entry.path)) return true
    return sha256(await limiter.run(() => fs.readFile(full))) === entry.hash
  }
  const results = await Promise.all([
    ...[...stamps].map(([path, mtimeMs]) => unlessVanished(sameDirectory(path, mtimeMs))),
    ...entries.map(item => unlessVanished(sameEntry(item))),
  ])
  return results.every(Boolean)
}

/**
 * Canonicalize a capture root and reject a checkpoint store nested inside it.
 * @param root - workspace root directory.
 * @param storePath - directory that holds the checkpoint store.
 * @param captureNodeModules - whether node_modules is captured too.
 * @param platform - platform whose conventions apply.
 * @returns resolves with the canonical absolute root.
 */
export async function canonicalRoot(
  root: string, storePath: string, captureNodeModules = false, platform = process.platform,
): Promise<string> {
  if (!isAbsolute(root)) throw new Error(`capture root must be absolute: ${root}`)
  const canonical = await realpath(root)
  const parts = canonical.split(sep).filter(Boolean).map(part => platform === 'win32' ? part.toLowerCase() : part)
  if (parts.some(part => part === '.git' || part === '.hg' || part === '.svn')) throw new Error(`VCS metadata cannot be a checkpoint root: ${canonical}`)
  if (!captureNodeModules && parts.includes('node_modules')) throw new Error(`node_modules roots require explicit capture opt-in: ${canonical}`)
  const storeResolved = resolve(storePath)
  if (isInside(canonical, storeResolved) || isInside(storeResolved, canonical)) {
    throw new Error(`checkpoint store and workspace root must be separate: ${canonical}`)
  }
  return canonical
}

/**
 * Walk and hash a root; callers run this twice and compare generations.
 * @param root - workspace root directory.
 * @param captureNodeModules - whether node_modules is captured too.
 * @param fs - filesystem service used for reads and writes.
 * @param previousManifest - manifest of the previous checkpoint, if any.
 * @param forceReadPaths - paths captured even when ignored.
 * @param tuning - performance limits for this call.
 * @returns resolves with the captured root.
 */
export async function captureRoot(
  root: string,
  captureNodeModules = false,
  fs = HOST_FILE_SYSTEM,
  previousManifest?: CheckpointManifest,
  forceReadPaths: ReadonlySet<string> = new Set(),
  tuning?: CaptureTuning,
): Promise<CapturedRoot> {
  const previousRoot = previousManifest?.roots.find(candidate => candidate.root === root)
  return await walk(root, captureNodeModules, true, fs, previousRoot, forceReadPaths, tuning)
}

/**
 * Hash a root without retaining bytes, for generation verification.
 * @param root - workspace root directory.
 * @param captureNodeModules - whether node_modules is captured too.
 * @param fs - filesystem service used for reads and writes.
 * @param previousManifest - manifest of the previous checkpoint, if any.
 * @param forceReadPaths - paths captured even when ignored.
 * @param tuning - performance limits for this call.
 * @returns resolves with the root's manifest.
 */
export async function inspectRoot(
  root: string,
  captureNodeModules = false,
  fs = HOST_FILE_SYSTEM,
  previousManifest?: CheckpointManifest,
  forceReadPaths: ReadonlySet<string> = new Set(),
  tuning?: CaptureTuning,
): Promise<RootManifest> {
  const previousRoot = previousManifest?.roots.find(candidate => candidate.root === root)
  return (await walk(root, captureNodeModules, false, fs, previousRoot, forceReadPaths, tuning)).manifest
}

/**
 * Capture a root and check that it did not change during the capture.
 * @param root - workspace root to capture.
 * @param captureNodeModules - whether node_modules is captured too.
 * @param scan - captures the root.
 * @param inspect - re-reads the root to check for changes.
 * @param previousManifest - manifest of the previous checkpoint, if any.
 * @param fs - file operations to use.
 * @param tuning - performance limits.
 * @returns resolves with the captured root.
 */
export async function captureVerifiedRoot(
  root: string,
  captureNodeModules = false,
  scan: typeof captureRoot = captureRoot,
  inspect: typeof inspectRoot = inspectRoot,
  previousManifest?: CheckpointManifest,
  fs: CaptureFileSystem = HOST_FILE_SYSTEM,
  tuning?: CaptureTuning,
): Promise<CapturedRoot> {
  for (let attempt = 0; attempt <= 2; attempt += 1) {
    try {
      const previousRoot = previousManifest?.roots.find(candidate => candidate.root === root)
      const first = await scan(root, captureNodeModules, fs, previousManifest, undefined, tuning)
      if (inspect === inspectRoot && first.dirStamps !== undefined && first.startedAt !== undefined) {
        if (await verifyScan(first, captureNodeModules, fs, tuning?.limiter, tuning?.assetPolicy)) return first
        continue
      }
      const previousEntries = new Map((previousRoot?.entries ?? []).map(entry => [entry.path, entry]))
      // Verify by reading again exactly what the scan read; files that reused a known hash are re-checked by identity.
      const readPaths = first.readPaths ?? new Set(first.manifest.entries.filter((entry) => {
        if (entry.kind !== 'file') return false
        const previous = previousEntries.get(entry.path)
        return previous?.kind !== 'file' || previous.hash !== entry.hash || previous.mtimeMs !== entry.mtimeMs || previous.size !== entry.size
      }).map(entry => entry.path))
      const second = await inspect(root, captureNodeModules, fs, previousManifest, readPaths, tuning)
      if (first.manifest.generation === second.generation) return first
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (!['ENOENT', 'ESTALE', 'ENOTDIR'].includes(code ?? '')) throw error
    }
  }
  throw new CheckpointInstabilityError(root)
}

/**
 * Build a path-to-entry map while rejecting duplicate manifest paths.
 * @param entries - entries to process.
 * @returns the manifest entries keyed by path.
 */
export function entriesByPath(entries: ManifestEntry[]): Map<string, ManifestEntry> {
  const map = new Map<string, ManifestEntry>()
  for (const entry of entries) {
    if (entry.path === '' || entry.path.startsWith('/') || entry.path.split('/').some(part => part === '..' || part === '.' || part === '')) {
      throw new Error(`invalid manifest path: ${entry.path}`)
    }
    if (map.has(entry.path)) throw new Error(`duplicate manifest path: ${entry.path}`)
    map.set(entry.path, entry)
  }
  return map
}

/**
 * Whether one path is inside another.
 * @param parent - directory that may contain the other path.
 * @param child - path to check.
 * @returns whether `child` is `parent` or inside it.
 */
export function isPathInside(parent: string, child: string): boolean {
  return isInside(parent, child)
}
