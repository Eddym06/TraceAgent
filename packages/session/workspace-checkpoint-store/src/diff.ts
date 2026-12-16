import type { CheckpointManifest, CheckpointStore, ManifestEntry } from './types.ts'

const MAX_LINE_DIFF_BYTES = 500 * 1024
const MAX_DIFF_LINES = 20_000
const MAX_DIFF_CELLS = 1_000_000

/** One file-level change between two retained workspace snapshots. */
export interface CheckpointDiffEntry {
  readonly rootIndex: number
  readonly path: string
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed'
  readonly oldPath?: string
  readonly linesAdded?: number
  readonly linesRemoved?: number
}

/** File changes and available text-line totals between retained snapshots. */
export interface CheckpointDiffValue {
  readonly entries: readonly CheckpointDiffEntry[]
  readonly totalLinesAdded: number
  readonly totalLinesRemoved: number
}

interface LocatedFile {
  readonly root: string
  readonly path: string
  readonly entry: ManifestEntry
}

function filesByPath(manifest: CheckpointManifest): Map<string, LocatedFile> {
  const result = new Map<string, LocatedFile>()
  for (const root of manifest.roots) {
    for (const entry of root.entries) {
      if (entry.kind === 'file') result.set(`${root.root}\0${entry.path}`, { root: root.root, path: entry.path, entry })
    }
  }
  return result
}

function lines(value: string): string[] {
  if (value === '') return []
  const result = value.split('\n')
  if (result.at(-1) === '') result.pop()
  return result
}

function counts(before: string, after: string): { added: number; removed: number } | undefined {
  const oldLines = lines(before)
  const newLines = lines(after)
  if (oldLines.length > MAX_DIFF_LINES || newLines.length > MAX_DIFF_LINES) return undefined
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length
    && oldLines[prefix] === newLines[prefix]) prefix += 1
  let suffix = 0
  while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix
    && oldLines[oldLines.length - suffix - 1] === newLines[newLines.length - suffix - 1]) suffix += 1
  const oldMiddle = oldLines.slice(prefix, oldLines.length - suffix)
  const newMiddle = newLines.slice(prefix, newLines.length - suffix)
  if (oldMiddle.length * newMiddle.length > MAX_DIFF_CELLS) return undefined
  let common = 0
  if (oldMiddle.length > 0 && newMiddle.length > 0) {
    let previous = new Uint32Array(newMiddle.length + 1)
    let current = new Uint32Array(newMiddle.length + 1)
    for (const oldLine of oldMiddle) {
      for (let column = 1; column <= newMiddle.length; column += 1) {
        current[column] = oldLine === newMiddle[column - 1]
          ? (previous[column - 1] ?? 0) + 1
          : Math.max(previous[column] ?? 0, current[column - 1] ?? 0)
      }
      const prior = previous
      previous = current
      current = prior
      current.fill(0)
    }
    common = previous[newMiddle.length] ?? 0
  }
  common += prefix + suffix
  return { added: newLines.length - common, removed: oldLines.length - common }
}

async function lineCounts(
  store: CheckpointStore,
  before: LocatedFile | undefined,
  after: LocatedFile | undefined,
): Promise<{ added: number; removed: number } | undefined> {
  if ((before?.entry.size ?? 0) > MAX_LINE_DIFF_BYTES || (after?.entry.size ?? 0) > MAX_LINE_DIFF_BYTES) return undefined
  const oldBytes = before?.entry.hash === undefined ? Buffer.alloc(0) : await store.blob(before.entry.hash)
  const newBytes = after?.entry.hash === undefined ? Buffer.alloc(0) : await store.blob(after.entry.hash)
  return countChangedLines(oldBytes, newBytes)
}

/**
 * Count the lines two versions of one file differ by.
 *
 * A side that is absent counts as empty, so a created file reports only added
 * lines and a deleted one only removed lines. The answer is undefined — never
 * zero — when either side is binary or longer than the line-diff limits, so a
 * caller never reports a measurement that was not made.
 * @param before - the earlier content, or undefined when the file did not exist.
 * @param after - the later content, or undefined when the file no longer exists.
 * @returns the added and removed line counts, or undefined when unmeasurable.
 */
