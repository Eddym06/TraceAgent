import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** Detect an excluded dependency entry without following symlinks or VCS metadata. */
export async function hasExcludedNodeModules(root: string): Promise<boolean> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name === 'node_modules') return true
    if (entry.isDirectory() && entry.name !== '.git' && entry.name !== '.hg' && entry.name !== '.svn'
      && await hasExcludedNodeModules(join(root, entry.name))) return true
  }
  return false
}
