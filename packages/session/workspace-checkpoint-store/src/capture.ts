import { createHash } from 'node:crypto'
import { lstat, readlink, readdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { CheckpointInstabilityError, type CheckpointManifest, type IoLimiter, type ManifestEntry, type RootManifest } from './types.ts'

export interface CapturedRoot {
  manifest: RootManifest
  blobs: Map<string, Buffer>
  /** Paths whose bytes this scan read; every other file reused a known hash. Absent from scans that do not report it. */
  readPaths?: ReadonlySet<string>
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
  /** Receives the bytes of each file that had to be read, instead of the scan retaining them. */
  sink?: (hash: string, bytes: Buffer) => Promise<void>
}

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
  async function visit(directory: string): Promise<void> {
    const children = await limiter.run(() => fs.readdir(directory, { withFileTypes: true }))
    children.sort((a, b) => a.name.localeCompare(b.name, 'en'))
    await Promise.all(children.map(async (child) => {
      if (child.name === '.git' || child.name === '.hg' || child.name === '.svn') return
      const fullPath = resolve(directory, child.name)
      const stat = await limiter.run(() => fs.lstat(fullPath))
      if (child.name === 'node_modules' && !captureNodeModules && stat.isDirectory() && !stat.isSymbolicLink()) return
      const path = relative(root, fullPath).split(sep).join('/')
      const attrs = modeBits(stat.mode)
      if (stat.isSymbolicLink()) {
        entries.push({ path, kind: 'symlink', target: await limiter.run(() => fs.readlink(fullPath)), ...attrs })
      } else if (stat.isDirectory()) {
        entries.push({ path, kind: 'dir', ...attrs })
        await visit(fullPath)
      } else if (stat.isFile()) {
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
  await visit(root)
  entries.sort((a, b) => a.path.localeCompare(b.path, 'en'))
  return { manifest: { root, entries, generation: sha256(JSON.stringify(entries)) }, blobs, readPaths }
}

/** Canonicalize a capture root and reject a checkpoint store nested inside it. */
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

/** Walk and hash a root; callers run this twice and compare generations. */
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

/** Hash a root without retaining bytes, for generation verification. */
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

/** Build a path-to-entry map while rejecting duplicate manifest paths. */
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

export function isPathInside(parent: string, child: string): boolean {
  return isInside(parent, child)
}
