import { randomUUID } from 'node:crypto'
import { chmod, copyFile, lstat, mkdir, readdir, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import type { Dirent, Stats } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { BranchView, BranchViewConfig } from './types.ts'

export interface WorkspaceCopyOperations {
  lstat(path: string): Promise<Stats>
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>
  readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  readlink(path: string): Promise<string>
  symlink(target: string, path: string): Promise<void>
  copyFile(source: string, destination: string): Promise<void>
  stat(path: string): Promise<Stats>
  chmod(path: string, mode: number): Promise<void>
}

const HOST_COPY_FILES: WorkspaceCopyOperations = { lstat, mkdir, readdir, readlink, symlink, copyFile, stat, chmod }

export interface WorkspaceSymlinkAuditOperations {
  readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  readlink(path: string): Promise<string>
  realpath(path: string): Promise<string>
}

const HOST_SYMLINK_FILES: WorkspaceSymlinkAuditOperations = { readdir, readlink, realpath }

export class WorkspaceSymlinkOutsideRootError extends Error {
  constructor(readonly linkPath: string, readonly targetPath: string) {
    super(`workspace symlink escapes its root: ${linkPath} -> ${targetPath}`)
    this.name = 'WorkspaceSymlinkOutsideRootError'
  }
}

export function validateBranchId(branchId: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(branchId) || branchId === '.' || branchId === '..') {
    throw new Error(`invalid workspace branch id: ${branchId}`)
  }
}

export function validateSessionId(sessionId: string): void {
  if (sessionId.trim().length === 0 || sessionId.includes('\0')) throw new Error('workspace branch session id must be non-empty')
}

function assertSeparateRoots(logicalRoot: string, viewsRoot: string): void {
  const logical = logicalRoot
  const views = viewsRoot
  const inside = (parent: string, child: string): boolean => {
    const path = relative(parent, child)
    return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
  }
  if (inside(logical, views) || inside(views, logical)) throw new Error('workspace views and source workspace must be separate')
}

export async function canonicalPotentialBranchPath(
  path: string,
  resolveExisting: (path: string) => Promise<string> = realpath,
): Promise<string> {
  let cursor = resolve(path)
  const suffix: string[] = []
  for (;;) {
    try {
      return resolve(await resolveExisting(cursor), ...suffix)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(cursor)
      /* v8 ignore next -- a missing filesystem root is impossible on a mounted workspace and must fail closed. */
      if (parent === cursor) throw error
      suffix.unshift(relative(parent, cursor))
      cursor = parent
    }
  }
}

function isPathWithin(root: string, target: string): boolean {
  const path = relative(root, target)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

/** Reject symlinks that resolve outside a workspace without traversing them. */
export async function assertWorkspaceSymlinksContained(
  root: string,
  files: WorkspaceSymlinkAuditOperations = HOST_SYMLINK_FILES,
): Promise<void> {
  const canonicalRoot = await files.realpath(root)
  async function visit(directory: string): Promise<void> {
    for (const entry of await files.readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === '.hg' || entry.name === '.svn') continue
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) {
        const target = await files.readlink(path)
        const targetPath = await canonicalPotentialBranchPath(
          isAbsolute(target) ? target : resolve(directory, target),
          path => files.realpath(path),
        )
        if (!isPathWithin(canonicalRoot, targetPath)) throw new WorkspaceSymlinkOutsideRootError(path, targetPath)
      } else if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue
        await visit(path)
      }
    }
  }
  await visit(canonicalRoot)
}

/** Return whether a workspace contains a symlink whose target escapes its root. */
export async function hasExternalWorkspaceSymlink(
  root: string,
  files: WorkspaceSymlinkAuditOperations = HOST_SYMLINK_FILES,
): Promise<boolean> {
  try {
    await assertWorkspaceSymlinksContained(root, files)
    return false
  } catch (error) {
    if (error instanceof WorkspaceSymlinkOutsideRootError) return true
    throw error
  }
}

