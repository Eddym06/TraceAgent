---
description: "Create, restore, resolve, and remove isolated workspace directories for TraceAgent session branches."
kind: "package-reference"
---

# @eddym06/traceagent-workspace-branch-view

## Summary

Each branch gets a physical workspace under `viewsRoot/<branchId>/workspace`, while session metadata keeps the original logical root. A new view either copies the current workspace or restores a retained checkpoint into an empty directory. The registry is durable across process restarts. Workspace file, Git, filesystem-tool, and shell-tool consumers resolve to the physical root when the host provides this registry.

## Table of Contents

- [Use](#use)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Measurement](#measurement)
- [Dev Note](#dev-note)

## Use

Create the registry with an absolute `viewsRoot` under TraceAgent's data directory and a checkpoint store. Call `create`, `get`, and `drop` with opaque branch IDs. Initial copies exclude `.git`, `.hg`, `.svn`, and `node_modules`; checkpoint-backed views use the checkpoint store's capture policy. `drop` removes the physical view, releases that branch's retained manifests, and runs blob garbage collection. `scanAndDropOrphans` removes views only when the host confirms that their owning persisted session no longer exists.

## Model Experience

None. The package manages local directories and does not call a model.

## Known Limitations and Deferred Work

- The host composition must create and provide the registry; branch creation is connected to session resubmission in a later phase.
- Initial copy assumes the source workspace is idle for its duration.
- Symlink creation follows the host OS rules; Windows may require link privileges.
- Permanent session deletion is not exposed by the session store yet. Hosts must not interpret unloading or archiving a session as deletion; startup orphan cleanup checks the durable persistence index so unloaded sessions keep their views.

## Measurement

`node scripts/benchmark-branch-view.mjs` creates two views of a 500-file workspace and writes different content to the same path in each view. On Windows with Node v24.21.0, creating the first view took 450.47 ms. The first branch read `A`, the second read `B`, and the original workspace retained its seed content.

## Dev Note

The registry maps branch IDs to physical roots while preserving each Session's logical workspace path.
