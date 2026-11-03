# Agent Note: Workspace checkpoint store

Status: implemented

## Problem

Editing and resubmitting an earlier chat turn needs a recoverable copy of the workspace state from before that turn. Git cannot be assumed available and must not be changed to provide this behavior.

## Decision

`@eddym06/traceagent-workspace-checkpoint-store` stores SHA-256 content blobs and validated JSON manifests under a caller-supplied absolute path. It exposes capture, restore, get, list, release, and garbage collection. Captures read and hash new files and files whose size or modification time changed; callers can provide the prior retained manifest to reuse hashes for unchanged files. The verification pass re-reads only files read by the capture pass while checking the full path and metadata inventory. Captures retry unstable trees up to two times, never follow symlinks, and reject special files. `.git`, `.hg`, `.svn`, and `node_modules` are excluded by default; `node_modules` can be included explicitly. Restore checks the expected generation under a cross-process mutation lease, reports conflicts without mutation, writes through sibling temp files, and keeps an on-disk journal and rollback manifest until the restore commits. It accepts a logical-to-physical destination map for later branch views.

Checkpoint retention is explicit: manifests stay retained until a caller releases them. Archiving a branch does not release its checkpoints; permanent branch deletion releases them and lets `gc()` remove unreferenced blobs. This phase supplies the store primitives; branch lifecycle wiring follows in later phases.

The lease uses atomic hard links, owner records, five-second heartbeats, a recovery lock, and process-start identity checks. Windows uses PowerShell, Linux reads `/proc`, and macOS uses `ps`; unsupported or ambiguous cases fail closed. The store is outside the workspace, uses owner-only modes where supported, and does not write to Git refs or the index.

## Consequences

Undo, keep and branch land on content-addressed blobs plus retained manifests, so a restore can prove it applies to the generation the user reviewed and can roll back through a journal. Unchanged trees cost a scan and a metadata comparison instead of a full re-read. Retention is explicit, so a caller that never releases a manifest keeps its blobs alive, and blob reference checking and file counting grow with the workspace.

## Alternatives considered

**Git stash or hidden commits.** These modify user-visible Git state and do not work for non-Git workspaces.

**Copy a complete directory per checkpoint.** This duplicates unchanged bytes. Content-addressed blobs share identical file contents across retained manifests.

**Include dependencies in every capture by default.** A 50,000-file test took 265.72 seconds for the first included capture and 63.66 seconds for an unchanged recapture. The default excludes `node_modules`; explicit inclusion remains available for callers that need it.

## Measurements

Windows, Node v24.21.0, 1,000 real repository files (6,885,307 logical bytes):

- Capture: 25,181.53 ms cold, then 1,496.08 ms and 1,913.22 ms; mean 9,530.28 ms.
- Restore: 5,038.57 ms with zero conflicts.
- Store size after three unchanged captures: 7,502,187 bytes.

Windows, Node v24.21.0, 50,000 synthetic `node_modules` files (2,877,780 logical bytes):

- Default excluded: 607.32 ms, zero captured entries.
- Explicitly included: 265,715.85 ms, 50,101 entries.
- Explicitly included, unchanged recapture: 63,664.70 ms.
- Store after three captures: 20,997,079 bytes.

The original full-hash capture and restore exceeded the 500 ms target for 1,000 files. The incremental follow-up below meets a tighter 200 ms target when files are unchanged or ten files change; a cold full capture still requires reading and hashing every included file.

Follow-up on 2026-09-28 with the checked-in production-store benchmark script:

- Default excluded: 478.93 ms, zero captured entries.
- Explicitly included: 239,309.47 ms for the first capture and 37,211.29 ms for an unchanged repeat.
- Store after three captures: 20,997,073 bytes.

This is another Windows Node v24.21.0 sample with 50,000 synthetic files. It confirms the original result and the default exclusion policy; a real installed dependency tree is still needed to characterize realistic file sizes and metadata.

The final path-policy audit aligns capture and restore with the written contract: only a real `node_modules` directory and its descendants are excluded by default. A regular file or symlink bearing that name is retained as a manifest entry; restore manipulates the link itself and never writes through its target. `capture.ts` and `restore.ts` both pass their 100-percent per-file coverage gates after this change.

## Incremental capture follow-up (2026-09-28)

`capture()` accepts an optional `previousManifest`. Files with the same relative path, size, and `mtimeMs` reuse the previous SHA-256 without reading the file. New or metadata-changed files are read and hashed; the verification pass re-reads only those files while still walking entries and metadata to detect additions, removals, and mid-capture metadata changes. Modification time is persisted as a hash-reuse hint but excluded from restore and merge content identity.

Windows Node v24.21.0, three runs per case over a temporary copy of 1,000 tracked repository source files:

- No changes: 80.01 ms median (80.01, 83.68, 65.26 ms).
- Ten changed files: 139.40 ms median (125.83, 139.40, 156.57 ms).

Both medians meet the 200 ms target. The benchmark script is `scripts/benchmark-incremental-workspace-capture.mjs`; source files are copied to a temporary workspace and the script removes its scratch data afterward.

## Testing

TypeScript package build passed. The five test files passed 51 tests with 100% statements (671/671), branches (378/378), functions (112/112), and lines (542/542) on Windows. Coverage includes interrupted restore recovery, rollback, hostile manifests and paths, symlink and excluded-directory safety, malformed journals, lease errors, blob corruption, and garbage collection. An import scan confirmed package source imports only `node:*` and package-local modules.

## Known limitations and deferred work

- This package is a storage primitive; branch views, turn metadata, resubmission wiring, and merge are later phases.
- Cold full captures remain slower than the per-turn target because every included byte must be hashed. Subsequent captures meet the target when file metadata remains reliable and the prior manifest is retained.
- The caller must keep all workspace writers idle while restoring; lease consumers must hold it for the full writer lifetime.
- Checkpoint data can include secrets and belongs in a user-private data directory.
