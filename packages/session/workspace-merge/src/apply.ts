import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { copyWorkspaceTree } from '@eddym06/traceagent-workspace-branch-view'
import type { ManifestEntry } from '@eddym06/traceagent-workspace-checkpoint-store'
import { buildMergePlan } from './merge.ts'
import { approvedConflictWrites } from './assisted.ts'
import { MergeConflictError, MergeStaleDestinationError } from './types.ts'
import type { ApplyOptions, AutoApplyEntry, MergeStore } from './types.ts'

/**
 * The path a merged entry is written to inside a root.
 * @param root - root the entry is written into.
 * @param path - entry path relative to the root.
 * @returns the absolute target path.
 */
export function targetPath(root: string, path: string): string {
  const parts = path.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..' || /^[A-Za-z]:$/.test(part))) {
    throw new Error(`invalid merge path: ${path}`)
  }
  const target = resolve(root, ...parts)
  const rel = relative(root, target)
  /* v8 ignore next -- validated path segments cannot escape; keep the resolved-path guard if platform rules change. */
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`merge path escapes root: ${path}`)
  return target
}

/**
 * Create an entry's parent directories, refusing symlinks on the way.
 * @param root - root the entry is written into.
 * @param path - entry path relative to the root.
 * @param stat - reads file info without following symlinks.
 * @param createMissing - whether missing parents are created.
 * @returns resolves `false` when a parent is missing and `createMissing` is off.
 */
export async function safeParents(
  root: string,
  path: string,
  stat: typeof lstat = lstat,
  createMissing = true,
): Promise<boolean> {
  const parts = path.split('/').slice(0, -1)
  let cursor = root
  for (const part of parts) {
    cursor = join(cursor, part)
    try {
      const info = await stat(cursor)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`unsafe merge parent: ${cursor}`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (!createMissing) return false
      await mkdir(cursor, { mode: 0o700 })
    }
  }
  return true
}

/**
 * The file mode to write a manifest entry with.
 * @param entry - manifest entry.
 * @returns the file mode.
 */
export function entryMode(entry: ManifestEntry): number {
  return (entry.readonly ? 0o444 : 0o666) | (entry.executable ? 0o111 : 0)
}

/**
 * Write one manifest entry into a root.
 * @param store - store to read blobs from.
 * @param root - root the entry is written into.
 * @param operation - entry to write.
 * @param createSymlink - creates a symlink.
 * @param stat - reads file info without following symlinks.
 */
export async function writeEntry(
  store: MergeStore,
  root: string,
  operation: AutoApplyEntry,
  createSymlink: typeof symlink = symlink,
  stat: typeof lstat = lstat,
): Promise<void> {
  const target = targetPath(root, operation.path)
  if (operation.action === 'delete') {
    if (await safeParents(root, operation.path, lstat, false)) await rm(target, { recursive: true, force: true })
    return
  }
  const entry = operation.entry
  if (entry === undefined) throw new Error(`merge entry is missing: ${operation.path}`)
  await safeParents(root, operation.path)
  if (entry.kind === 'dir') {
    try {
      const existing = await stat(target)
      if (!existing.isDirectory() || existing.isSymbolicLink()) await rm(target, { recursive: true, force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await mkdir(target, { recursive: true, mode: entryMode(entry) })
    await chmod(target, entryMode(entry))
    return
  }
  await rm(target, { recursive: true, force: true })
  if (entry.kind === 'symlink') {
    if (entry.target === undefined) throw new Error(`merge symlink target is missing: ${operation.path}`)
    await createSymlink(entry.target, target)
    return
  }
  const bytes = operation.action === 'merged'
    ? Buffer.from(operation.mergedText ?? '')
    : await store.blob(entry.hash ?? '')
  const temporary = join(dirname(target), `.ta-merge-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: entryMode(entry) })
    await rename(temporary, target)
    await chmod(target, entryMode(entry))
  } finally {
    await rm(temporary, { force: true })
  }
}

/**
 * Stage merge edits, capture them under the destination root, then use store.restore's journaled transaction.
 * @param store - checkpoint store to read and write.
 * @param options - settings for this call.
 * @returns resolves with what was applied.
 */
export async function applyMergePlan(store: MergeStore, options: ApplyOptions): Promise<{ resultManifestId: string }> {
  const plan = options.plan
  const approvedWrites = approvedConflictWrites(plan, options.approvedConflicts)
  if (approvedWrites.length !== plan.conflicts.length) throw new MergeConflictError(plan.conflicts)
  const verified = await buildMergePlan(store, plan)
  if (JSON.stringify(verified) !== JSON.stringify(plan)) throw new Error('workspace merge plan changed after review')
  const dest = await store.get(plan.destManifestId)
  if (dest.roots.length !== 1) throw new Error('workspace merge destination must contain one root')
  const expectedRoot = dest.roots[0]
  /* v8 ignore next -- retained JSON arrays of length one always contain index zero. */
  if (expectedRoot === undefined) throw new Error('workspace merge destination root is missing')
  if (dest.captureNodeModules) throw new Error('workspace merge cannot stage an explicit node_modules capture')
  const current = await store.capture({ roots: [options.destPhysicalRoot], branchId: options.branchId, sessionId: options.sessionId })
  const currentRoot = current.roots[0]
  const withoutMtime = (entries: NonNullable<typeof currentRoot>['entries']): string => JSON.stringify(entries.map((entry) => {
    const identity = { ...entry }
    delete identity.mtimeMs
    return identity
  }))
  if (currentRoot === undefined || currentRoot.root !== expectedRoot.root
    || withoutMtime(currentRoot.entries) !== withoutMtime(expectedRoot.entries)) {
    const refreshedPlan = await buildMergePlan(store, { ...plan, destManifestId: current.id })
    throw new MergeStaleDestinationError(refreshedPlan)
  }
  await store.release(current.id)

  const stage = await mkdtemp(join(tmpdir(), 'ta-merge-'))
  let candidateId: string | undefined
  try {
    await copyWorkspaceTree(options.destPhysicalRoot, stage)
    const deletes = plan.autoApply.filter(item => item.action === 'delete')
      .sort((a, b) => b.path.split('/').length - a.path.split('/').length)
    const writes = [...plan.autoApply.filter(item => item.action !== 'delete'), ...approvedWrites]
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length)
    for (const item of [...deletes, ...writes]) await writeEntry(store, stage, item)
    const candidate = await store.captureMapped({
      sourceRoot: stage, manifestRoot: options.destPhysicalRoot,
      branchId: options.branchId, sessionId: options.sessionId,
      captureNodeModules: dest.captureNodeModules,
    })
    candidateId = candidate.id
    const restored = await store.restore(candidate.id, { expectedManifestId: plan.destManifestId })
    if (restored.conflicts.length > 0) {
      const changed = await store.capture({ roots: [options.destPhysicalRoot], branchId: options.branchId, sessionId: options.sessionId })
      const refreshedPlan = await buildMergePlan(store, { ...plan, destManifestId: changed.id })
      throw new MergeStaleDestinationError(refreshedPlan)
    }
    candidateId = undefined
    return { resultManifestId: candidate.id }
  } finally {
    if (candidateId !== undefined) await store.release(candidateId)
    await rm(stage, { recursive: true, force: true })
  }
}
