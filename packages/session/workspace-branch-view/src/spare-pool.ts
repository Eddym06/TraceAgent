import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { copyWorkspaceTree, HOST_COPY_FILES, syncWorkspaceTree, WorkspaceTooLargeError } from './tree-copy.ts'
import type { WorkspaceSyncOperations, WorkspaceTreeRecord } from './tree-copy.ts'
import type { BranchViewSpareConfig, IoLimiter } from './types.ts'

/**
 * Standby workspace copies. A spare is a full copy of a workspace kept next to
 * the branch views; `create` claims it with one `rename` and then syncs only
 * what changed since it was recorded, so a new session skips the full copy.
 */

/** A staging directory untouched this long belongs to a process that died. */
const ABANDONED_STAGING_MS = 6 * 60 * 60 * 1000
const SPARE_FORMAT = 1
const SPARE_FILE = 'spare.json'
const RECENT_FILE = 'recent-roots.json'

/** What the spare branch-view pool needs to prepare spares. */
export interface SparePoolContext {
  config: BranchViewSpareConfig
  /** Resolved directory holding spares and the recent-roots list. */
  sparesRoot: string
  files?: WorkspaceSyncOperations
  limiter?: IoLimiter
}

interface SpareFile {
  format: number
  logicalRoot: string
  refreshedAt: number
  record: WorkspaceTreeRecord
}

interface SpareLocation {
  directory: string
  workspace: string
  metadata: string
}

function spareFile(logicalRoot: string, record: WorkspaceTreeRecord): SpareFile {
  return { format: SPARE_FORMAT, logicalRoot: resolve(logicalRoot), refreshedAt: Date.now(), record }
}

function locate(sparesRoot: string, logicalRoot: string): SpareLocation {
  const key = createHash('sha256').update(resolve(logicalRoot)).digest('hex').slice(0, 24)
  const directory = join(sparesRoot, key)
  return { directory, workspace: join(directory, 'workspace'), metadata: join(directory, SPARE_FILE) }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

/** Read a spare's metadata; anything unreadable or of another format counts as no spare. */
async function readSpare(location: SpareLocation, logicalRoot: string): Promise<SpareFile | undefined> {
  let parsed: Partial<SpareFile>
  try {
    parsed = JSON.parse(await readFile(location.metadata, 'utf8')) as Partial<SpareFile>
  } catch {
    return undefined
  }
  if (parsed.format !== SPARE_FORMAT || parsed.logicalRoot !== resolve(logicalRoot)) return undefined
  if (!Array.isArray(parsed.record?.entries) || typeof parsed.record.rootMode !== 'number') return undefined
  return parsed as SpareFile
}

/**
 * Record that a workspace was just used, most recent first, so idle time can
 * re-prepare its spare. Best effort: a failed write only skips a prewarm.
 *
 * @param context - spare pool settings.
 * @param logicalRoot - workspace root a view was just created for.
 */
export async function noteWorkspaceUsed(context: SparePoolContext, logicalRoot: string): Promise<void> {
  try {
    const roots = [resolve(logicalRoot), ...(await recentWorkspaces(context)).filter(root => root !== resolve(logicalRoot))]
    await mkdir(context.sparesRoot, { recursive: true, mode: 0o700 })
    await writeJson(join(context.sparesRoot, RECENT_FILE), { roots: roots.slice(0, context.config.max) })
  } catch {
    // The list only steers prewarming; losing an update is harmless.
  }
}

/**
 * Recently used workspace roots, most recent first.
 *
 * @param context - spare pool settings.
 * @returns up to `config.max` absolute roots; empty when none were recorded.
 */
export async function recentWorkspaces(context: SparePoolContext): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(join(context.sparesRoot, RECENT_FILE), 'utf8')) as { roots?: unknown }
    if (!Array.isArray(parsed.roots)) return []
    return parsed.roots.filter((root): root is string => typeof root === 'string').slice(0, context.config.max)
  } catch {
    return []
  }
}

/**
 * Delete staging directories nobody can still be filling: ones a cancelled or
 * failed preparation set aside, and ones a dead process left behind. Deleting
 * is deferred to here so that stopping a preparation never waits on it.
 */
async function purgeAbandoned(sparesRoot: string): Promise<void> {
  const cutoff = Date.now() - ABANDONED_STAGING_MS
  const entries = (await readdir(sparesRoot, { withFileTypes: true })).filter(entry => entry.isDirectory() && entry.name.startsWith('.'))
  await Promise.all(entries.map(async (entry) => {
    const path = join(sparesRoot, entry.name)
    const abandoned = entry.name.endsWith('.stale') || (entry.name.endsWith('.tmp') && (await stat(path)).mtimeMs < cutoff)
    if (abandoned) await rm(path, { recursive: true, force: true })
  }))
}

