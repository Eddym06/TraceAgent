import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckpointManifest } from './types.ts'

interface RetainedDocument { version: 1; manifestIds: string[] }

/**
 * Read the ids of checkpoints that garbage collection keeps.
 * @param storePath - directory of the checkpoint store.
 * @returns resolves with the retained checkpoint ids.
 */
export async function readRetained(storePath: string): Promise<Set<string>> {
  try {
    const value = JSON.parse(await readFile(join(storePath, 'gc', 'retained.json'), 'utf8')) as RetainedDocument
    // JSON data is untrusted even though the parsed value has a local schema type.
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (value.version !== 1 || !Array.isArray(value.manifestIds) || value.manifestIds.some(id => typeof id !== 'string')) {
      throw new Error('invalid retained checkpoint index')
    }
    return new Set(value.manifestIds)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set()
    throw error
  }
}

/**
 * Write the ids of checkpoints that garbage collection keeps.
 * @param storePath - directory of the checkpoint store.
 * @param ids - checkpoint ids to keep.
 * @param atomicWrite - writes a file atomically.
 */
export async function writeRetained(
  storePath: string, ids: Set<string>, atomicWrite: (path: string, data: string) => Promise<void>,
): Promise<void> {
  const manifestIds = [...ids].sort()
  await atomicWrite(join(storePath, 'gc', 'retained.json'), JSON.stringify({ version: 1, manifestIds } satisfies RetainedDocument))
}

function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value)
}

/**
 * Delete blobs that no retained checkpoint uses.
 * @param storePath - directory of the checkpoint store.
 * @param retainedIds - checkpoint ids to keep.
 * @returns resolves with how many blobs were removed and how many bytes were freed.
 */
export async function collectGarbage(storePath: string, retainedIds: Set<string>): Promise<{ blobsRemoved: number; bytesFreed: number }> {
  const manifestsPath = join(storePath, 'manifests')
  const blobsPath = join(storePath, 'blobs')
  const references = new Set<string>()
  const manifestNames = await readdir(manifestsPath)
  const retainedManifestNames = new Set<string>()
  for (const name of manifestNames) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -5)
    if (!retainedIds.has(id)) continue
    const manifest = JSON.parse(await readFile(join(manifestsPath, name), 'utf8')) as CheckpointManifest
    if (manifest.id !== id || !Array.isArray(manifest.roots)) throw new Error(`invalid checkpoint manifest: ${id}`)
    retainedManifestNames.add(name)
    for (const root of manifest.roots) {
      if (!Array.isArray(root.entries) || createHash('sha256').update(JSON.stringify(root.entries)).digest('hex') !== root.generation) throw new Error(`invalid checkpoint generation: ${id}`)
      for (const entry of root.entries) {
        if (entry.kind === 'file') {
          if (typeof entry.hash !== 'string' || !isSha256(entry.hash)) throw new Error(`invalid blob hash in checkpoint manifest: ${id}`)
          references.add(entry.hash)
        }
      }
    }
  }
  for (const id of retainedIds) {
    if (!retainedManifestNames.has(`${id}.json`)) throw new Error(`retained checkpoint manifest is missing: ${id}`)
  }
  for (const name of manifestNames) {
    if (!name.endsWith('.json') || !retainedManifestNames.has(name)) await rm(join(manifestsPath, name), { recursive: true, force: true })
  }
  let blobsRemoved = 0
  let bytesFreed = 0
  for (const prefix of await readdir(blobsPath)) {
    const prefixPath = join(blobsPath, prefix)
    const prefixStat = await lstat(prefixPath)
    if (!prefixStat.isDirectory() || prefixStat.isSymbolicLink()) throw new Error(`unexpected entry in checkpoint blob store: ${prefix}`)
    for (const name of await readdir(prefixPath)) {
      const blobPath = join(prefixPath, name)
      if (name.endsWith('.tmp')) {
        const tempStat = await lstat(blobPath)
        if (!tempStat.isFile() || tempStat.isSymbolicLink()) throw new Error(`unexpected checkpoint temp entry: ${blobPath}`)
        await rm(blobPath)
        bytesFreed += tempStat.size
        continue
      }
      const hash = name
      if (!isSha256(hash) || hash.slice(0, 2) !== prefix) throw new Error(`invalid checkpoint blob path: ${prefix}/${name}`)
      if (!references.has(hash)) {
        const stat = await lstat(blobPath)
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`unexpected checkpoint blob entry: ${blobPath}`)
        await rm(blobPath)
        blobsRemoved += 1
        bytesFreed += stat.size
      }
    }
    if ((await readdir(prefixPath)).length === 0) await rm(prefixPath, { recursive: true, force: true })
  }
  for (const directory of ['gc']) {
    const directoryPath = join(storePath, directory)
    for (const name of await readdir(directoryPath)) {
      if (!name.endsWith('.tmp')) continue
      const temporaryPath = join(directoryPath, name)
      const stat = await lstat(temporaryPath)
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`unexpected checkpoint metadata temp entry: ${temporaryPath}`)
      await rm(temporaryPath)
      bytesFreed += stat.size
    }
  }
  return { blobsRemoved, bytesFreed }
}
