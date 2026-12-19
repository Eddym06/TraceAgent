/**
 * The bounded folder walk behind `scout`: which folders it enters, what it counts, and where it stops.
 * @module @eddym06/traceagent-tool-scout/src/walk
 */

/** One child of a listed folder. */
export interface ScoutEntry {
  name: string
  type: 'file' | 'directory' | 'other'
}

/** Lists one folder, by path relative to the map's root ('' is the root); `undefined` when it cannot be listed. */
export type FolderLister = (relativePath: string) => Promise<ScoutEntry[] | undefined>

/** A walked folder. */
export interface WalkedFolder {
  /** Path relative to the root, '' for the root itself. */
  path: string
  /** Depth below the root (the root is 0). */
  depth: number
  /** Files directly inside. */
  files: string[]
  /** Child folders that were entered. */
  folders: string[]
  /** Files in this folder and every entered folder below it. */
  totalFiles: number
}

/** The result of one walk. */
export interface Walk {
  /** Every entered folder by relative path, in breadth-first order. */
  folders: Map<string, WalkedFolder>
  /** Folder names passed over (dependencies, build output, caches, hidden folders), in first-seen order. */
  skipped: string[]
  /** Whether the walk stopped at its entry budget before visiting everything. */
  stopped: boolean
  /** Files seen in total. */
  fileCount: number
}

/** Limits of one walk. */
export interface WalkLimits {
  /** Deepest folder level entered below the root. */
  maxDepth: number
  /** Most entries (files plus folders) looked at before the walk stops. */
  maxEntries: number
}

/**
 * Folders that hold dependencies, build output, or caches rather than the project's own code.
 * Hidden folders are passed over too, except `.github`, whose workflows say how the project is checked.
 */
export const SKIPPED_FOLDERS = new Set([
  'node_modules', 'bower_components', 'jspm_packages', 'dist', 'build', 'out', 'target', 'coverage',
  '__pycache__', 'venv', 'site-packages', 'obj', 'Pods', 'DerivedData',
])

/**
 * Whether the walk passes over a folder with this name.
 * @param name - the folder's own name.
 * @returns true when the walk skips it.
 */
export function isSkippedFolder(name: string): boolean {
  if (name === '.github') return false
  return name.startsWith('.') || SKIPPED_FOLDERS.has(name)
}

/**
 * Join a relative folder path and a child name.
 * @param parent - the folder's path relative to the walk's root ('' for the root).
 * @param name - the child's name.
 * @returns the child's relative path.
 */
export function joinPath(parent: string, name: string): string {
  return parent === '' ? name : `${parent}/${name}`
}

/** How many folders are listed at the same time. */
const LIST_BATCH = 16

/**
 * Walk the tree breadth-first from the root, listing up to {@link LIST_BATCH} folders at a time,
 * and stop at the depth or entry budget. Folder file totals are summed bottom-up afterwards.
 * @param list - lists one folder.
 * @param limits - depth and entry budget.
 * @returns the walked folders and what was passed over.
 */
export async function walkTree(list: FolderLister, limits: WalkLimits): Promise<Walk> {
  const folders = new Map<string, WalkedFolder>()
  const skipped: string[] = []
  let queue: { path: string; depth: number }[] = [{ path: '', depth: 0 }]
  let entries = 0
  let stopped = false
  let fileCount = 0
  while (queue.length > 0 && !stopped) {
    const batch = queue.slice(0, LIST_BATCH)
    queue = queue.slice(LIST_BATCH)
    const listings = await Promise.all(batch.map(async folder => ({ folder, children: await list(folder.path) })))
    for (const { folder, children } of listings) {
      const walked: WalkedFolder = { path: folder.path, depth: folder.depth, files: [], folders: [], totalFiles: 0 }
      folders.set(folder.path, walked)
      for (const child of [...children ?? []].sort((a, b) => a.name.localeCompare(b.name))) {
        if (entries >= limits.maxEntries) {
          stopped = true
          break
        }
        entries += 1
        if (child.type === 'file') {
          walked.files.push(child.name)
          fileCount += 1
        } else if (child.type === 'directory') {
          if (isSkippedFolder(child.name)) {
            if (!skipped.includes(child.name)) skipped.push(child.name)
          } else if (folder.depth < limits.maxDepth) {
            walked.folders.push(child.name)
            queue.push({ path: joinPath(folder.path, child.name), depth: folder.depth + 1 })
          }
        }
      }
      if (stopped) break
    }
  }
  for (const folder of [...folders.values()].reverse()) {
    folder.totalFiles += folder.files.length
    const parent = folder.path === '' ? undefined : folders.get(folder.path.includes('/') ? folder.path.slice(0, folder.path.lastIndexOf('/')) : '')
    if (parent !== undefined) parent.totalFiles += folder.totalFiles
  }
  return { folders, skipped, stopped, fileCount }
}