export function countChangedLines(
  before: Uint8Array | undefined,
  after: Uint8Array | undefined,
): { added: number; removed: number } | undefined {
  const oldBytes = before ?? Buffer.alloc(0)
  const newBytes = after ?? Buffer.alloc(0)
  if (oldBytes.byteLength > MAX_LINE_DIFF_BYTES || newBytes.byteLength > MAX_LINE_DIFF_BYTES) return undefined
  if (oldBytes.includes(0) || newBytes.includes(0)) return undefined
  return counts(oldBytes.toString('utf8'), newBytes.toString('utf8'))
}

/**
 * Compare two snapshots without exposing absolute workspace paths.
 * @param store - checkpoint store to read and write.
 * @param baseManifest - manifest to compare from.
 * @param headManifest - manifest to compare to.
 * @returns resolves with the differences between the two manifests.
 */
export async function diffManifests(
  store: CheckpointStore,
  baseManifest: CheckpointManifest,
  headManifest: CheckpointManifest,
): Promise<CheckpointDiffValue> {
  const roots = [...new Set([
    ...baseManifest.roots.map(root => root.root),
    ...headManifest.roots.map(root => root.root),
  ])].sort((left, right) => left.localeCompare(right, 'en'))
  const rootIndexes = new Map(roots.map((root, index) => [root, index]))
  const base = filesByPath(baseManifest)
  const head = filesByPath(headManifest)
  const deleted = [...base.entries()].filter(([key]) => !head.has(key))
  const added = [...head.entries()].filter(([key]) => !base.has(key))
  const consumed = new Set<string>()
  const entries: CheckpointDiffEntry[] = []
  let totalLinesAdded = 0
  let totalLinesRemoved = 0

  const removedByHash = new Map<string, typeof deleted>()
  const addedByHash = new Map<string, typeof added>()
  for (const item of deleted) {
    const hash = item[1].entry.hash
    if (hash !== undefined) removedByHash.set(hash, [...(removedByHash.get(hash) ?? []), item])
  }
  for (const item of added) {
    const hash = item[1].entry.hash
    if (hash !== undefined) addedByHash.set(hash, [...(addedByHash.get(hash) ?? []), item])
  }
  for (const [hash, oldItems] of removedByHash) {
    const newItems = addedByHash.get(hash)
    if (oldItems.length !== 1 || newItems?.length !== 1) continue
    const oldFile = oldItems[0]?.[1]
    const newFile = newItems[0]?.[1]
    if (oldFile === undefined || newFile === undefined || oldFile.root !== newFile.root) continue
    consumed.add(oldItems[0]?.[0] ?? '')
    consumed.add(newItems[0]?.[0] ?? '')
    entries.push({
      rootIndex: rootIndexes.get(newFile.root) ?? 0,
      path: newFile.path,
      oldPath: oldFile.path,
      status: 'renamed',
    })
  }

  for (const [key, after] of head) {
    const before = base.get(key)
    if (before === undefined || before.entry.hash === after.entry.hash) continue
    const delta = await lineCounts(store, before, after)
    if (delta !== undefined) {
      totalLinesAdded += delta.added
      totalLinesRemoved += delta.removed
    }
    entries.push({
      rootIndex: rootIndexes.get(after.root) ?? 0,
      path: after.path,
      status: 'modified',
      ...(delta === undefined ? {} : { linesAdded: delta.added, linesRemoved: delta.removed }),
    })
  }

  for (const [key, file] of added) {
    if (consumed.has(key)) continue
    const delta = await lineCounts(store, undefined, file)
    if (delta !== undefined) totalLinesAdded += delta.added
    entries.push({
      rootIndex: rootIndexes.get(file.root) ?? 0,
      path: file.path,
      status: 'added',
      ...(delta === undefined ? {} : { linesAdded: delta.added }),
    })
  }

  for (const [key, file] of deleted) {
    if (consumed.has(key)) continue
    const delta = await lineCounts(store, file, undefined)
    if (delta !== undefined) totalLinesRemoved += delta.removed
    entries.push({
      rootIndex: rootIndexes.get(file.root) ?? 0,
      path: file.path,
      status: 'deleted',
      ...(delta === undefined ? {} : { linesRemoved: delta.removed }),
    })
  }

  entries.sort((left, right) => left.rootIndex - right.rootIndex || left.path.localeCompare(right.path, 'en'))
  return { entries, totalLinesAdded, totalLinesRemoved }
}
