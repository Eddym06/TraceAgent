---
description: "The model-facing read, read_image, write, edit, replace_lines, and delete tools for users and maintainers composing or debugging filesystem access for agents."
kind: "package-reference"
---

# @eddym06/traceagent-tool-fs

English | [Español](README.es.md) | [中文](README.zh.md)

## Summary

Use `ta-tool-fs` to let a model read UTF-8 files with line numbers, read supported images, create or atomically replace files, apply literal edits, replace or delete line ranges, and delete files. Results are capped, and failures provide stable error codes and recovery instructions. Add `ta-fs-observation-policy` when mutations must follow a successful read; without it, they remain atomic but unconditional. Image reads require durable attachment storage and an image-capable routed model. Choose the sibling discovery package for glob or grep searches.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the tools after a `ctx.fs` backend and, for read-before-mutate behavior, the policy plugin. The model then gets line-numbered reads, atomic writes, edits, line-range replacements, file deletion, and — with an attachment store mounted — image reads; every result is capped, and failures carry stable codes with recovery instructions.

### Minimal composition

A backend, the policy plugin, then the tools; the attachment store is optional and enables `read_image`.

```yaml
- name: '@eddym06/traceagent-fs-local'
- name: '@eddym06/traceagent-fs-observation-policy'
- name: '@eddym06/traceagent-tool-fs'
```

The policy plugin is optional: without it the tools run against the bare provider (unconditional write, overwrite, edit, line replacement, and deletion with no observed-state). A deployment that loads these tools is expected to also load it, so the behavior is read-before-mutate. `read_image` registers only while a durable `ctx.attachments` service is mounted; execution additionally refuses on a route whose exact model does not declare image input, so a text route's durable history stays free of image blocks.

### The tools

| Tool | Arguments | Behavior |
|---|---|---|
| `read` | `file_path`, `offset?`, `limit?`, `symbol?`, `fresh?` | Line-numbered UTF-8 content with a pagination footer; `offset` is 1-based and `limit` defaults to and caps at the configured `readLimit`. `symbol` reads one declaration through the optional `lsp` service's outline; a repeated read of an unchanged window returns a short note unless `fresh` is true |
| `read_image` | `file_path` | Reads and persists a PNG/JPEG/WebP/GIF source; an extension-less path (normalized attachment object paths included) is identified from its file signature; normalization can downscale it before the next model request, so the model need not create a thumbnail first |
| `write` | `file_path`, `content` | Creates or fully replaces a file; with the policy plugin, overwriting requires a prior `read` at the unchanged version, creating does not |
| `edit` | `file_path`, `old_string`, `new_string`, `replace_all?` | Literal replacement requiring a unique match unless `replace_all` is true; with the policy plugin, requires a prior `read` and an unchanged file |
| `replace_lines` | `file_path`, `start_line`, `end_line`, `new_text?`, `expected_text?` | Replaces the inclusive 1-based line range as `read` numbers it; an omitted or empty `new_text` deletes the lines, and deleting every line leaves an empty file. A given `expected_text` must equal the current lines, otherwise nothing is written and the actual numbered lines are returned. Requires a prior `read` and an unchanged file under the policy plugin |
| `delete` | `file_path` | Removes one regular file; with the policy plugin, requires a prior `read` and an unchanged file. Directories and symbolic links are refused |
| `move_file` | `from`, `to`, `overwrite?` | Moves or renames one file or a whole directory tree; `to` is the final path and missing parents are created. An existing destination file is replaced only with `overwrite: true`; an existing destination directory is always refused, as is moving a directory into itself. Symbolic links and special files, in the source or inside a tree, are refused before anything is written. A file moves through `readBytes`, `writeBytes`, and `remove`, so the change journal records one creation and one removal and undo restores both. A directory is copied first and its source removed after, bottom-up; if removal fails part-way both trees remain and the error says so. Does not require a prior `read` |
| `copy_file` | `from`, `to`, `overwrite?` | Same arguments and refusals as `move_file`, leaving the source in place. A failed directory copy removes what it had written |
| `make_dir` | `path` | Creates a directory and missing parents through `ctx.fs.makeDir`; succeeds without change when it already exists. Creating or removing a directory carries no file content, so undo does not cover it |
| `file_info` | `path` | Reports whether the path exists, its type (file, directory, symbolic link), its size, and for a directory the number of files and subdirectories. Reads no file content |

