---
description: "Create, restore, resolve, and remove isolated workspace directories for TraceAgent session branches."
kind: "package-reference"
---

# @eddym06/traceagent-workspace-branch-view

## Summary

Each branch gets a physical workspace under `viewsRoot/<branchId>/workspace`, while session metadata keeps the original logical root. A new view either copies the current workspace or restores a retained checkpoint into an empty directory; a copy claims a prepared standby copy of the workspace when one exists. The registry is durable across process restarts. Workspace file, Git, filesystem-tool, and shell-tool consumers resolve to the physical root when the host provides this registry.

## Table of Contents

- [Use](#use)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Measurement](#measurement)
- [Dev Note](#dev-note)

## Use

Create the registry with an absolute `viewsRoot` under TraceAgent's data directory and a checkpoint store. Call `create`, `get`, and `drop` with opaque branch IDs. Initial copies exclude `.git`, `.hg`, `.svn`, and `node_modules`; checkpoint-backed views use the checkpoint store's capture policy. A copy scans the tree first, so an unsupported entry fails before anything is written, then creates directories and copies files in parallel through the optional `io` limiter (one operation at a time without it). Permission bits come from the file copy; modification time comes from it on Windows and is set explicitly on other platforms, because later checkpoints recognise unchanged files by it. `drop` removes the physical view, releases that branch's retained manifests, and runs blob garbage collection. `scanAndDropOrphans` removes views only when the host confirms that their owning persisted session no longer exists, and ignores directories whose names start with a dot, which belong to the registry itself.

Copy and size measurement also exclude regular files larger than 32 MiB, `.venv`, `venv`, `__pycache__`, and the model or dataset extensions `.pt`, `.pth`, `.safetensors`, `.gguf`, `.ckpt`, `.trama`, `.onnx`, `.npy`, `.npz`, `.pkl`, `.pickle`, and `.parquet`. The excluded files are unavailable inside an isolated view. A sync refuses to remove a directory containing excluded assets in an older spare; callers must keep writers quiescent during sync.

`hasExcludedAssets` detects excluded assets that later appear in a view, allowing the turn policy to reject a rewind that cannot include them.

### Standby copies

Configure `spares` (`max` copies, each at most `maxBytes`, in `spares.root` or `viewsRoot/.spares`) and call `prepareSpares` while the machine is idle. It copies a recently used workspace into a standby slot, or brings an existing slot up to date by recopying only files whose size, modification time, or mode changed and removing what vanished. `create` then claims the slot with one `rename` and applies the same delta, so a new view costs a scan of the workspace plus its changes instead of a full copy. A claim that cannot complete falls back to a full copy, and two sessions claiming at once each get a correct view. The registry remembers the most recently used workspace roots (`max` of them) so `prepareSpares()` without arguments knows what to prepare; slots beyond `max`, oldest refresh first, are removed. A workspace larger than `maxBytes` gets no slot. Preparation uses `backgroundIo` when given, so a host can run it at lower priority than the copies sessions wait for. A cancelled preparation sets its partial copy aside and the next preparation deletes it, so stopping never waits on a recursive delete.

`copyWorkspaceTree` takes an `exclude` callback for a caller that leaves out more than these names, such as caches or settings files.

`measureWorkspace(root, { maxBytes, maxFiles })` measures what a copy would cover, with the copy's own exclusions, and stops at the first limit passed, so a huge tree is judged in a moment.

## Measurement

`node scripts/benchmark-branch-view.mjs` creates two views of a 500-file workspace and writes different content to the same path in each view. On Windows with Node v24.21.0, creating the first view took 450.47 ms. The first branch read `A`, the second read `B`, and the original workspace retained its seed content.

## Model Experience

None, as the package manages local directories and never calls a model.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- The host composition must create and provide the registry; branch creation is connected to session resubmission in a later phase.
- Initial copy assumes the source workspace is idle for its duration.
- A standby copy costs as much disk as the workspace it copies (without `node_modules` and VCS metadata) and is not kept in sync between preparations; a claim applies the delta at that moment.
- A standby claim trusts a file's size, modification time, and mode to detect changes, so a file rewritten with identical size and timestamp is not recopied.
- Symlink creation follows the host OS rules; Windows may require link privileges.
- Permanent session deletion is not exposed by the session store yet. Hosts must not interpret unloading or archiving a session as deletion; startup orphan cleanup checks the durable persistence index so unloaded sessions keep their views.

### Dev Note

No companion is published because the registry's mapping, copy and claim results are asserted directly by this package's specs against real directories.

The registry maps branch IDs to physical roots while preserving each Session's logical workspace path.
