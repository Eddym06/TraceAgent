export { createCheckpointStore } from './store.ts'
export { diffManifests, countChangedLines, type CheckpointDiffEntry, type CheckpointDiffValue } from './diff.ts'
export { CheckpointInstabilityError, LeaseUnsupportedError } from './types.ts'
export type { CheckpointUsage } from './usage.ts'
export type { CheckpointOperation, PerformanceEntry } from './performance.ts'
export type {
  CaptureOptions,
  CheckpointManifest,
  CheckpointStore,
  CheckpointStoreConfig,
  ConflictEntry,
  IoLimiter,
  ManifestEntry,
  MappedCaptureOptions,
  RestoreOptions,
  RestoreResult,
  RootManifest,
  TurnCheckpoint,
} from './types.ts'