export async function copyWorkspaceTree(
  source: string,
  destination: string,
  files: WorkspaceCopyOperations = HOST_COPY_FILES,
  roots: { source: string; destination: string } = { source, destination },
): Promise<void> {
  const info = await files.lstat(source)
  if (info.isSymbolicLink()) throw new Error(`workspace root must not be a symlink: ${source}`)
  if (!info.isDirectory()) throw new Error(`workspace root must be a directory: ${source}`)
  await files.mkdir(destination, { recursive: true, mode: info.mode & 0o777 })
  const entries = await files.readdir(source, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '.hg' || entry.name === '.svn') continue
    if (entry.name === 'node_modules' && entry.isDirectory()) continue
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    if (entry.isDirectory()) {
      await copyWorkspaceTree(from, to, files, roots)
      continue
    }
    if (entry.isSymbolicLink()) {
      const target = await files.readlink(from)
      const copiedTarget = isAbsolute(target)
        ? join(roots.destination, relative(roots.source, resolve(target)))
        : target
      await files.symlink(copiedTarget, to)
      continue
    }
    if (entry.isFile()) {
      await files.mkdir(dirname(to), { recursive: true, mode: 0o700 })
      await files.copyFile(from, to)
      const fileInfo = await files.stat(from)
      await files.chmod(to, fileInfo.mode & 0o777)
      continue
    }
    throw new Error(`unsupported workspace entry: ${from}`)
  }
  await files.chmod(destination, info.mode & 0o777)
}

export function physicalBranchPath(viewsRoot: string, branchId: string): string {
  validateBranchId(branchId)
  return join(resolve(viewsRoot), branchId)
}

export async function materializeBranchView(
  config: BranchViewConfig,
  options: { branchId: string; sessionId: string; logicalRoot: string; manifestId?: string },
  internals: { publishWorkspace?: (source: string, destination: string) => Promise<void> } = {},
): Promise<BranchView> {
  validateBranchId(options.branchId)
  validateSessionId(options.sessionId)
  if (!isAbsolute(config.viewsRoot) || !isAbsolute(options.logicalRoot)) throw new Error('workspace branch paths must be absolute')
  const viewsRoot = resolve(config.viewsRoot)
  const canonicalViewsRoot = await canonicalPotentialBranchPath(viewsRoot)
  const logicalRoot = await realpath(options.logicalRoot)
  assertSeparateRoots(logicalRoot, canonicalViewsRoot)
  await assertWorkspaceSymlinksContained(logicalRoot)
  await mkdir(viewsRoot, { recursive: true, mode: 0o700 })
  const branchDirectory = physicalBranchPath(viewsRoot, options.branchId)
  const physicalRoot = join(branchDirectory, 'workspace')
  const stagedBranch = join(viewsRoot, `.${options.branchId}.${randomUUID()}.tmp`)
  const stagedRoot = join(stagedBranch, 'workspace')
  let branchReserved = false
  try {
    await mkdir(stagedBranch, { recursive: false, mode: 0o700 })
    if (options.manifestId === undefined) {
      await copyWorkspaceTree(logicalRoot, stagedRoot, HOST_COPY_FILES, { source: logicalRoot, destination: stagedRoot })
    } else {
      await mkdir(stagedRoot, { recursive: true, mode: 0o700 })
      const manifest = await config.store.get(options.manifestId)
      if (manifest.roots.length !== 1) throw new Error('workspace branch checkpoint must contain exactly one root')
      const manifestRoot = manifest.roots[0]?.root
      /* v8 ignore next -- JSON manifest arrays with length one always have index zero */
      if (manifestRoot === undefined) throw new Error('workspace branch checkpoint is missing its root')
      const restored = await config.store.restore(options.manifestId, { destinationRoots: { [manifestRoot]: stagedRoot } })
      if (restored.conflicts.length !== 0) throw new Error('new workspace branch destination was not empty')
    }
    await writeBranchMetadata(stagedBranch, {
      branchId: options.branchId,
      sessionId: options.sessionId,
      physicalRoot,
      logicalRoot,
      ...(options.manifestId === undefined ? {} : { baseManifestId: options.manifestId }),
    })
    await mkdir(branchDirectory, { recursive: false, mode: 0o700 })
    branchReserved = true
    await (internals.publishWorkspace ?? rename)(stagedRoot, physicalRoot)
    await rename(join(stagedBranch, 'view.json'), join(branchDirectory, 'view.json'))
    await rm(stagedBranch, { recursive: true, force: true })
  } catch (error) {
    await rm(stagedBranch, { recursive: true, force: true })
    if (branchReserved) await rm(branchDirectory, { recursive: true, force: true })
    throw error
  }
  return {
    branchId: options.branchId, sessionId: options.sessionId, physicalRoot, logicalRoot,
    ...(options.manifestId === undefined ? {} : { baseManifestId: options.manifestId }),
  }
}

async function writeBranchMetadata(directory: string, view: BranchView): Promise<void> {
  const filename = join(directory, 'view.json')
  const temporary = `${filename}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(view), { flag: 'wx', mode: 0o600 })
    await rename(temporary, filename)
  } finally {
    await rm(temporary, { force: true })
  }
}
