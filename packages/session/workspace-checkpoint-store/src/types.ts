/** Public contracts for local workspace checkpoints. */
export interface CheckpointStoreConfig {
  /** Absolute directory for private checkpoint data, outside all captured roots. */
  storePath: string
  /** Optional private JSONL file for local operation timing. */
  performanceLogPath?: string
}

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
}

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

export interface RootManifest {
  root: string
  entries: ManifestEntry[]
  generation: string
}

export interface CheckpointManifest {
  id: string
  branchId: string
  sessionId: string
  capturedAt: number
  captureNodeModules: boolean
  roots: RootManifest[]
}

export interface ConflictEntry {
  path: string
  expected: string
  found: string
}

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
  usage(): Promise<{ blobs: number; manifests: number; bytesTotal: number }>
}

export class CheckpointInstabilityError extends Error {
  readonly root: string

  constructor(root: string) {
    super(`workspace changed while capturing: ${root}`)
    this.name = 'CheckpointInstabilityError'
    this.root = root
  }
}

export class LeaseUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LeaseUnsupportedError'
  }
}
