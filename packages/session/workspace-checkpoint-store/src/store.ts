import { randomUUID, createHash } from 'node:crypto'
import { chmod, lstat, mkdir, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { canonicalRoot, captureRoot, captureVerifiedRoot, createBoundedLimiter, entriesByPath, type CapturedRoot, type HashIndex } from './capture.ts'
import { collectGarbage, readRetained, writeRetained } from './gc.ts'
import { measureCheckpointUsage } from './usage.ts'
import { withCheckpointPerformanceLog } from './performance.ts'
import { acquireMutationLease, type MutationLease } from './lease.ts'
import { applyManifest, cleanupRestoreTemps, compareRoots, mapDestinations, type RestoreJournal } from './restore.ts'
import { type CaptureOptions, type CheckpointManifest, type CheckpointStore, type CheckpointStoreConfig, type MappedCaptureOptions, type RestoreOptions, type RootManifest } from './types.ts'
import { ASSET_POLICY } from './asset-policy.ts'

const OWNER_MODE = 0o700

/**
 * Make the store directory readable by its owner only.
 * @param path - store directory.
 * @param platform - platform whose permission rules apply.
 * @param setMode - changes a file mode.
 */
export async function secureStoreDirectory(path: string, platform = process.platform, setMode: typeof chmod = chmod): Promise<void> {
  if (platform !== 'win32') await setMode(path, OWNER_MODE)
}

/** File operations the blob store uses. */
export interface BlobFileOperations {
  mkdir(path: string, options: { recursive: boolean; mode: number }): Promise<unknown>
  readFile(path: string): Promise<Buffer>
  rm(path: string, options?: { force?: boolean }): Promise<void>
  open(path: string, flags: string, mode: number): Promise<{
    writeFile(data: Buffer): Promise<void>
    sync(): Promise<void>
    close(): Promise<void>
  }>
  rename(source: string, destination: string): Promise<void>
}

const HOST_BLOB_FILES: BlobFileOperations = { mkdir, readFile, rm, open, rename }

/**
 * Store a file's contents as a blob unless it is already stored.
 * @param storePath - directory of the checkpoint store.
 * @param hash - hash of the contents.
 * @param content - file contents.
 * @param files - blob file operations.
 */
export async function ensureCheckpointBlob(
  storePath: string, hash: string, content: Buffer, files: BlobFileOperations = HOST_BLOB_FILES,
): Promise<void> {
  const filename = blobPath(storePath, hash)
  await files.mkdir(dirname(filename), { recursive: true, mode: OWNER_MODE })
  try {
    const existing = await files.readFile(filename)
    if (sha256(existing) === hash) return
    await files.rm(filename)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const temporary = `${filename}.${randomUUID()}.tmp`
  try {
    const handle = await files.open(temporary, 'wx', 0o600)
    try {
      await handle.writeFile(content)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await files.rename(temporary, filename)
  } catch (error) {
    await files.rm(temporary, { force: true })
    throw error
  }
}

/**
 * Resolve where the store directory is or would be, following symlinks.
 * @param path - store directory path.
 * @param resolveExisting - resolves an existing path to its real path.
 * @returns resolves with the canonical path.
 */
export async function canonicalPotentialStorePath(
  path: string, resolveExisting: (path: string) => Promise<string> = realpath,
): Promise<string> {
  let cursor = path
  const suffix: string[] = []
  for (;;) {
    try {
      const existing = await resolveExisting(cursor)
      return resolve(existing, ...suffix)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(cursor)
      if (parent === cursor) throw error
      suffix.unshift(relative(parent, cursor))
      cursor = parent
    }
  }
}

/** Lease operations a checkpoint change uses. */
export interface MutationLeaseOperations {
  acquire(storePath: string, root: string, owner: { sessionId: string; branchId: string }): Promise<MutationLease>
}

/**
 * Run work while holding the mutation lease of every root it touches.
 * @param storePath - directory of the checkpoint store.
 * @param roots - roots the work changes.
 * @param operation - work to run while the leases are held.
 * @param operations - lease operations.
 * @returns resolves with the work's result.
 */
export async function withCheckpointMutationLeases<T>(
  storePath: string,
  roots: string[],
  operation: (leases: MutationLease[]) => Promise<T>,
  operations: MutationLeaseOperations = { acquire: acquireMutationLease },
): Promise<T> {
  const sorted = [...new Set(roots.map(root => resolve(root)))].sort((a, b) => a.localeCompare(b, 'en'))
  const leases: MutationLease[] = []
  try {
    leases.push(await operations.acquire(storePath, join(storePath, 'maintenance'), { sessionId: 'store', branchId: 'maintenance' }))
    for (const root of sorted) leases.push(await operations.acquire(storePath, root, { sessionId: 'store-operation', branchId: 'store-operation' }))
    const result = await operation(leases)
    for (const lease of leases) lease.assertHealthy()
    return result
  } finally {
    const releaseErrors: unknown[] = []
    for (const lease of leases.reverse()) {
      try { await lease.release() } catch (error) { releaseErrors.push(error) }
    }
    if (releaseErrors.length > 0) throw new AggregateError(releaseErrors, 'failed to release checkpoint mutation leases')
  }
}

/**
 * Run a restore and roll it back if it fails.
 * @param apply - the restore.
 * @param rollback - undoes a failed restore.
 * @returns resolves with the restore's result.
 */
export async function withRestoreRollback<T>(apply: () => Promise<T>, rollback: () => Promise<void>): Promise<T> {
  try {
    return await apply()
  } catch (error) {
    try {
      await rollback()
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], 'workspace restore failed and rollback remains journaled')
    }
    throw error
  }
}

/** File operations an atomic write uses. */
export interface AtomicWriteOperations {
  mkdir(path: string): Promise<void>
  open(path: string, flags: string, mode: number): Promise<{
    writeFile(data: string): Promise<void>
    sync(): Promise<void>
    close(): Promise<void>
  }>
  rename(source: string, destination: string): Promise<void>
  rm(path: string): Promise<void>
}

const HOST_ATOMIC_WRITE: AtomicWriteOperations = {
  async mkdir(path) { await mkdir(path, { recursive: true, mode: OWNER_MODE }) },
  async open(path, flags, mode) { return await open(path, flags, mode) },
  async rename(source, destination) { await rename(source, destination) },
  async rm(path) { await rm(path, { force: true }) },
}

/**
 * Write a file so readers see either the old or the new contents.
 * @param filename - file to write.
 * @param data - new contents.
 * @param operations - file operations to use.
 */
export async function writeCheckpointAtomic(filename: string, data: string, operations = HOST_ATOMIC_WRITE): Promise<void> {
  await operations.mkdir(dirname(filename))
  const temporary = `${filename}.${randomUUID()}.tmp`
  try {
    const handle = await operations.open(temporary, 'wx', 0o600)
    try {
      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await operations.rename(temporary, filename)
  } catch (error) {
    await operations.rm(temporary)
    throw error
  }
}

const atomicWrite = writeCheckpointAtomic

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function blobPath(storePath: string, hash: string): string {
  return join(storePath, 'blobs', hash.slice(0, 2), hash)
}

async function readBlob(storePath: string, hash: string): Promise<Buffer> {
  const content = await readFile(blobPath(storePath, hash))
  if (sha256(content) !== hash) throw new Error(`checkpoint blob failed hash validation: ${hash}`)
  return content
}

/** Identity-to-hash records of one workspace scope: `[size, mtime rounded to a millisecond, hash]` per path. */
type HashRecords = Map<string, [number, number, string]>

const HASH_INDEX_VERSION = 1

/** Fault seams for verifying capture and lease cleanup without mutating user files. */
export interface CheckpointStoreInternals {
  acquireMutationLease?: typeof acquireMutationLease
  captureVerifiedRoot?: typeof captureVerifiedRoot
  afterBlobPersist?: (hash: string) => Promise<void>
  applyManifest?: typeof applyManifest
}

/**
 * Open the checkpoint store, creating it if needed.
 * @param config - store settings.
 * @param internals - overrides for tests.
 * @returns resolves with the checkpoint store.
 */
export async function createCheckpointStore(
  config: CheckpointStoreConfig, internals: CheckpointStoreInternals = {},
): Promise<CheckpointStore> {
  if (!isAbsolute(config.storePath)) throw new Error(`checkpoint store path must be absolute: ${config.storePath}`)
  let storePath = resolve(config.storePath)
  storePath = await canonicalPotentialStorePath(storePath)
  const io = config.io ?? createBoundedLimiter()
  let initialized = false
  async function ensureStore(): Promise<void> {
    if (initialized) return
    await mkdir(storePath, { recursive: true, mode: OWNER_MODE })
    await secureStoreDirectory(storePath)
    for (const directory of ['blobs', 'manifests', 'locks', 'journal', 'gc', 'hash-index']) {
      await mkdir(join(storePath, directory), { recursive: true, mode: OWNER_MODE })
      await secureStoreDirectory(join(storePath, directory))
    }
    storePath = await realpath(storePath)
    initialized = true
  }

  async function underLeases<T>(roots: string[], operation: (leases: MutationLease[]) => Promise<T>): Promise<T> {
    return await withCheckpointMutationLeases(storePath, roots, operation)
  }

  const hashRecords = new Map<string, HashRecords>()

  function hashIndexPath(scope: string): string {
    return join(storePath, 'hash-index', `${sha256(Buffer.from(scope)).slice(0, 24)}.json`)
  }

  /** Records of earlier captures under a scope; an unreadable or foreign file counts as empty. */
  async function loadHashRecords(scope: string): Promise<HashRecords> {
    const cached = hashRecords.get(scope)
    if (cached !== undefined) return cached
    let records: HashRecords = new Map()
    try {
      const parsed = JSON.parse(await readFile(hashIndexPath(scope), 'utf8')) as { version?: number; files?: Record<string, [number, number, string]> }
      if (parsed.version === HASH_INDEX_VERSION && typeof parsed.files === 'object') records = new Map(Object.entries(parsed.files))
    } catch {
      // No index yet, or one this build cannot read: captures simply read their files.
    }
    hashRecords.set(scope, records)
    return records
  }

  /**
   * A lookup that only answers while the recorded blob is still stored. Blobs
   * are written whole (temporary file, then rename), so presence is enough;
   * listing a blob prefix directory once answers for every file under it,
   * where asking per file would cost a system call each.
   */
  function hashIndexOver(records: HashRecords): HashIndex {
    const listings = new Map<string, Promise<Set<string>>>()
    const stored = async (hash: string): Promise<boolean> => {
      const prefix = hash.slice(0, 2)
      let listing = listings.get(prefix)
      if (listing === undefined) {
        listing = readdir(join(storePath, 'blobs', prefix)).then(names => new Set(names), () => new Set<string>())
        listings.set(prefix, listing)
      }
      return (await listing).has(hash)
    }
    return {
      async lookup(path, size, mtimeMs) {
        const known = records.get(path)
        if (known === undefined || known[0] !== size || known[1] !== Math.round(mtimeMs)) return undefined
        return await stored(known[2]) ? known[2] : undefined
      },
    }
  }

  /** Replace a scope's records with the files of a finished capture. Best effort: a lost write only costs reads. */
  async function saveHashRecords(scope: string, root: RootManifest): Promise<void> {
    const records: HashRecords = new Map()
    for (const entry of root.entries) {
      if (entry.kind === 'file') records.set(entry.path, [entry.size as number, Math.round(entry.mtimeMs as number), entry.hash as string])
    }
    hashRecords.set(scope, records)
    try {
      await atomicWrite(hashIndexPath(scope), JSON.stringify({ version: HASH_INDEX_VERSION, files: Object.fromEntries(records) }))
    } catch {
      // The in-memory records still serve this process.
    }
  }

  async function persistManifest(manifest: CheckpointManifest): Promise<void> {
    await atomicWrite(join(storePath, 'manifests', `${manifest.id}.json`), JSON.stringify(manifest))
    const ids = await readRetained(storePath)
    ids.add(manifest.id)
    await writeRetained(storePath, ids, atomicWrite)
  }

  /** Persist blobs in parallel; every write settles before the first failure is reported. */
  async function persistBlobs(blobs: Map<string, Buffer>): Promise<void> {
    let failure: { error: unknown } | undefined
    await Promise.all([...blobs].map(([hash, content]) => io.run(async () => {
      if (failure !== undefined) return
      try {
        await ensureCheckpointBlob(storePath, hash, content)
        if (internals.afterBlobPersist !== undefined) await internals.afterBlobPersist(hash)
      } catch (error) {
        failure ??= { error }
      }
    })))
    if (failure !== undefined) throw failure.error
  }

  async function captureMapped(
    rootPairs: Array<{ manifestRoot: string; physicalRoot: string }>,
    options: Pick<CaptureOptions, 'branchId' | 'sessionId' | 'captureNodeModules' | 'previousManifest' | 'hashScope'> & {
      assetPolicy?: 'standard-v1' | 'standard-v2' | 'standard-v3' | 'legacy'
    },
  ): Promise<CheckpointManifest> {
    const assetPolicy = options.assetPolicy === 'legacy' ? undefined : options.assetPolicy ?? ASSET_POLICY
    const canonicalPairs = await Promise.all(rootPairs.map(async pair => ({
      manifestRoot: pair.manifestRoot,
      physicalRoot: await canonicalRoot(pair.physicalRoot, storePath, options.captureNodeModules),
    })))
    if (new Set(canonicalPairs.map(pair => pair.manifestRoot)).size !== canonicalPairs.length) throw new Error('capture roots must be unique')
    let previousManifest = options.previousManifest
    if (previousManifest !== undefined) {
      const retained = await readRetained(storePath)
      if (!retained.has(previousManifest.id)) previousManifest = undefined
      else {
        previousManifest = await getManifest(previousManifest.id)
        if (previousManifest.branchId !== options.branchId
          || previousManifest.sessionId !== options.sessionId
          || previousManifest.captureNodeModules !== (options.captureNodeModules ?? false)
          || previousManifest.assetPolicy !== assetPolicy) previousManifest = undefined
      }
    }
    const roots: RootManifest[] = []
    const blobs = new Map<string, Buffer>()
    // Only a single-root capture has paths that identify files unambiguously within a scope.
    const scope = canonicalPairs.length === 1 ? options.hashScope : undefined
    const hashIndex = scope === undefined ? undefined : hashIndexOver(await loadHashRecords(scope))
    for (const pair of canonicalPairs) {
      const previousRoot = previousManifest?.roots.find(root => root.root === pair.manifestRoot)
      const mappedPreviousManifest = previousRoot === undefined ? undefined : {
        ...previousManifest as CheckpointManifest,
        roots: [{ ...previousRoot, root: pair.physicalRoot }],
      }
      const accepted = await (internals.captureVerifiedRoot ?? captureVerifiedRoot)(
        pair.physicalRoot, options.captureNodeModules, captureRoot, undefined, mappedPreviousManifest, undefined,
        { limiter: io, ...hashIndex === undefined ? {} : { hashIndex }, ...assetPolicy === undefined ? {} : { assetPolicy } },
      )
      for (const [hash, content] of accepted.blobs) blobs.set(hash, content)
      roots.push({ ...accepted.manifest, root: pair.manifestRoot })
    }
    await persistBlobs(blobs)
    if (scope !== undefined) await saveHashRecords(scope, roots[0] as RootManifest)
    const manifest: CheckpointManifest = {
      id: randomUUID(), branchId: options.branchId, sessionId: options.sessionId,
      capturedAt: Date.now(), captureNodeModules: options.captureNodeModules ?? false,
      ...assetPolicy === undefined ? {} : { assetPolicy }, roots,
    }
    await persistManifest(manifest)
    return manifest
  }

  async function getManifest(manifestId: string): Promise<CheckpointManifest> {
    const retained = await readRetained(storePath)
    if (!retained.has(manifestId)) throw new Error(`checkpoint is not retained: ${manifestId}`)
    const manifest = JSON.parse(await readFile(join(storePath, 'manifests', `${manifestId}.json`), 'utf8')) as CheckpointManifest
    if (manifest.id !== manifestId) throw new Error(`checkpoint manifest id mismatch: ${manifestId}`)
    if (!Array.isArray(manifest.roots) || manifest.roots.length === 0 || typeof manifest.captureNodeModules !== 'boolean') throw new Error(`invalid checkpoint manifest: ${manifestId}`)
    const assetPolicy: unknown = manifest.assetPolicy
    if (assetPolicy !== undefined && assetPolicy !== 'standard-v1' && assetPolicy !== 'standard-v2' && assetPolicy !== ASSET_POLICY) {
      throw new Error(`unsupported checkpoint asset policy: ${manifestId}`)
    }
    for (const root of manifest.roots) {
      if (!isAbsolute(root.root) || !Array.isArray(root.entries) || typeof root.generation !== 'string') throw new Error(`invalid checkpoint roots: ${manifestId}`)
      entriesByPath(root.entries)
      for (const entry of root.entries) {
        if (typeof entry.executable !== 'boolean' || typeof entry.readonly !== 'boolean') throw new Error(`invalid checkpoint entry attributes: ${manifestId}`)
        if (entry.kind === 'file' && (
          typeof entry.hash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.hash)
          || !Number.isSafeInteger(entry.size) || (entry.size as number) < 0
        )) throw new Error(`invalid checkpoint file entry: ${manifestId}`)
        if (entry.kind === 'symlink' && typeof entry.target !== 'string') throw new Error(`invalid checkpoint symlink entry: ${manifestId}`)
        // Persisted JSON can contain an unknown kind despite the local TypeScript type.
        // oxlint-disable-next-line typescript/no-unnecessary-condition
        if (entry.kind !== 'file' && entry.kind !== 'dir' && entry.kind !== 'symlink') throw new Error(`invalid checkpoint entry kind: ${manifestId}`)
      }
      if (sha256(Buffer.from(JSON.stringify(root.entries))) !== root.generation) throw new Error(`checkpoint generation mismatch: ${manifestId}`)
    }
    return manifest
  }

  async function recoverJournals(): Promise<void> {
    for (const filename of await readdir(join(storePath, 'journal'))) {
      if (!filename.endsWith('.journal')) continue
      const path = join(storePath, 'journal', filename)
      const journal = JSON.parse(await readFile(path, 'utf8')) as RestoreJournal & { state: 'applying' | 'committed' }
      // Persisted journal data is untrusted despite the parsed value's declared type.
      // oxlint-disable-next-line typescript/no-unnecessary-condition
      if (journal.version !== 1 || !journal.rollbackManifestId || !journal.targetManifestId) {
        throw new Error(`invalid restore journal: ${filename}`)
      }
      if (journal.state === 'applying') {
        const rollback = await getManifest(journal.rollbackManifestId)
        const target = await getManifest(journal.targetManifestId)
        await cleanupRestoreTemps(target, journal.destinationRoots)
        await applyManifest(rollback, journal.destinationRoots, hash => readBlob(storePath, hash), target)
      }
      await rm(path, { force: true })
      const retained = await readRetained(storePath)
      retained.delete(journal.rollbackManifestId)
      await writeRetained(storePath, retained, atomicWrite)
    }
  }

  const store: CheckpointStore = {
    async capture(options) {
      if (options.roots.length === 0) throw new Error('capture requires at least one root')
      const roots = await Promise.all(options.roots.map(root => canonicalRoot(root, storePath, options.captureNodeModules)))
      await ensureStore()
      return await underLeases(roots, async () => {
        await recoverJournals()
        return await captureMapped(roots.map(root => ({ manifestRoot: root, physicalRoot: root })), options)
      })
    },
    async captureMapped(options: MappedCaptureOptions) {
      const manifestRoot = await canonicalRoot(options.manifestRoot, storePath, options.captureNodeModules)
      const sourceRoot = await canonicalRoot(options.sourceRoot, storePath, options.captureNodeModules)
      await ensureStore()
      return await underLeases([sourceRoot], async () => {
        await recoverJournals()
        return await captureMapped([{ manifestRoot, physicalRoot: sourceRoot }], options)
      })
    },
    async blob(hash) {
      if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('invalid checkpoint blob hash')
      await ensureStore()
      return await readBlob(storePath, hash)
    },
    async beginTurnCapture(options) {
      if (options.roots.length !== 1) throw new Error('turn capture requires exactly one root')
      const root = await canonicalRoot(options.roots[0] as string, storePath, options.captureNodeModules)
      await ensureStore()
      const acquire = internals.acquireMutationLease ?? acquireMutationLease
      const maintenance = await acquire(storePath, join(storePath, 'maintenance'), { sessionId: options.sessionId, branchId: options.branchId })
      let workspace: MutationLease | undefined
      try {
        workspace = await acquire(storePath, root, { sessionId: options.sessionId, branchId: options.branchId })
        await recoverJournals()
        const manifest = await captureMapped([{ manifestRoot: root, physicalRoot: root }], options)
        await maintenance.release()
        const heldWorkspace = workspace
        let released = false
        return {
          manifest,
          assertHealthy() {
            if (released) throw new Error('turn checkpoint lease was released')
            heldWorkspace.assertHealthy()
          },
          async release() {
            if (released) return
            released = true
            await heldWorkspace.release()
          },
        }
      } catch (error) {
        const releaseErrors: unknown[] = []
        if (workspace !== undefined) {
          try { await workspace.release() } catch (releaseError) { releaseErrors.push(releaseError) }
        }
        try { await maintenance.release() } catch (releaseError) { releaseErrors.push(releaseError) }
        if (releaseErrors.length > 0) throw new AggregateError([error, ...releaseErrors], 'turn capture failed and lease cleanup failed')
        throw error
      }
    },
    async seedHashIndex(options) {
      await ensureStore()
      const root = await canonicalRoot(options.root, storePath)
      const limiter = options.io ?? io
      const seeded = await captureRoot(root, false, undefined, undefined, undefined, {
        limiter,
        assetPolicy: ASSET_POLICY,
        hashIndex: hashIndexOver(await loadHashRecords(options.hashScope)),
        sink: (hash, bytes) => limiter.run(() => ensureCheckpointBlob(storePath, hash, bytes)),
      })
      await saveHashRecords(options.hashScope, seeded.manifest)
    },
    async restore(manifestId: string, options: RestoreOptions) {
      await ensureStore()
      const targetBeforeLock = await getManifest(manifestId)
      const destinations = mapDestinations(targetBeforeLock.roots.map(root => root.root), options.destinationRoots)
      return await underLeases(Object.values(destinations), async () => {
        await recoverJournals()
        const target = await getManifest(manifestId)
        const expected = options.expectedManifestId === undefined
          ? {
            id: 'empty-destination', branchId: target.branchId, sessionId: target.sessionId, capturedAt: 0,
            captureNodeModules: target.captureNodeModules,
            ...target.assetPolicy === undefined ? {} : { assetPolicy: target.assetPolicy },
            roots: target.roots.map(root => ({ root: root.root, entries: [], generation: sha256(Buffer.from('[]')) })),
          } satisfies CheckpointManifest
          : await getManifest(options.expectedManifestId)
        if (expected.captureNodeModules !== target.captureNodeModules) throw new Error('expected and target checkpoints use different node_modules capture policies')
        if (expected.assetPolicy !== target.assetPolicy) throw new Error('expected and target checkpoints use different asset capture policies')
        if (expected.roots.map(root => root.root).sort().join('\0') !== target.roots.map(root => root.root).sort().join('\0')) throw new Error('expected and target checkpoints must cover the same roots')
        const physicalRoots = target.roots.map(root => destinations[root.root] as string)
        for (const root of physicalRoots) {
          await mkdir(root, { recursive: true, mode: OWNER_MODE })
          if ((await lstat(root)).isSymbolicLink()) throw new Error(`restore root must not be a symlink: ${root}`)
          await canonicalRoot(root, storePath, target.captureNodeModules)
        }
        const actualByRoot = new Map<string, CapturedRoot>()
        for (const root of target.roots) {
          const physicalRoot = destinations[root.root] as string
          const actual = await captureRoot(physicalRoot, expected.captureNodeModules, undefined, undefined, undefined, {
            limiter: io, ...expected.assetPolicy === undefined ? {} : { assetPolicy: expected.assetPolicy },
          })
          actualByRoot.set(physicalRoot, actual)
        }
        const conflicts = await compareRoots(expected, actualByRoot, destinations)
        if (conflicts.length > 0) return { restored: [], conflicts }
        const rollback = await captureMapped(target.roots.map(root => ({
          manifestRoot: root.root, physicalRoot: destinations[root.root] as string,
        })), {
          branchId: target.branchId, sessionId: target.sessionId,
          captureNodeModules: target.captureNodeModules,
          assetPolicy: target.assetPolicy ?? 'legacy',
        })
        const journalId = randomUUID()
        const journalPath = join(storePath, 'journal', `${journalId}.journal`)
        const journal: RestoreJournal & { state: 'applying' | 'committed' } = {
          version: 1,
          targetManifestId: target.id,
          rollbackManifestId: rollback.id,
          destinationRoots: destinations,
          state: 'applying',
        }
        await atomicWrite(journalPath, JSON.stringify(journal))
        const restored = await withRestoreRollback(async () => {
          const applied = await (internals.applyManifest ?? applyManifest)(
            target, destinations, hash => readBlob(storePath, hash), rollback,
          )
          journal.state = 'committed'
          await atomicWrite(journalPath, JSON.stringify(journal))
          await rm(journalPath, { force: true })
          return applied
        }, async () => {
          journal.state = 'applying'
          await atomicWrite(journalPath, JSON.stringify(journal))
          await cleanupRestoreTemps(target, destinations)
          await applyManifest(rollback, destinations, hash => readBlob(storePath, hash), target)
          await rm(journalPath, { force: true })
        })
        const retained = await readRetained(storePath)
        retained.delete(rollback.id)
        await writeRetained(storePath, retained, atomicWrite)
        return { restored, conflicts: [] }
      })
    },
    async get(manifestId) {
      await ensureStore()
      return await underLeases([], async () => await getManifest(manifestId))
    },
    async list(branchId) {
      await ensureStore()
      return await underLeases([], async () => {
        const retained = await readRetained(storePath)
        const manifests = await Promise.all([...retained].map(async id => JSON.parse(await readFile(join(storePath, 'manifests', `${id}.json`), 'utf8')) as CheckpointManifest))
        return manifests.filter(manifest => manifest.branchId === branchId)
          .sort((a, b) => a.capturedAt - b.capturedAt || a.id.localeCompare(b.id))
      })
    },
    async release(manifestId) {
      await ensureStore()
      await underLeases([], async () => {
        await recoverJournals()
        const retained = await readRetained(storePath)
        retained.delete(manifestId)
        await writeRetained(storePath, retained, atomicWrite)
      })
    },
    async gc() {
      await ensureStore()
      return await underLeases([], async () => {
        await recoverJournals()
        return await collectGarbage(storePath, await readRetained(storePath))
      })
    },
    async usage() {
      await ensureStore()
      return await underLeases([], async () => await measureCheckpointUsage(storePath))
    },
  }
  return withCheckpointPerformanceLog(store, config.performanceLogPath)
}
