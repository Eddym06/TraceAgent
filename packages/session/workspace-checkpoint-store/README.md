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

Create the store with an absolute private path, then call `capture`, `restore`, `get`, `list`, `release`, or `gc`. Captures exclude `node_modules` by default and fail on special files or a workspace that changes during verification. Pass `previousManifest` to `capture` to reuse hashes where file size and modification time match; all other files are read and hashed, then only those read files are content-verified on the second pass. Modification time is an optimization hint, not part of restore conflict identity. Restore compares the current workspace with the supplied expected manifest and returns conflicts without applying changes. If no expected manifest is supplied, the destination must have no files included by the checkpoint policy.

```ts
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'

const store = await createCheckpointStore({ storePath: '/private/traceagent/checkpoints' })
const checkpoint = await store.capture({ roots: ['/workspace'], branchId: 'branch-id', sessionId: 'session-id' })
```

## Model Experience

None. The package provides local filesystem storage and does not call a model.

## Known Limitations and Deferred Work

- This package is a storage primitive; branch isolation and turn integration are separate phases.
- Process-start identity probing supports Windows PowerShell, Linux `/proc`, and macOS `ps`; other hosts fail closed until a reliable probe is implemented.
- Restore applies files sequentially under a recovery journal; consumers must stop all managed writers for the affected roots first.
- Checkpoint data can contain secrets from the workspace and should be stored in a user-private data directory.

## Dev Note

The store separates content-addressed blobs from retained manifests, so releasing a manifest makes its unreferenced blobs eligible for garbage collection.
