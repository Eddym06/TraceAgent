import { lstat, readFile, readdir, rm } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { isAbsolute, join, resolve, win32 } from 'node:path'
import { materializeBranchView, physicalBranchPath, prepareBranchSpares, validateBranchId } from './branch-view.ts'
import type { BranchView, BranchViewConfig, BranchViewRegistry } from './types.ts'

/** File operations the branch view registry uses. */
export interface BranchViewRegistryOperations {
  lstat(path: string): Promise<Awaited<ReturnType<typeof lstat>>>
  readFile(path: string, encoding: 'utf8'): Promise<string>
  rm(path: string, options: { recursive: boolean; force: boolean }): Promise<void>
  readdir?(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
}

const HOST_REGISTRY_FILES: BranchViewRegistryOperations = { lstat, readFile, readdir, rm }

/**
 * Whether a workspace path is absolute.
 * @param path - path to check.
 * @param hostCheck - the host's absolute-path check.
 * @returns whether the path is absolute.
 */
export function isAbsoluteWorkspacePath(path: string, hostCheck: (value: string) => boolean = isAbsolute): boolean {
  return hostCheck(path) || win32.isAbsolute(path)
}

function assertView(value: unknown, branchId: string, viewsRoot: string): BranchView {
  if (typeof value !== 'object' || value === null) throw new Error(`invalid workspace branch view: ${branchId}`)
  const view = value as Partial<BranchView>
  if (view.branchId !== branchId || typeof view.sessionId !== 'string' || typeof view.logicalRoot !== 'string' || typeof view.physicalRoot !== 'string') {
    throw new Error(`invalid workspace branch view: ${branchId}`)
  }
  if (resolve(view.physicalRoot) !== join(physicalBranchPath(viewsRoot, branchId), 'workspace')) {
    throw new Error(`workspace branch view path mismatch: ${branchId}`)
  }
  if (!isAbsoluteWorkspacePath(view.logicalRoot)) throw new Error(`invalid workspace branch view: ${branchId}`)
  if (view.sessionId.trim().length === 0) throw new Error(`invalid workspace branch view: ${branchId}`)
  if (view.baseManifestId !== undefined && typeof view.baseManifestId !== 'string') {
    throw new Error(`invalid workspace branch base checkpoint: ${branchId}`)
  }
  return view as BranchView
}

/** Read the metadata file of one view, or undefined when the view does not exist. */
async function readBranchMetadata(viewsRoot: string, branchId: string, files: BranchViewRegistryOperations): Promise<string | undefined> {
  try {
    return await files.readFile(join(physicalBranchPath(viewsRoot, branchId), 'view.json'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function readBranchView(viewsRoot: string, branchId: string, files: BranchViewRegistryOperations): Promise<BranchView | undefined> {
  const directory = physicalBranchPath(viewsRoot, branchId)
  const raw = await readBranchMetadata(viewsRoot, branchId, files)
  if (raw === undefined) return undefined
  const view = assertView(JSON.parse(raw) as unknown, branchId, viewsRoot)
  const directoryInfo = await files.lstat(directory)
  const workspaceInfo = await files.lstat(view.physicalRoot)
  if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory() || workspaceInfo.isSymbolicLink() || !workspaceInfo.isDirectory()) {
    throw new Error(`workspace branch view is not a physical directory: ${branchId}`)
  }
  return view
}

/**
 * Create the durable registry for workspace branch views.
 * @param config - resolved plugin configuration.
 * @param files - files involved.
 * @returns the branch view registry.
 */
export function createBranchViewRegistry(
  config: BranchViewConfig,
  files: BranchViewRegistryOperations = HOST_REGISTRY_FILES,
): BranchViewRegistry {
  if (!isAbsoluteWorkspacePath(config.viewsRoot)) {
    throw new Error('workspace views root must be absolute')
  }
  const viewsRoot = resolve(config.viewsRoot)
  // Views whose directory this registry is deleting. The delete is not atomic,
  // so a concurrent read could still find the metadata and miss the workspace.
  const dropping = new Set<string>()
  return {
    async create(options) {
      return await materializeBranchView({ ...config, viewsRoot }, options)
    },
    async prepareSpares(options) {
      return await prepareBranchSpares({ ...config, viewsRoot }, options)
    },
    async get(branchId) {
      validateBranchId(branchId)
      if (dropping.has(branchId)) return undefined
      try {
        return await readBranchView(viewsRoot, branchId, files)
      } catch (error) {
        // The delete can also start, or start and finish, during the read.
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
        if (missing && (dropping.has(branchId) || await readBranchMetadata(viewsRoot, branchId, files) === undefined)) return undefined
        throw error
      }
    },
    async drop(branchId) {
      validateBranchId(branchId)
      const view = await readBranchView(viewsRoot, branchId, files)
      if (view !== undefined) {
        const directory = physicalBranchPath(viewsRoot, branchId)
        const info = await files.lstat(directory)
        if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`refusing to remove non-directory workspace branch: ${branchId}`)
        dropping.add(branchId)
        try {
          await files.rm(directory, { recursive: true, force: false })
        } finally {
          dropping.delete(branchId)
        }
      }
      const manifests = await config.store.list(branchId)
      if (manifests.length === 0) return
      for (const manifest of manifests) await config.store.release(manifest.id)
      await config.store.gc()
    },
    async scanAndDropOrphans(isSessionAlive) {
      let entries: Dirent[]
      try {
        entries = files.readdir === undefined
          ? await readdir(viewsRoot, { withFileTypes: true })
          : await files.readdir(viewsRoot, { withFileTypes: true })
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
      const dropped: string[] = []
      for (const entry of entries) {
        // Dot-prefixed directories are the registry's own: staged views and standby copies.
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue
        const view = await readBranchView(viewsRoot, entry.name, files)
        if (view === undefined || await isSessionAlive(view.sessionId)) continue
        await this.drop(entry.name)
        dropped.push(entry.name)
      }
      return dropped
    },
  }
}