Field names are snake_case to match Claude Code and existing harness tool schemas. Successes return compact envelopes — a read window, an image reference, a `Created file`/`Updated file`/`Deleted file` confirmation, or one sentence naming the replaced lines — and `write`/`edit`/`replace_lines` derive replayable diff-card metadata for UI presentation. These three also persist per-file added/removed line counts for the Chat summary pill.

The four path tools read two limits from the plugin config: `pathOpsMaxFileBytes` (default 64 MiB, the largest single file moved or copied through memory) and `pathOpsMaxEntries` (default 2000, the largest tree they process). Both are positive integers checked when the plugin loads. `ctx.fs.makeDir` and `ctx.fs.removeDir` default to `FS_UNSUPPORTED` on a backend that does not implement them, so `make_dir` and directory moves fail with that code rather than silently doing nothing.

### Configuration

All keys are optional; the defaults are the shipped read caps.

| Key | Default | Meaning |
|---|---|---|
| `readLimit` | `2000` | Default and maximum lines returned by one `read` call |
| `readMaxLineLength` | `2000` | Characters kept per line before truncation |
| `readMaxBytes` | `51200` | Byte cap on one `read` call's selected lines; overflow ends the window with a capped footer |
| `readStreamMinSize` | `10485760` | Files at or above this size (or of unknown size) stream instead of loading whole into memory |
| `readCache` | `true` | Answer a repeated `read` of an unchanged window with a short note instead of the text again; `false` also drops the `fresh` argument |
| `readSharedCacheBytes` | `33554432` | Byte budget of the whole-file texts a session shares with its subagents: a file one of them already read at the same version is not read again from the backend. `0` turns sharing off. The unchanged-window note stays per session |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-fs) is the exhaustive source for every accepted field and its JSDoc.

### Policy and sandbox behavior

Path authorization for `read` and `read_image` belongs entirely to `ctx.fs`; media-type declarations and file signatures only decide whether `read_image` accepts the bytes returned by that backend.

With the policy plugin mounted, the four mutating tools obtain their guard from the `fs/*` intent slots — `write` and `replace_lines` from `fs/write-intent`, `edit` and `delete` from `fs/edit-intent` — so an unread target or a stale observation fails with `FS_NOT_OBSERVED` or `FS_STALE_VERSION` and a recovery instruction. `replace_lines` never creates a file: the intent for an unread file is reported as `FS_NOT_OBSERVED`, and a missing file as `FS_NOT_FOUND`. Without a policy plugin, `replace_lines` guards its read-splice-write cycle with the version it just observed, so a change made in between fails as `FS_STALE_VERSION` instead of being lost. Under a confining backend (`fs-sandbox`), the four mutating tools additionally advertise `sandbox_permissions` and `justification`; a denied mutation returns the `[sandbox: file access denied under <mode> mode]` marker with the same-turn escalation hint, and an approved retry may stamp a strictly wider mode for that one call.

### Validated mutations

When the deployment configures [edit-validation](../../guard/edit-validation/README.md) checks — and [execution-safety](../../guard/execution-safety/README.md) is mounted to undo them — `write`, `edit`, `replace_lines`, and `delete` run the checks after the file changes and before the result is reported. A check that fails restores the file's previous content (or the deleted file) and the call fails with the check's name, exit code, and output; a `write` that created the file removes it instead, so nothing it rejected survives.

This is the same path `multi_file_edit` and `ast_replace` run, so a single-file change gets the same guarantee as a multi-file one: a validated change is published whole or not at all.

Both services are read with `ctx.get()`, so a composition that mounts neither keeps the plain unconditional behaviour — one provider call, no snapshot, no extra read. Validation needs both, because a failing check with no transaction could only report a break nobody can undo.

### Failures and recovery

