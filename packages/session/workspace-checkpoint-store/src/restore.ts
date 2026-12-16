import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, rename, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { entriesByPath, isPathInside, type CapturedRoot } from './capture.ts'
import type { CheckpointManifest, ConflictEntry, ManifestEntry } from './types.ts'
import { isExcludedAsset, isOversizedAsset } from './asset-policy.ts'
import type { AssetPolicy } from './asset-policy.ts'

/** Record of a restore in progress, for rolling it back. */
export interface RestoreJournal {
  version: 1
  targetManifestId: string
  rollbackManifestId: string
  destinationRoots: Record<string, string>
}

/** File operations a restore uses. */
export interface RestoreFileOperations {
  chmod(path: string, mode: number): Promise<void>
  lstat(path: string): Promise<Awaited<ReturnType<typeof lstat>>>
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>
  readdir(path: string): Promise<string[]>
  rename(source: string, destination: string): Promise<void>
  rm(path: string, options?: { force?: boolean; recursive?: boolean }): Promise<void>
  rmdir(path: string): Promise<void>
  symlink(target: string, path: string): Promise<void>
  writeFile(path: string, data: Buffer, options: { mode: number; flag: string }): Promise<void>
}

const HOST_RESTORE_FILES: RestoreFileOperations = { chmod, lstat, mkdir, readdir, rename, rm, rmdir, symlink, writeFile }

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function entryIdentity(entry: ManifestEntry | undefined): string {
  if (entry === undefined) return '<missing>'
  const identity = { ...entry }
  delete identity.mtimeMs
  return JSON.stringify(identity)
}

function differences(expected: ManifestEntry[], found: ManifestEntry[], rootLabel: string): ConflictEntry[] {
  const a = entriesByPath(expected)
  const b = entriesByPath(found)
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort()
  return paths.flatMap(path => entryIdentity(a.get(path)) === entryIdentity(b.get(path)) ? [] : [{
    path: `${rootLabel}/${path}`,
    expected: digest(entryIdentity(a.get(path))),
    found: digest(entryIdentity(b.get(path))),
  }])
}

function safePath(root: string, path: string): string {
  if (!path || path.startsWith('/') || path.split('/').some(part => part === '..' || part === '.' || part === '')) throw new Error(`invalid restore path: ${path}`)
  const target = resolve(root, ...path.split('/'))
  if (!isPathInside(root, target) || target === root) throw new Error(`restore path escapes root: ${path}`)
  return target
}

function isExcludedEntry(entry: ManifestEntry, captureNodeModules: boolean, assetPolicy: AssetPolicy | undefined): boolean {
  const parts = entry.path.split('/')
  if (assetPolicy !== undefined && parts.some(part => isExcludedAsset(part, assetPolicy))) return true
  if (parts.some(part => part === '.git' || part === '.hg' || part === '.svn')) return true
  const nodeModulesIndex = parts.indexOf('node_modules')
  return !captureNodeModules && nodeModulesIndex !== -1
    && (nodeModulesIndex < parts.length - 1 || entry.kind === 'dir')
}