/** Keep the `max` most recently refreshed spares and remove the rest. */
async function pruneSpares(context: SparePoolContext): Promise<void> {
  const names = (await readdir(context.sparesRoot, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name)
  const spares = await Promise.all(names.map(async (name) => {
    try {
      const parsed = JSON.parse(await readFile(join(context.sparesRoot, name, SPARE_FILE), 'utf8')) as Partial<SpareFile>
      return { name, refreshedAt: typeof parsed.refreshedAt === 'number' ? parsed.refreshedAt : 0 }
    } catch {
      return { name, refreshedAt: 0 }
    }
  }))
  spares.sort((a, b) => b.refreshedAt - a.refreshedAt)
  await Promise.all(spares.slice(context.config.max).map(async (spare) => {
    await rm(join(context.sparesRoot, spare.name), { recursive: true, force: true })
  }))
}

/**
 * Create or refresh the spare for one workspace. A missing or invalid spare is
 * copied into a temporary directory and published with one `rename`; an
 * existing one is synced in place.
 *
 * @param context - spare pool settings.
 * @param logicalRoot - canonical workspace root, already audited for external symlinks.
 * @returns `true` when the spare is current; `false` when the workspace is over `maxBytes`, or the spare was
 *   claimed or the workspace changed while it was being prepared.
 */
export async function prepareSpare(context: SparePoolContext, logicalRoot: string): Promise<boolean> {
  const files = context.files ?? HOST_COPY_FILES
  const location = locate(context.sparesRoot, logicalRoot)
  const copyOptions = { ...context.limiter === undefined ? {} : { limiter: context.limiter }, maxBytes: context.config.maxBytes }
  const roots = { source: logicalRoot, destination: location.workspace }
  await mkdir(context.sparesRoot, { recursive: true, mode: 0o700 })
  await purgeAbandoned(context.sparesRoot)
  const existing = await readSpare(location, logicalRoot)
  let record: WorkspaceTreeRecord
  try {
    if (existing === undefined) {
      const staging = join(context.sparesRoot, `.${randomUUID()}.tmp`)
      try {
        await mkdir(staging, { mode: 0o700 })
        record = await copyWorkspaceTree(logicalRoot, join(staging, 'workspace'), files, roots, copyOptions)
        await writeJson(join(staging, SPARE_FILE), spareFile(logicalRoot, record))
        await rm(location.directory, { recursive: true, force: true })
        await rename(staging, location.directory)
      } finally {
        // After a publish nothing is left to move. After a failure or cancellation the
        // partial copy is set aside at once and deleted by the next preparation.
        await rename(staging, `${staging}.stale`).catch(() => {})
      }
    } else {
      record = await syncWorkspaceTree(logicalRoot, location.workspace, existing.record, files, roots, copyOptions)
      await writeJson(location.metadata, spareFile(logicalRoot, record))
    }
  } catch (error) {
    // Another process claimed this spare, or the workspace changed under the copy: nothing to keep, nothing wrong.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    if (!(error instanceof WorkspaceTooLargeError)) throw error
    await rm(location.directory, { recursive: true, force: true })
    return false
  }
  await pruneSpares(context)
  return true
}

/**
 * Claim the spare for a workspace and make it match the workspace now. The
 * spare is renamed into `destination`; failing to do so (nobody prepared one,
 * or another session claimed it first) is not an error. A spare that cannot be
 * synced is discarded and its partial contents removed.
 *
 * @param context - spare pool settings.
 * @param logicalRoot - canonical workspace root to copy from.
 * @param destination - directory to move the spare to; must not exist.
 * @param finalRoot - where the view will finally live, for rebasing absolute symlinks.
 * @returns `true` when `destination` now holds an up-to-date copy, `false` when the caller must copy.
 */
export async function claimSpare(
  context: SparePoolContext,
  logicalRoot: string,
  destination: string,
  finalRoot: string,
): Promise<boolean> {
  const location = locate(context.sparesRoot, logicalRoot)
  const spare = await readSpare(location, logicalRoot)
  if (spare === undefined) return false
  try {
    await rename(location.workspace, destination)
  } catch {
    return false
  }
  // A competing claimant may still have the metadata open on Windows.
  await rm(location.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  try {
    await syncWorkspaceTree(
      logicalRoot, destination, spare.record, context.files ?? HOST_COPY_FILES,
      { source: logicalRoot, destination: finalRoot },
      context.limiter === undefined ? {} : { limiter: context.limiter },
    )
    return true
  } catch {
    await rm(destination, { recursive: true, force: true })
    return false
  }
}
