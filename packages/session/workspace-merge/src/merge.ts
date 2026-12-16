import type { CheckpointManifest, ManifestEntry } from '@eddym06/traceagent-workspace-checkpoint-store'
import { decodeText, mergeText } from './diff.ts'
import type { MergeStore, MergePlan, PlanOptions, MergeConflictEntry } from './types.ts'

function oneRoot(manifest: CheckpointManifest): CheckpointManifest['roots'][number] {
  if (manifest.roots.length !== 1 || manifest.roots[0] === undefined) {
    throw new Error(`workspace merge requires one checkpoint root: ${manifest.id}`)
  }
  return manifest.roots[0]
}

function same(a: ManifestEntry | undefined, b: ManifestEntry | undefined): boolean {
  const identity = (entry: ManifestEntry | undefined) => {
    if (entry === undefined) return undefined
    const value = { ...entry }
    delete value.mtimeMs
    return value
  }
  return JSON.stringify(identity(a)) === JSON.stringify(identity(b))
}

function fileHash(entry: ManifestEntry): string {
  /* v8 ignore next -- the checkpoint store validates every retained file hash before returning a manifest. */
  if (entry.hash === undefined) throw new Error(`file hash is missing from checkpoint: ${entry.path}`)
  return entry.hash
}

function conflict(
  path: string,
  reason: MergeConflictEntry['reason'],
  base: ManifestEntry | undefined,
  dest: ManifestEntry | undefined,
  incoming: ManifestEntry | undefined,
): MergeConflictEntry {
  return {
    path, reason,
    ...(base === undefined ? {} : { base }),
    ...(dest === undefined ? {} : { dest }),
    ...(incoming === undefined ? {} : { incoming }),
  }
}

/**
 * Compare two heads against one ancestor without reading workspace files.
 * @param store - checkpoint store to read and write.
 * @param options - settings for this call.
 * @returns resolves with the merge plan.
 */
export async function buildMergePlan(store: MergeStore, options: PlanOptions): Promise<MergePlan> {
  const [baseManifest, destManifest, incomingManifest] = await Promise.all([
    store.get(options.baseManifestId), store.get(options.destManifestId), store.get(options.incomingManifestId),
  ])
  if (baseManifest.captureNodeModules !== destManifest.captureNodeModules
    || baseManifest.captureNodeModules !== incomingManifest.captureNodeModules) {
    throw new Error('workspace merge checkpoints must use the same capture policy')
  }
  const base = new Map(oneRoot(baseManifest).entries.map(entry => [entry.path, entry]))
  const dest = new Map(oneRoot(destManifest).entries.map(entry => [entry.path, entry]))
  const incoming = new Map(oneRoot(incomingManifest).entries.map(entry => [entry.path, entry]))
  const paths = [...new Set([...base.keys(), ...dest.keys(), ...incoming.keys()])].sort()
  const plan: MergePlan = { ...options, autoApply: [], textMerge: [], conflicts: [] }
  for (const path of paths) {
    const ancestor = base.get(path)
    const current = dest.get(path)
    const arriving = incoming.get(path)
    if (same(current, arriving) || same(ancestor, arriving)) continue
    if (same(ancestor, current)) {
      plan.autoApply.push(arriving === undefined
        ? { path, action: 'delete' }
        : { path, action: 'incoming', entry: arriving })
      continue
    }
    if (ancestor === undefined) {
      plan.conflicts.push(conflict(path, 'both-added', ancestor, current, arriving))
      continue
    }
    if (current === undefined || arriving === undefined) {
      plan.conflicts.push(conflict(path, 'delete-vs-edit', ancestor, current, arriving))
      continue
    }
    if (ancestor.kind !== 'file' || current.kind !== 'file' || arriving.kind !== 'file'
      || current.executable !== arriving.executable || current.readonly !== arriving.readonly) {
      plan.conflicts.push(conflict(path, 'kind-conflict', ancestor, current, arriving))
      continue
    }
    const [baseBytes, destBytes, incomingBytes] = await Promise.all([
      store.blob(fileHash(ancestor)), store.blob(fileHash(current)), store.blob(fileHash(arriving)),
    ])
    const baseText = decodeText(baseBytes)
    const destText = decodeText(destBytes)
    const incomingText = decodeText(incomingBytes)
    if (baseText === null || destText === null || incomingText === null) {
      plan.conflicts.push(conflict(path, 'binary', ancestor, current, arriving))
      continue
    }
    const mergedText = mergeText(baseText, destText, incomingText)
    if (mergedText === null) {
      plan.conflicts.push(conflict(path, 'text-overlap', ancestor, current, arriving))
      continue
    }
    plan.textMerge.push({ path, mergedText })
    if (mergedText !== destText) plan.autoApply.push({ path, action: 'merged', entry: current, mergedText })
  }
  return plan
}
