import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isExcludedAsset, MAX_ASSET_BYTES } from './asset-policy.ts'

/**
 * Detect an excluded dependency entry without following symlinks or VCS metadata.
 * @param root - workspace root directory.
 * @returns resolves `true` when the workspace has an excluded node_modules directory.
 */
export async function hasExcludedNodeModules(root: string): Promise<boolean> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name === 'node_modules') return true
    if (entry.isDirectory() && entry.name !== '.git' && entry.name !== '.hg' && entry.name !== '.svn'
      && await hasExcludedNodeModules(join(root, entry.name))) return true
  }
  return false
}

/**
 * Detect model files and omitted environments without following symlinks.
 * @param root - workspace root directory.
 * @returns resolves `true` when the workspace has excluded asset files.
 */
export async function hasExcludedAssets(root: string): Promise<boolean> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (isExcludedAsset(entry.name)) return true
    if (entry.isFile() && (await lstat(join(root, entry.name))).size > MAX_ASSET_BYTES) return true
    if (entry.isDirectory() && !['.git', '.hg', '.svn', 'node_modules'].includes(entry.name)
      && await hasExcludedAssets(join(root, entry.name))) return true
  }
  return false
}
