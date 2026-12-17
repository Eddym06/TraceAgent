---
description: "The filesystem package group: the ctx.fs provider contract, local and sandbox-enforcing backends, the read-before-edit policy plugin, and model-facing file, search, structural search and rewrite, and atomic multi-file edit tools."
kind: "package-group"
---

# packages/fs

English | [中文](README.zh.md)

## Summary

The `fs/` group gives agents durable, policy-governed access to files: the `ctx.fs` service contract in `fs/`, the host-filesystem and sandbox-enforcing backends in `fs-local/` and `fs-sandbox/`, the read-before-edit policy in `fs-observation-policy/`, and the model-facing tools in `tool-fs/` (`read`, `read_image`, `write`, `edit`), `tool-fs-search/` (`glob`, `grep`), `tool-ast-grep` (structural search and rewrite), `tool-multi-file-edit` (atomic literal edits and the `patch` multi-operation editor), and `tool-codemod` (previewed rewrites across files). A deployment mounts one backend, loads the policy for freshness-guarded mutations, and registers the tool packages the model should see; backends swap without touching the tools or the policy. File I/O takes no timeout by design.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Eight packages plus the remote sibling `fs-e2b` play the filesystem roles; the subsystem reference owns the exhaustive contracts and the error taxonomy.

| Package | Role | ctx key |
|---|---|---|
| [`fs/`](fs/README.md) | `ctx.fs` service contract: execution-world paths, bounded text I/O, and atomic mutations with an optional version guard | `ctx.fs` |
| [`fs-local/`](fs-local/README.md) | Host-filesystem backend: reads, writes, and edits real files on the local machine | registers on `ctx.fs` |
| [`fs-sandbox/`](fs-sandbox/README.md) | Sandbox-enforcing backend: fences writes and edits by the per-call sandbox mode while reads pass through | registers on `ctx.fs` |
| [`e2b/fs-e2b`](../e2b/fs-e2b/README.md) | E2B-backed backend: file state lives in the remote execution world shared with the E2B subprocess provider | registers on `ctx.fs` |
| [`fs-observation-policy/`](fs-observation-policy/README.md) | Read-before-edit policy: records observed presence or absence and guards write/edit through the `fs/*` events | `fs/*` listeners |
| [`tool-fs/`](tool-fs/README.md) | Model-facing `read`, `read_image`, `write`, `edit`, `replace_lines`, and `delete` tools plus their executor | registers on `ctx.tools` |
| [`tool-fs-search/`](tool-fs-search/README.md) | Model-facing `glob` and `grep` discovery tools backed by the packaged ripgrep binary | registers on `ctx.tools` |
| [`tool-ast-grep/`](tool-ast-grep/README.md) | Model-facing structural `ast_search` and transactional `ast_replace` backed by the packaged ast-grep binary | registers on `ctx.tools` |
| [`tool-str-replace-editor/`](tool-str-replace-editor/README.md) | Standalone `str_replace_editor` tool: `view`, `create`, `str_replace`, and `insert` over `ctx.fs` | registers on `ctx.tools` |
| [`tool-multi-file-edit/`](tool-multi-file-edit/README.md) | Atomic `multi_file_edit` for literal replacements across files, and `patch` for several edits, declaration edits, and diffs in one call | registers on `ctx.tools` |
| [`tool-codemod/`](tool-codemod/README.md) | `codemod` previews a sequence of ast-grep and regex rewrites across many files, then applies exactly that preview in one transaction | registers on `ctx.tools` |
| [`tool-scout/`](tool-scout/README.md) | Model-facing `scout`: a one-call map of the workspace kept for the session | registers on `ctx.tools` |
| [`tool-api-lookup/`](tool-api-lookup/README.md) | Model-facing `api_lookup`: the installed version and exported signatures of a Node or Python package | registers on `ctx.tools` |
| [`tool-migrate-check/`](tool-migrate-check/README.md) | Model-facing `migrate_check`: the breaking notes of a dependency upgrade and the code that uses the names they mention | registers on `ctx.tools` |
| [`tool-snapshot-review/`](tool-snapshot-review/README.md) | Model-facing `snapshot_review`: failed visual snapshots compared pixel by pixel and split into expected changes, odd ones, and rendering noise | registers on `ctx.tools` |
| [`tool-data-peek/`](tool-data-peek/README.md) | Model-facing `data_peek`: the structure of a JSON, JSON Lines, YAML, CSV, or SQLite file (keys and types, row counts, sample rows) without reading it whole | registers on `ctx.tools` |
| [`tool-trace-resolve/`](tool-trace-resolve/README.md) | Model-facing `trace_resolve`: a stack trace mapped back to the source through source maps, with the code around each frame | registers on `ctx.tools` |
| [`tool-present/`](tool-present/README.md) | Explicit immutable snapshots of delivered files | registers on `ctx.tools` |

The policy is a plugin, not a service the tools inject: removing it leaves the bare provider's unconditional mutation behavior instead of breaking the tools. The mode fence in `fs-sandbox` and the read-before-edit gate compose. `tool-fs-search` deliberately does not extend the provider contract — search is a process-backed ripgrep workflow, so filesystem backends stay free of a universal search API.

-----

<a id="related-documentation"></a>
## Related documentation

Start with the subsystem reference for the shared vocabulary and error taxonomy, then the decisions that shaped the family.

- [Filesystem subsystem](../../docs/subsystems/filesystem.md) — targets, outcomes, guards, policy events, and the error taxonomy.
- [Cross-family fs sandbox decision](../../.agents/notes/implemented/feature/2026-07-14-cross-family-fs-sandbox.md) — the shared sandbox mode fence over the filesystem seam.
- [Portable execution world consumers decision](../../.agents/notes/implemented/architecture/2026-07-28-portable-execution-world-consumers.md) — why the E2B backend shares the remote execution world.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
