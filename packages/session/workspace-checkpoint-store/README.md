---
description: "Capture, retain, restore, and collect local workspace checkpoints for TraceAgent session branches."
kind: "package-reference"
---

# @eddym06/traceagent-workspace-checkpoint-store

## Summary

This package stores complete local workspace snapshots as SHA-256-addressed file blobs and path manifests. Callers capture declared roots, restore a retained checkpoint after checking the expected current state, and release manifests for later garbage collection. It never changes Git history or the staging index. The store must live outside every captured workspace root.

## Table of Contents

- [Use](#use)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use

Create the store with an absolute private path, then call `capture`, `restore`, `get`, `list`, `release`, or `gc`. Captures exclude `node_modules` by default and fail on special files or a workspace that changes during verification. Pass `previousManifest` to `capture` to reuse hashes where file size and modification time match; all other files are read and hashed. Verification then re-examines every recorded entry by path (without listing the tree again), compares each directory modification time, and reads again only the files that were read. File reads, directory listings, and blob writes run through the optional `io` limiter, or a fixed 32-wide bound without one, so a large workspace does not exhaust file descriptors. Modification time is an optimization hint, not part of restore conflict identity. Restore compares the current workspace with the supplied expected manifest and returns conflicts without applying changes. If no expected manifest is supplied, the destination must have no files included by the checkpoint policy.

New manifests carry the `standard-v3` asset policy, which excludes regular files larger than 32 MiB, `.venv`, `venv`, `__pycache__` and files ending in `.pt`, `.pth`, `.safetensors`, `.gguf`, `.ckpt`, `.trama`, `.onnx`, `.npy`, `.npz`, `.pkl`, `.pickle`, or `.parquet` (case-insensitive). Restore preserves those paths, including when removing a managed parent directory. Older manifests without a marker or with `standard-v1` or `standard-v2` retain their original policy. A restore requires the target and expected manifests to use the same policy.

### Hash index

Pass `hashScope` (one value per logical workspace) to `capture` or `beginTurnCapture` and the store keeps, per scope, the hash of every file it captured, keyed by path, size, and modification time rounded to a millisecond. A later capture under the same scope, including one of a different physical root such as another branch view, reuses a recorded hash when the identity matches and the blob is still stored, and reads only the files that changed. Presence is judged from one listing per blob prefix directory, since blobs are written whole. `seedHashIndex({ root, hashScope, io })` fills the index ahead of time without taking any lease or recording a checkpoint, so it can run in the background without delaying a turn's capture; it uses the `io` it is given instead of the store's. A recorded hash is a hint: a file rewritten with the same size and modification time reports its earlier content.

```ts
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'

const store = await createCheckpointStore({ storePath: '/private/traceagent/checkpoints' })
const checkpoint = await store.capture({ roots: ['/workspace'], branchId: 'branch-id', sessionId: 'session-id' })
```

## Model Experience

None, as the package stores files on the local filesystem and never calls a model.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- This package is a storage primitive; branch isolation and turn integration are separate phases.
- Process-start identity probing supports Windows PowerShell, Linux `/proc`, and macOS `ps`; other hosts fail closed until a reliable probe is implemented.
- Restore applies files sequentially under a recovery journal; consumers must stop all managed writers for the affected roots first.
- Checkpoint data can contain secrets from the workspace and should be stored in a user-private data directory.
- The hash index is rewritten whole after each scoped capture, so its size and write cost grow with the file count of the workspace.
- A seeded blob that no retained manifest references is eligible for garbage collection; the index then misses it and the next capture reads the file again.

### Dev Note

No companion is published because the manifests, journals and leases are asserted directly by this package's specs against real files and processes.

The store separates content-addressed blobs from retained manifests, so releasing a manifest makes its unreferenced blobs eligible for garbage collection.