Failures are normalized as `Error: <message>` with a structured code preserved for callers. Stable messages include `file_path must be a non-empty string`, `limit must be less than or equal to <max>`, `cannot read "<path>": not found`, `cannot read "<path>": not a regular file`, and the image-route refusal `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`. `FS_NOT_OBSERVED` is normalized to `cannot modify "<path>": file has not been read — read the file, then retry`, independent of whether the policy or provider rejected the operation; `FS_STALE_VERSION` retains the provider's reason and appends `— re-read the file, then retry`. After the reread confirms absence, `edit`, `replace_lines`, and `delete` report `FS_NOT_FOUND` instead of repeating a stale remedy, while `write` uses guarded creation. `replace_lines` adds `start_line must be a positive integer`, `end_line must be an integer greater than or equal to start_line`, `start_line <n> is beyond the end of the file (<total> lines)`, `end_line <n> is beyond the end of the file (<total> lines)`, and `expected_text does not match line(s) <range>; the current lines are:` followed by those lines as `<number>: <text>`. `delete` surfaces the provider's `cannot remove "<path>": file no longer exists` and `cannot remove "<path>": not a regular file`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the tool suite and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design concept

The tools are the executor; policy is an event gate. The tools inject no policy service and inspect no cache — each mutation asks the single intent slot for its guard through `ctx.waterfall`, and each operation emits `fs/observed` only after it succeeded. Reads do exactly one provider `stat` (type and size routing plus the observed version); `write`, `edit`, and `delete` do none, because the guard comes from the intent slot and the provider re-checks under its lock. `replace_lines` is the exception: it must read the file to splice it, so it also pays one `stat` and one `readText`, and the stat version becomes its guard when no policy supplies one.

