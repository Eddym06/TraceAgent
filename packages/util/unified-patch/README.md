---
description: "Bounded in-process unified diffs for maintainers who show a computed file change without running git."
kind: "package-library"
---

# ta-util-unified-patch

English | [中文](README.zh.md)

## Summary

Zero-dependency writer of unified diffs computed in the same process. `unifiedPatch` compares two versions of one file and prints the same `diff --git` form the Files pane classifies and colours, without a second process or a temporary file. `boundedPatch` prints several files under one line budget, so a tool preview can show the model what an edit would change without an unbounded result. Both refuse an input larger than their caps instead of guessing.

## Table of Contents

- [Use this package](#use-this-package)
- [API](#api)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

It is a **library, not a service or plugin**: no `ctx`, registers nothing, holds no state.

No runtime invariant companion is published because this pure utility owns no event stream or mutable runtime data; unit tests verify the patch text and the caps.

Pass the before and after text you already hold. A file that did not exist, or no longer exists, is `undefined` on that side, and the header names `/dev/null` for it.

-----

<a id="api"></a>
## API

```ts
import { boundedPatch, unifiedPatch } from '@eddym06/traceagent-util-unified-patch'
```

| Export | Role |
|---|---|
| `unifiedPatch(path, before, after, context?)` | Unified patch of one file with `context` unchanged lines around each change (default 3); `''` when nothing changed, `undefined` when a side exceeds the caps. |
| `boundedPatch(files, maxLines?, context?)` | Patches of several files in the caller's order, cut to `maxLines` whole lines (default 200), followed by a line that counts the omitted lines and a line for each file too large to compare. |
| `MAX_PATCH_LINES`, `MAX_PATCH_CELLS` | The caps: most lines on one side, and most cells the line alignment may fill. |
| `DEFAULT_CONTEXT`, `DEFAULT_PREVIEW_LINES` | The default context lines and the default preview budget. |

<a id="model-experience"></a>
## Model Experience

Indirectly, through `ta-tool-multi-file-edit` and `ta-tool-ast-grep`, which append a `boundedPatch` diff to the result of a preview call.

#### KV Cache effect

None of its own. The tool whose result carries the diff owns that result's cache behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Line diff only** — the alignment compares whole lines, so a change inside a long line prints the whole line twice; there is no word-level or intra-line view.
- **Text only** — callers decode bytes before calling; a binary file prints as its decoded text.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The writer moved here from `ta-api-workspace-git`, which still uses `unifiedPatch` for the Session change source, so the editing tools could share it without depending on an API package.

</details>
