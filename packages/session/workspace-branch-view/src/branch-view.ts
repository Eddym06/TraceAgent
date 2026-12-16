import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { claimSpare, noteWorkspaceUsed, prepareSpare, recentWorkspaces } from './spare-pool.ts'
import { copyWorkspaceTree, HOST_COPY_FILES } from './tree-copy.ts'
import type { SparePoolContext } from './spare-pool.ts'
import type { BranchView, BranchViewConfig } from './types.ts'
import { isExcludedAsset } from './asset-policy.ts'

/** File operations the workspace symlink audit uses. */
export interface WorkspaceSymlinkAuditOperations {
  readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  readlink(path: string): Promise<string>
  realpath(path: string): Promise<string>
}

const HOST_SYMLINK_FILES: WorkspaceSymlinkAuditOperations = { readdir, readlink, realpath }

/** Thrown when a symlink in the workspace points outside it. */
export class WorkspaceSymlinkOutsideRootError extends Error {
  constructor(readonly linkPath: string, readonly targetPath: string) {
    super(`workspace symlink escapes its root: ${linkPath} -> ${targetPath}`)
    this.name = 'WorkspaceSymlinkOutsideRootError'
  }
}

/**
 * Throw unless the branch id is safe to use in a path.
 * @param branchId - branch id to check.
 */
export function validateBranchId(branchId: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(branchId) || branchId === '.' || branchId === '..') {
    throw new Error(`invalid workspace branch id: ${branchId}`)
  }
}

/**
 * Throw unless the session id is safe to use in a path.
 * @param sessionId - session id to check.
 */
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

/**
 * Resolve where a branch directory is or would be, following symlinks.
 * @param path - branch directory path.
 * @param resolveExisting - resolves an existing path to its real path.
 * @returns resolves with the canonical path.
 */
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

/**
 * Reject symlinks that resolve outside a workspace without traversing them.
 * @param root - workspace root directory.
 * @param files - files involved.
 */
export async function assertWorkspaceSymlinksContained(
  root: string,
  files: WorkspaceSymlinkAuditOperations = HOST_SYMLINK_FILES,
): Promise<void> {
  const canonicalRoot = await files.realpath(root)
  async function visit(directory: string): Promise<void> {
    for (const entry of await files.readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === '.hg' || entry.name === '.svn') continue
      if (isExcludedAsset(entry.name)) continue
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

/**
 * Return whether a workspace contains a symlink whose target escapes its root.
 * @param root - workspace root directory.
 * @param files - files involved.
 * @returns resolves `true` when a symlink in the workspace points outside it.
 */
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

/**
 * The directory that holds a branch's files.
 * @param viewsRoot - directory that holds every branch view.
 * @param branchId - branch to locate.
 * @returns the branch's directory.
 */
export function physicalBranchPath(viewsRoot: string, branchId: string): string {
  validateBranchId(branchId)
  return join(resolve(viewsRoot), branchId)
}

/** Spare pool settings for a registry config, or `undefined` when standby copies are off. */
function spareContext(config: BranchViewConfig, limiter: BranchViewConfig['io']): SparePoolContext | undefined {
  if (config.spares === undefined || config.spares.max < 1) return undefined
  return {
    config: config.spares,
    sparesRoot: resolve(config.spares.root ?? join(config.viewsRoot, '.spares')),
    ...limiter === undefined ? {} : { limiter },
  }
}

/**
 * Prepare or refresh standby copies of workspaces so later views claim them.
 * One unreadable or oversized workspace never blocks the others.
 *
 * @param config - registry settings, including the standby copy policy.
 * @param options - `logicalRoot` limits preparation to one workspace; otherwise every recent one is prepared.
 * @returns the canonical workspace roots whose standby copy was prepared or refreshed.
 */
export async function prepareBranchSpares(
  config: BranchViewConfig,
  options: { logicalRoot?: string } = {},
): Promise<string[]> {
  const context = spareContext(config, config.backgroundIo ?? config.io)
  if (context === undefined) return []
  const viewsRoot = resolve(config.viewsRoot)
  const canonicalViewsRoot = await canonicalPotentialBranchPath(viewsRoot)
  const roots = options.logicalRoot === undefined ? await recentWorkspaces(context) : [options.logicalRoot]
  const prepared: string[] = []
  for (const root of roots) {
    try {
      const logicalRoot = await realpath(root)
      assertSeparateRoots(logicalRoot, canonicalViewsRoot)
      await assertWorkspaceSymlinksContained(logicalRoot)
      if (await prepareSpare(context, logicalRoot)) prepared.push(logicalRoot)
    } catch (error) {
      if (options.logicalRoot !== undefined) throw error
    }
  }
  return prepared
}

/**
 * Create a branch view's directory from its base workspace.
 * @param config - branch view settings.
 * @param options - branch, session, workspace root and optional manifest to start from.
 * @param internals - overrides for tests.
 * @returns resolves with the new branch view.
 */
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
      const spares = spareContext(config, config.io)
      let claimed = false
      if (spares !== undefined) claimed = await claimSpare(spares, logicalRoot, stagedRoot, physicalRoot)
      if (!claimed) {
        await copyWorkspaceTree(
          logicalRoot, stagedRoot, HOST_COPY_FILES, { source: logicalRoot, destination: physicalRoot },
          // Nobody syncs a view's copy later, so its files are not measured.
          { measureFiles: false, ...config.io === undefined ? {} : { limiter: config.io } },
        )
      }
      if (spares !== undefined) await noteWorkspaceUsed(spares, logicalRoot)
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