`replace_lines` keeps every line's own terminator. New lines take the file's dominant terminator (CRLF only when more lines end in CRLF than in LF), the last new line inherits the terminator of the last replaced line, and deleting an unterminated last line also strips the terminator of the line before it. A file without a final newline therefore stays without one, and a mixed-ending file changes only the lines in the range.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config`, tool composition, `read_image` attachments gate |
| [`src/read.ts`](src/read.ts) | `read` executor: one stat, symbol window, unchanged-window answer, streaming decision, window build, observation |
| [`src/read-cache.ts`](src/read-cache.ts) | Per-session memory of read windows confirmed in the session log, forgotten on compaction or pruning |
| [`src/read-shared.ts`](src/read-shared.ts) | File texts shared by a session tree (a root session and its subagents), keyed by target and version, bounded least recently used by bytes |
| [`src/read-symbol.ts`](src/read-symbol.ts) | Declaration name to line window through the optional `lsp` outline |
| [`src/read-image.ts`](src/read-image.ts) | `read_image` executor: route and media-type gates, bounded bytes, attachment save |
| [`src/write.ts`](src/write.ts) | `write` executor: intent waterfall, atomic write, observation |
| [`src/edit.ts`](src/edit.ts) | `edit` executor: intent waterfall, literal edit, observation |
| [`src/replace-lines.ts`](src/replace-lines.ts) | `replace_lines` executor and the pure line splice: terminators, range and `expected_text` checks |
| [`src/delete.ts`](src/delete.ts) | `delete` executor: edit-intent waterfall, single-file removal, absence observation |
| [`src/mutation.ts`](src/mutation.ts) | The validated-mutation path the four mutating tools share: optional check gate and rollback |
| [`src/read-render.ts`](src/read-render.ts) | Cordis-free windowing and envelope formatting |
| [`src/sandbox.ts`](src/sandbox.ts) | Escalation API shared by the mutating tools: policy resolution and denial-marker mapping |
| [`src/error.ts`](src/error.ts) | Stable model-facing diagnostics for guarded-mutation failures |

### Per-tool flow

All six tools share one flow shape: resolve the path with the calling session's cwd, run the applicable gate, perform one provider mutation or read, and emit `fs/observed` only after success (`delete` records `absent`). `read` and `read_image` pay one `stat` for type and size routing; `write`, `edit`, and `delete` pay none because their guard comes from the intent slot, and provider failures surface as typed `FsError` results. The per-tool executors live in `src/read.ts`, `src/read-image.ts`, `src/write.ts`, `src/edit.ts`, `src/replace-lines.ts`, and `src/delete.ts`.

The four mutating tools route their provider call through `runMutation`, which adds the validation gate when the deployment configured one. With validation inactive it is a pass-through, so the flow above is unchanged; with it active, the call happens inside a transaction and the checks decide whether it is committed.

### Observation and concurrency

`fs/observed` fires after the operation succeeded via a plain `ctx.emit`; a listener is contractually a synchronous, side-effect-only recorder, so async or fallible observation does not belong on this event. `read` opts into concurrent scheduling because its only mutation is the synchronous version recorder; recorder races fail closed when a later mutation re-checks the version under its target lock, and every mutating tool remains exclusive.

The journal that backs undo for sessions running in place listens to `fs/before-mutate`, which the provider emits before every `writeText`, `editText`, and `remove`. `replace_lines` and `delete` therefore need no journal code of their own; the checkpoint policy classifies both as `fs-tracked`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the tools to the contract, backends, and policy they compose with.

- [Filesystem subsystem](../../../docs/subsystems/filesystem.md) — exhaustive provider contract, policy events, and error taxonomy.
- [ta-fs](../fs/README.md) — the `ctx.fs` contract these tools consume.
- [fs-local](../fs-local/README.md) — the host-filesystem backend these tools run against.
- [fs-sandbox](../fs-sandbox/README.md) — the sandbox-enforcing backend that adds the escalation fields.
- [fs-observation-policy](../fs-observation-policy/README.md) — the policy plugin that guards mutations through the `fs/*` events.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-fs) — the exhaustive schemas this package registers.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

At assembly time, each guidance section checks `ctx.tools.get(name, scope)` and renders only while its tool is visible to that agent. The write and replace_lines paragraphs recommend edit only while edit is visible. The text below is unchanged when all five tools are available; restrictions, their removal, and tool registration changes take effect on the next assembly. The same check works for direct agent restrictions and subagent `toolFilter`, including PTC capabilities behind `run_code`. The read-before-mutation sentences in write/edit describe the observation policy, not a requirement to invoke the tool named `read`. They remain when `read` is hidden: the policy still guards mutations, and another observing operation, such as `str_replace_editor` with `command: view`, can establish the same file observation. Tool visibility does not disable that precondition. When validation checks are configured, the write, edit, replace_lines, and delete paragraphs each append one sentence naming the checks and stating that a reported success already passed them. The read paragraph's last sentence is present only while `readCache` is on.

##### Read guidance

```markdown
Use the read tool — not shell commands like cat — to inspect text files. Results include line numbers. Use offset and limit to continue reading large files, or symbol to read one function, class, or method by name. Reading the same lines again while the file is unchanged returns a short note instead of the text, because the earlier result is still in the conversation.
```

##### Write guidance

```markdown
Use the write tool to create files or completely replace file contents. Existing files are overwritten, so read an existing file first (the default fs-observation-policy requires it) and prefer edit for targeted changes.
```

##### Edit guidance

```markdown
Use the edit tool for targeted changes to existing UTF-8 text files. It replaces literal old_string with new_string; by default old_string must appear exactly once. If old_string appears multiple times, provide a more specific old_string or set replace_all to true. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.
```

##### Replace-lines guidance

```markdown
Use the replace_lines tool to replace or delete whole lines of an existing UTF-8 text file when you already know their 1-based line numbers, both ends inclusive, as read shows them. An empty new_text deletes the lines. Pass expected_text with the current lines so a wrong range fails instead of overwriting other code. Line numbers move after every change, so read again before the next call. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session. Prefer edit when the change is easier to locate by its text.
```

##### Delete guidance

```markdown
Use the delete tool to remove one whole file instead of a shell command such as rm. It never deletes directories or symbolic links. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.
```

#### Token effect

Guidance cost follows the visible tools and their applicable cross-tool recommendations.

#### KV Cache effect

Prefix-stable while the visible tool set, plugin scope, and guidance text are unchanged. Restrictions or plugin lifecycle changes may invalidate reuse from the first changed section.

### Tool schemas

#### What the model sees

The model sees the generated [`read`, `read_image`, `write`, `edit`, `replace_lines`, and `delete` schemas](../../../docs/tool-catalog.md#eddym06traceagent-tool-fs), with snake_case arguments. The image tool appears only while a durable attachment store is mounted; its schema is route-independent, and the strict gate refuses at execution. Scoped tool restrictions can remove any definition for one agent.

#### Token effect

Fixed schema cost on every request in that tool view.

#### KV Cache effect

Prefix-stable while the visible tool definitions and order are unchanged. Registration lifecycle or scoped restrictions may invalidate reuse from the first changed schema token.

### Read result

#### What the model sees

A successful read is exactly `<path><displayPath></path>`, newline, `<type>file</type>`, newline, `<content>`, numbered lines as `<lineNumber>: <text>`, a blank line, one footer, and `</content>`. The footer is exactly `(Output capped. Showing lines <start>-<end>. Use offset=<next> to continue.)`, `(Showing lines <start>-<end> of <total>. Use offset=<next> to continue.)`, or `(End of file - total <total> lines)`. A long line ends exactly `... (line truncated to <max> chars)`. When `symbol` names a declaration that also exists elsewhere in the file, one line after the footer lists where the others start. A repeated read of a window the model was already shown, at the same file version and in the same session, is exactly `<path><displayPath></path>`, newline, `<type>file</type>`, newline, `<unchanged>`, newline, one sentence saying which lines are unchanged and that `fresh: true` shows them again, newline, `</unchanged>`. A window counts as shown only once its result is logged with exactly the text the read produced, and any compaction or pruning forgets the session; reads made from inside `run_code` neither use nor feed this memory. Subagents do not share this memory, because they never saw the parent's results; they share only the file texts behind `readSharedCacheBytes`, which change how often the backend is read, not what the model sees. A missing read still returns `FS_NOT_FOUND`, but it records confirmed absence for the calling session; after an externally deleted file is re-read, a retried `write` can safely recreate it through the provider's no-replace guard.

#### Token effect

Read output is capped by `readLimit`, `readMaxLineLength`, and `readMaxBytes`; the retained call and result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Image read result

#### What the model sees

A successful `read_image` returns `<path><displayPath></path>`, `<type>image</type>`, and a `<content>` envelope naming the media type, normalized dimensions, and byte size, followed by the image itself as a native image block. The result is logged with its durable reference before the next model request.

#### Token effect

The image is billed on every later request until compaction. Each call is independently bounded by the attachment store's `maxImageBytes`/`maxImagePixels`/`maxImageDimension`; repeated successful calls accumulate history, and content addressing deduplicates only the stored bytes, not the per-request token cost.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Write, edit, replace_lines, and delete results

#### What the model sees

Write returns the exact five-line envelope `<path><displayPath></path>`, `<type>file</type>`, `<content>`, `Created file` or `Updated file`, then `</content>`; delete returns the same envelope with `Deleted file`. Edit returns exactly `The file <displayPath> has been updated successfully.` or, for `replace_all`, `The file <displayPath> has been updated. All occurrences were successfully replaced.` Replace_lines returns `The file <displayPath> has been updated: replaced line(s) <range> with <n> line(s).` or `... deleted line(s) <range>.`, followed by `Line numbers after line <end> moved by <±delta>.` only when the count of lines changed. The full write or replacement text remains in the assistant tool-call arguments.

#### Token effect

Success text is small, but large mutation arguments and any result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Tool errors

#### What the model sees

Failures are normalized as `Error: <message>`. This package's stable validation and read messages are `file_path must be a non-empty string`, `limit must be less than or equal to <max>`, `old_string must be a non-empty string`, `old_string and new_string must differ`, `cannot read "<path>": not found`, `cannot read "<path>": not a regular file`, `offset <offset> is out of range for "<path>" (<total> lines)`, `cannot read "<path>": the <ext> extension does not declare a supported image format; read_image accepts PNG/JPEG/WebP/GIF files, including extension-less files in those formats`, `cannot read "<path>": the file content is not a supported image format; read_image accepts PNG/JPEG/WebP/GIF`, `cannot read "<path>": the bytes do not decode as a supported PNG/JPEG/WebP/GIF image; the file may be truncated or corrupt`, `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`, and the mismatch repair `cannot read "<path>": the <ext> extension declares <type>, but the bytes use a different image format; rename the file to match its actual format if it is PNG/JPEG/WebP/GIF, or convert it to one of those formats` (an extension-less mismatch reports `cannot read "<path>": the file signature claims <type>, but the bytes decode as a different image format; the file may be corrupt`). A failed 16-bit conversion reports `cannot read "<path>": the 16-bit PNG could not be converted to the normalized 8-bit sRGB form; convert it to an 8-bit PNG/JPEG/WebP and retry`. Provider and policy templates are quoted in their package READMEs. The model-facing error wrapper normalizes every `FS_NOT_OBSERVED` source to `cannot modify "<path>": file has not been read — read the file, then retry`; `FS_STALE_VERSION` keeps the provider's reason and adds `— re-read the file, then retry`. Both retain the structured error code and original cause. After that reread confirms absence, `edit`, `replace_lines`, and `delete` report `FS_NOT_FOUND` instead of repeating a stale remedy, while `write` uses guarded creation. Replace_lines adds `start_line must be a positive integer`, `end_line must be an integer greater than or equal to start_line`, `start_line <n> is beyond the end of the file (<total> lines)`, `end_line <n> is beyond the end of the file (<total> lines)`, and `expected_text does not match line(s) <range>; the current lines are:` followed by the actual lines as `<number>: <text>`. Delete passes through the provider's `cannot remove "<path>": file no longer exists` and `cannot remove "<path>": not a regular file`.

#### Token effect

Only a failing call adds these retained tokens.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the tool suite is a poor fit or needs special operational care. They are current package constraints, not a general filesystem comparison or a task backlog.

- **No model-facing directory listing ships** — `ctx.fs.listDir` serves provider code such as skill discovery, while the sibling `ta-tool-fs-search` package supplies ripgrep-backed `glob` and `grep` rather than extending the filesystem seam.
- **`read` handles UTF-8 text files only** — images use the separate `read_image` tool; PDF, audio, and video remain deferred. A directory target is `FS_NOT_REGULAR_FILE`.
- **Extension-declared media type** — an extension selects the declared type and the attachment store's magic-byte validation stays authoritative; a correctly formatted image under a wrong extension is refused with the rename remedy rather than sniffed. Only a path with no extension is identified from its file signature.
- **Object paths re-enter source admission** — `read_image` on a normalized attachment object re-admits its bytes as a new source, so a deployment whose `maxImageBytes`/`maxMessageImageBytes` sit below the normalized-image byte budget can refuse an object path that `ctx.attachments.readImage` still serves; shipped defaults keep the normalized budget (4 MiB) far under the source caps (20 MiB).
- **Inline image preview rides the UI composition** — the tool-result card renders the image through the browser's `tool.call.images` slot, which the attachment presentation plugin fills; a UI without that plugin shows the result's envelope text instead.
- **No attachment-region tool** — an agent may crop an image through another available tool when it has a filesystem path; a pasted or dragged image without a path cannot be re-read at higher resolution.
- **`delete` removes files only** — there is no recursive or directory removal, and a symbolic link, live or dangling, is refused as itself and neither the link nor the file it names is touched; delete that file by its own path. The sandbox fences the resolved path.
- **`replace_lines` addresses lines, not text** — numbers move after every change, a stale number overwrites whatever now sits there unless `expected_text` is supplied, and the whole file is read into memory for the splice.
- **No timeout surface** — `read`/`write`/`edit`/`replace_lines`/`delete` take no timeout argument and declare no timeout budget; cancellation rides `exec.signal` only ([provider rationale](../README.md)).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

**Runtime invariant:** No companion is published. This model-facing adapter has no independent lifecycle stream; execution relations are owned by the capability seam it calls.
