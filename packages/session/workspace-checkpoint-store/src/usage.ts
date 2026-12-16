import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** Disk use of the checkpoint store. */
export interface CheckpointUsage {
  blobs: number
  manifests: number
  bytesTotal: number
}

/**
 * Count physical blob and manifest files, including data awaiting GC.
 * @param storePath - directory that holds the checkpoint store.
 * @returns resolves with the store's disk usage.
 */
export async function measureCheckpointUsage(storePath: string): Promise<CheckpointUsage> {
  const usage: CheckpointUsage = { blobs: 0, manifests: 0, bytesTotal: 0 }
  for (const name of await readdir(join(storePath, 'manifests'))) {
    if (!name.endsWith('.json')) continue
    const info = await lstat(join(storePath, 'manifests', name))
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`unexpected checkpoint manifest entry: ${name}`)
    usage.manifests += 1
    usage.bytesTotal += info.size
  }
  for (const prefix of await readdir(join(storePath, 'blobs'))) {
    const directory = join(storePath, 'blobs', prefix)
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`unexpected checkpoint blob directory: ${prefix}`)
    for (const name of await readdir(directory)) {
      if (!/^[a-f0-9]{64}$/.test(name) || name.slice(0, 2) !== prefix) continue
      const blob = await lstat(join(directory, name))
      if (!blob.isFile() || blob.isSymbolicLink()) throw new Error(`unexpected checkpoint blob: ${prefix}/${name}`)
      usage.blobs += 1
      usage.bytesTotal += blob.size
    }
  }
  return usage
}
