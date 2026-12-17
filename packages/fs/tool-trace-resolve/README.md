---
description: "The model-facing trace_resolve tool for users and maintainers choosing, configuring, or debugging how a stack trace is mapped back to the workspace source through source maps, with the code around each frame."
kind: "package-reference"
---

# @eddym06/traceagent-tool-trace-resolve

## Summary

`ta-tool-trace-resolve` gives the agent a `trace_resolve` tool that turns a stack trace into places in the code. Given a trace from Node, a browser, Python, or a test runner, it finds each frame's file, follows its source map when the frame points into built output, and returns the original file, line, and column with the code around it. Paths from another machine, such as a CI checkout, are matched by their tail. Frames in `node_modules` and runtime internals are hidden unless asked for, so the first frame in the project's own code comes first.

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

Load this plugin when the agent debugs failures. It registers the `trace_resolve` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. A session's branch view (`workspace-branch-view`) is used as the root when the session has one.

### When to choose it

Choose it for coding agents that read test failures, logs, or crash reports, above all in projects that build TypeScript or bundle front-end code, where a trace names `dist/` or `assets/` files the agent should not edit. A project that runs only its own unbuilt sources still gains the excerpts and the hidden library frames.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-trace-resolve'
```

| Field | Default | Meaning |
|---|---|---|
| `contextLines` | `3` | Lines of code shown above and below each frame's line |
| `maxContextLines` | `20` | Most lines a call may ask for on each side |
| `maxFrames` | `15` | Most frames shown; the rest are counted |
| `maxLineChars` | `200` | Most characters of one code line; longer lines, such as minified ones, are cut |
| `maxFileBytes` | `20,000,000` | Largest source or map read; a larger one is passed over |
| `maxPathTrim` | `8` | Most leading folders dropped from a path that is not in the workspace |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-trace-resolve) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

Frames are read from V8 (`at fn (file:line:col)` and `at file:line:col`), Firefox and Safari (`fn@file:line:col`), Python (`File "file", line N, in fn`), and test-runner location lines (`❯ src/a.test.ts:12:5`). A `file://` scheme, a bundler prefix such as `webpack://app/`, a URL's origin, a query, and a hash are removed before the file is looked for. A file's map is the one its last `sourceMappingURL` comment names (inline `data:` maps included), else the `.map` file beside it; index maps with sections are read. A mapped frame shows the original source from the workspace, or from the map's `sourcesContent` when the source is not there. Repeated consecutive frames, as in deep recursion, are folded into one line with a count.

### What can go wrong

A text with no frames fails the call and says which lines it reads. A frame whose file is not in the workspace says so. A file with a missing or unreadable map, or a map with no source for that position, is shown as it is, with that reason. A line number past the end of the file says the file may have changed since the trace.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **The workspace decides.** Files and maps are read through `ctx.fs` from the workspace; nothing is fetched from the network, so a trace from production is resolved against the code the agent is about to change.
- **Own code first.** Library and runtime frames are counted, not shown, unless the call asks for them or no frame is in the project.
- **Bounded by configuration.** Context lines, frame count, line width, file size, and how far a foreign path is trimmed are `Config` fields.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, finding files, following maps, and rendering frames |
| [`src/frames.ts`](src/frames.ts) | Reading frames from trace text, cleaning paths, and telling library frames apart |
| [`src/source-map.ts`](src/source-map.ts) | Source Map v3: VLQ decoding, index maps, `sourceMappingURL`, and inline maps |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-api-lookup](../tool-api-lookup/README.md) — the installed API of a library, when a frame points into one.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-trace-resolve) — the exact `trace_resolve` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why traces are resolved in one call.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_TRACE_RESOLVE` order.

##### trace_resolve guidance

```markdown
## trace_resolve
When you have a stack trace (from a test, a log, a crash report, or a browser console), pass it whole to trace_resolve before you open files by hand. It maps frames in built or bundled files back to the original source through their source maps, finds paths from another machine (a CI runner, a container) in this workspace, and shows the code around each frame, so the first frame in your own code is one read away. Frames in node_modules and runtime internals are hidden unless you pass all: true.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`trace_resolve` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-trace-resolve): `trace`, `context`, and `all`.

#### Token effect

Fixed schema cost while `trace_resolve` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A line that counts the frames and the hidden ones, then each shown frame with its place, the function the trace names, the built file it was mapped from, and the numbered code around it with the frame's line marked. A Node error thrown in built code reads like this.

##### trace_resolve result

```markdown
2 frames; 1 in node_modules or runtime internals hidden (pass all: true to show them).

1. src/app.ts:4:5 in run (mapped from dist/app.js:2:11)
  3 |   if (!value) {
> 4 |     throw new Error('empty')
  5 |   }
```

#### Token effect

Data-dependent and bounded by `maxFrames`, `contextLines`, and `maxLineChars`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Maps are read from the workspace only.** A map that is served from a URL and not built into the workspace is not fetched.
- **Function names come from the trace.** The original name of the enclosing function is not recovered from the map's `names`.
- **Java, Go, Rust, and .NET traces are not read.** Their frame formats are left for later.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool reads files on each call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
