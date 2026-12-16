/** Public contracts for local workspace checkpoints. */

/**
 * Bounded-concurrency seam for filesystem work. An implementation decides how
 * many tasks run at once and may change that number while tasks are queued.
 */
export interface IoLimiter {
  /**
   * Run one task once the limiter grants a slot.
   * @param task - the filesystem work to run.
   * @returns the task's result; rejects with the task's error.
   */
  run<T>(task: () => Promise<T>): Promise<T>
}

/** Settings for the checkpoint store. */
export interface CheckpointStoreConfig {
  /** Absolute directory for private checkpoint data, outside all captured roots. */
  storePath: string
  /** Optional private JSONL file for local operation timing. */
  performanceLogPath?: string
  /** Limiter for the store's file scans and blob writes; omitted bounds them at a fixed width. */
  io?: IoLimiter
}

/** Options for capturing a checkpoint. */
export interface CaptureOptions {
  /** Absolute roots whose complete file state is captured. */
  roots: string[]
  /** Opaque owner identifiers persisted with the checkpoint. */
  branchId: string
  sessionId: string
  /** Include node_modules directories. Defaults to false. */
  captureNodeModules?: boolean
  /** Previous snapshot used to reuse hashes for files whose mtime and size are unchanged. */
  previousManifest?: CheckpointManifest
  /**
   * Names a workspace whose earlier captures may seed this one: a file with the
   * same path, size, and modification time under the same scope reuses its
   * recorded hash instead of being read. Use one value per logical workspace.
   */
  hashScope?: string
}

/** Capture a staging root under the identity of its intended destination. */
export interface MappedCaptureOptions {
  sourceRoot: string
  manifestRoot: string
  branchId: string
  sessionId: string
  captureNodeModules?: boolean
  /** Previous snapshot used to reuse hashes for files whose mtime and size are unchanged. */
  previousManifest?: CheckpointManifest
  /** See {@link CaptureOptions.hashScope}. */
  hashScope?: string
}

/** One file in a checkpoint manifest. */
export interface ManifestEntry {
  path: string
  kind: 'file' | 'dir' | 'symlink'
  hash?: string
  size?: number
  /** Filesystem modification time in milliseconds, used only as an incremental hash hint. */
  mtimeMs?: number
  target?: string
  executable: boolean
  readonly: boolean
}

/** The files of one root in a checkpoint. */
export interface RootManifest {
  root: string
  entries: ManifestEntry[]
  generation: string
}

/** Everything a checkpoint holds: its roots and their files. */
export interface CheckpointManifest {
  id: string
  branchId: string
  sessionId: string
  capturedAt: number
  captureNodeModules: boolean
  /** Absent in legacy manifests, which retain their original capture policy. */
  assetPolicy?: 'standard-v1' | 'standard-v2' | 'standard-v3'
  roots: RootManifest[]
}

/** A file that changed on disk since the checkpoint a restore starts from. */
export interface ConflictEntry {
  path: string
  expected: string
  found: string
}

/** What a restore changed and any conflicts it found. */
export interface RestoreResult {
  restored: string[]
  conflicts: ConflictEntry[]
}

/** A turn baseline whose workspace mutation lease remains held until release. */
export interface TurnCheckpoint {
  manifest: CheckpointManifest
  assertHealthy(): void
  release(): Promise<void>
}

/** Destination mapping enables restoring a logical-root snapshot into a branch view. */
export interface RestoreOptions {
  /** Current branch head. Omit only when every destination root must be empty. */
  expectedManifestId?: string
  /** Maps checkpoint root paths to physical roots. Omitted roots restore in place. */
  destinationRoots?: Record<string, string>
}

/** Captures, restores, compares and cleans up workspace checkpoints. */
export interface CheckpointStore {
  capture(options: CaptureOptions): Promise<CheckpointManifest>
  captureMapped(options: MappedCaptureOptions): Promise<CheckpointManifest>
  blob(hash: string): Promise<Buffer>
  /** Capture one root and keep its mutation lease until the caller releases it. */
  beginTurnCapture(options: CaptureOptions): Promise<TurnCheckpoint>
  restore(manifestId: string, options: RestoreOptions): Promise<RestoreResult>
  get(manifestId: string): Promise<CheckpointManifest>
  list(branchId: string): Promise<CheckpointManifest[]>
  release(manifestId: string): Promise<void>
  gc(): Promise<{ blobsRemoved: number; bytesFreed: number }>
  /**
   * Hash a workspace ahead of time so later captures under the same `hashScope`
   * skip reading unchanged files. Holds no lease and records no checkpoint, so
   * it never delays a turn; an interrupted or failed run only costs later reads.
   */
  seedHashIndex(options: { root: string; hashScope: string; io?: IoLimiter }): Promise<void>
  usage(): Promise<{ blobs: number; manifests: number; bytesTotal: number }>
}

/** Thrown when a root keeps changing while it is captured. */
export class CheckpointInstabilityError extends Error {
  /** The root that kept changing. */
  readonly root: string

  constructor(root: string) {
    super(`workspace changed while capturing: ${root}`)
    this.name = 'CheckpointInstabilityError'
    this.root = root
  }
}

/** Thrown when the file system cannot hold a mutation lease. */
export class LeaseUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LeaseUnsupportedError'
  }
}