async function assertParentsAreDirectories(root: string, target: string, files: RestoreFileOperations): Promise<void> {
  const relativePath = relative(root, dirname(target))
  let cursor = root
  for (const part of relativePath.split(sep).filter(Boolean)) {
    cursor = resolve(cursor, part)
    try {
      const stat = await files.lstat(cursor)
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`unsafe restore parent: ${cursor}`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
}

async function removeManagedPath(
  root: string, path: string, captureNodeModules: boolean, files: RestoreFileOperations, assetPolicy: AssetPolicy | undefined,
): Promise<boolean> {
  const parts = path.split('/')
  if (assetPolicy !== undefined && parts.some(part => isExcludedAsset(part, assetPolicy))) return false
  if (parts.some(part => part === '.git' || part === '.hg' || part === '.svn')) return false
  const nodeModulesIndex = parts.indexOf('node_modules')
  if (!captureNodeModules && nodeModulesIndex !== -1 && nodeModulesIndex < parts.length - 1) return false
  const filename = safePath(root, path)
  try {
    const stat = await files.lstat(filename)
    if (stat.isFile() && isOversizedAsset(Number(stat.size), assetPolicy)) return false
    if (!captureNodeModules && parts.at(-1) === 'node_modules' && stat.isDirectory() && !stat.isSymbolicLink()) return false
    if (stat.isSymbolicLink()) {
      await files.rm(filename, { force: true })
      return true
    }
    if (!stat.isDirectory()) {
      /* v8 ignore next -- chmod is best effort because deletion must tolerate read-only workspace files. */
      await files.chmod(filename, 0o600).catch(() => {})
      await files.rm(filename, { force: true })
      return true
    }
    await files.chmod(filename, 0o700)
    let removed = false
    for (const child of await files.readdir(filename)) removed = await removeManagedPath(root, `${path}/${child}`, captureNodeModules, files, assetPolicy) || removed
    try { await files.rmdir(filename); removed = true } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
    }
    return removed
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return false
  }
}

async function restoreRoot(rootManifest: CheckpointManifest['roots'][number], destination: string, captureNodeModules: boolean, readBlob: (hash: string) => Promise<Buffer>, createSymlink: (target: string, path: string) => Promise<void>, files: RestoreFileOperations, assetPolicy: AssetPolicy | undefined): Promise<string[]> {
  await files.mkdir(destination, { recursive: true, mode: 0o700 })
  const canonicalDestination = resolve(destination)
  const records = rootManifest.entries.filter(entry => !isExcludedEntry(entry, captureNodeModules, assetPolicy)).slice().sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))
  for (const entry of records) await assertParentsAreDirectories(canonicalDestination, safePath(canonicalDestination, entry.path), files)
  const applied: string[] = []
  for (const entry of records.filter(item => item.kind === 'dir')) {
    const filename = safePath(canonicalDestination, entry.path)
    await files.mkdir(filename, { recursive: true, mode: entry.readonly ? 0o555 : 0o755 })
    applied.push(filename)
  }
  for (const entry of records.filter(item => item.kind === 'file')) {
    const filename = safePath(canonicalDestination, entry.path)
    await files.mkdir(dirname(filename), { recursive: true, mode: 0o755 })
    const temporary = `${filename}.${randomUUID()}.ta-restore-tmp`
    const bytes = await readBlob(entry.hash as string)
    if (createHash('sha256').update(bytes).digest('hex') !== entry.hash) throw new Error(`checkpoint blob failed hash validation: ${entry.hash}`)
    try {
      await files.writeFile(temporary, bytes, { mode: entry.readonly ? entry.executable ? 0o555 : 0o444 : entry.executable ? 0o755 : 0o644, flag: 'wx' })
      await files.rename(temporary, filename)
    } finally {
      await files.rm(temporary, { force: true })
    }
    await files.chmod(filename, entry.readonly ? entry.executable ? 0o555 : 0o444 : entry.executable ? 0o755 : 0o644)
    applied.push(filename)
  }
  for (const entry of records.filter(item => item.kind === 'symlink')) {
    const filename = safePath(canonicalDestination, entry.path)
    await files.mkdir(dirname(filename), { recursive: true, mode: 0o755 })
    if (await removeManagedPath(canonicalDestination, entry.path, captureNodeModules, files, assetPolicy)) {
      applied.push(filename)
    }
    try {
      await files.lstat(filename)
      throw new Error(`cannot replace unmanaged content with a symlink: ${filename}`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const temporary = `${filename}.${randomUUID()}.ta-restore-tmp`
    try {
      await createSymlink(entry.target as string, temporary)
      await files.rename(temporary, filename)
    } finally {
      await files.rm(temporary, { force: true })
    }
    applied.push(filename)
  }
  for (const entry of records.filter(item => item.kind === 'dir').reverse()) {
    const filename = safePath(canonicalDestination, entry.path)
    await files.chmod(filename, entry.readonly ? entry.executable ? 0o555 : 0o444 : entry.executable ? 0o755 : 0o644)
  }
  return applied
}

/**
 * Compare a root on disk with its manifest.
 * Async to keep the contract restore callers and direct consumers use.
 * @param expected - manifest the roots should match.
 * @param actualByRoot - captured roots keyed by root path.
 * @param destinations - directory each root restores into.
 * @returns resolves with the files that differ.
 */
// oxlint-disable-next-line typescript/require-await
export async function compareRoots(
  expected: CheckpointManifest,
  actualByRoot: Map<string, CapturedRoot>,
  destinations: Record<string, string>,
): Promise<ConflictEntry[]> {
  const conflicts: ConflictEntry[] = []
  for (const root of expected.roots) {
    const destination = resolve(destinations[root.root] ?? root.root)
    const actual = actualByRoot.get(destination)
    if (actual === undefined) throw new Error(`missing current workspace root: ${destination}`)
    conflicts.push(...differences(root.entries, actual.manifest.entries, root.root))
  }
  return conflicts
}

/**
 * Write a manifest's files into a root.
 * @param manifest - manifest to write.
 * @param destinations - directory each root restores into.
 * @param readBlob - reads a blob by hash.
 * @param previousManifest - manifest the roots now match, if known.
 * @param createSymlink - creates a symlink.
 * @param files - file operations to use.
 * @returns resolves with the paths that were written.
 */
export async function applyManifest(
  manifest: CheckpointManifest,
  destinations: Record<string, string>,
  readBlob: (hash: string) => Promise<Buffer>,
  previousManifest?: CheckpointManifest,
  createSymlink: (target: string, path: string) => Promise<void> = async (target, path) => { await symlink(target, path) },
  files: RestoreFileOperations = HOST_RESTORE_FILES,
): Promise<string[]> {
  const results: string[] = []
  for (const root of manifest.roots) {
    const destination = resolve(destinations[root.root] ?? root.root)
    const priorRoot = previousManifest?.roots.find(candidate => candidate.root === root.root)
    if (priorRoot !== undefined) {
      const next = entriesByPath(root.entries)
      const removals = priorRoot.entries.filter((entry) => {
        const replacement = next.get(entry.path)
        return replacement === undefined || replacement.kind !== entry.kind
      }).sort((a, b) => b.path.split('/').length - a.path.split('/').length)
      for (const entry of removals) {
        if (await removeManagedPath(destination, entry.path, manifest.captureNodeModules, files, manifest.assetPolicy)) {
          results.push(resolve(destination, ...entry.path.split('/')))
        }
      }
    }
    results.push(...await restoreRoot(
      root, destination, manifest.captureNodeModules, readBlob, createSymlink, files, manifest.assetPolicy,
    ))
  }
  return results
}

/**
 * Remove temporary files left by a restore.
 * @param manifest - manifest that was restored.
 * @param destinations - directory each root restored into.
 * @param files - file operations to use.
 */
export async function cleanupRestoreTemps(
  manifest: CheckpointManifest, destinations: Record<string, string>, files: RestoreFileOperations = HOST_RESTORE_FILES,
): Promise<void> {
  for (const root of manifest.roots) {
    const destination = resolve(destinations[root.root] ?? root.root)
    for (const entry of root.entries) {
      if (entry.kind === 'dir') continue
      const filename = safePath(destination, entry.path)
      let siblings: string[]
      try { siblings = await files.readdir(dirname(filename)) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      const prefix = `${filename.split(sep).at(-1)}.`
      for (const sibling of siblings) {
        if (sibling.startsWith(prefix) && sibling.endsWith('.ta-restore-tmp')) await files.rm(resolve(dirname(filename), sibling), { recursive: true, force: true })
      }
    }
  }
}

/**
 * Map each root to the directory it restores into.
 * @param roots - roots in the checkpoint.
 * @param destinations - directories the caller chose, keyed by root.
 * @returns the restore directory for every root.
 */
export function mapDestinations(roots: string[], destinations?: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const root of roots) {
    const destination = destinations?.[root]
    result[root] = destination === undefined ? root : resolve(destination)
  }
  return result
}
