---
description: "The model-facing snapshot_review tool for users and maintainers choosing, configuring, or debugging the review of failed visual snapshot tests: each -actual image compared with its -expected one and the changes split into those meant, odd ones, and rendering noise."
kind: "package-reference"
---

# @eddym06/traceagent-tool-snapshot-review

## Summary

`ta-tool-snapshot-review` gives the agent a `snapshot_review` tool for the step after visual snapshot tests fail. It finds each `-actual` image beside its `-expected` one, compares them pixel by pixel, groups the changed pixels into regions, and splits the snapshots into the changes the agent meant to make, odd changes it did not, and specks of rendering noise. The agent looks at each odd one before it updates the snapshots, so an unrelated layout break is not accepted with the intended change.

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

Load this plugin when the agent works on projects with visual snapshot tests, such as Playwright's `toHaveScreenshot`. It registers the `snapshot_review` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. A session's branch view (`workspace-branch-view`) is used as the root when the session has one. Images are decoded with `sharp`.

### When to choose it

Choose it for coding agents that change user interfaces and run snapshot tests. It only reads images already in the workspace, so the tests have to run first.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-snapshot-review'
```

| Field | Default | Meaning |
|---|---|---|
| `threshold` | `16` | Largest difference in any color channel (0 to 255) that still counts as the same pixel |
| `mergeDistance` | `8` | Changed pixels this many pixels apart or closer join one region |
| `noisePixels` | `12` | A snapshot whose regions are all this small counts as noise only |
| `maxRegions` | `4` | Most regions described for one snapshot |
| `maxSnapshots` | `40` | Most snapshots compared in one call |
| `maxFiles` | `50,000` | Most files looked at while searching for snapshots |
| `maxImageBytes` | `33,554,432` | Largest image file read |
| `maxPixels` | `40,000,000` | Largest image, in pixels, decoded |
| `skipFolders` | `node_modules`, `.git`, `.venv`, … | Folders never searched |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-snapshot-review) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

An image whose name ends in `-actual` or `-received` (with `-`, `_`, or `.` before it, and a `.png`, `.jpg`, `.jpeg`, or `.webp` extension) is paired with the image beside it named with `expected`, `reference`, `baseline`, or `snap` in the same place; a `-diff` image beside it is named in the result. `pairs` compares any two images. A snapshot's name is the actual image's path without that ending, and `expected` matches it by part, ignoring case. A snapshot with a different size, or with any region larger than `noisePixels`, is a real change; regions are listed largest first, with their size, place, and the colors before and after.

### What can go wrong

An image that cannot be read or decoded, or is larger than the limits, is listed under "Could not compare". When the search reaches `maxFiles` or `maxSnapshots`, the result says so and asks for `paths`. Nothing found returns `none-found` with where it looked. A noise-only verdict depends on `noisePixels`: a one-pixel icon change is noise to this tool.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Read-only.** The tool never accepts or updates a snapshot; the test runner's own update command does that after the agent has looked.
- **Regions, not percentages.** A change is described by where it is and what color it became, so the agent can tell a moved button from a recolored one without opening the image.
- **Bounded by configuration.** File counts, image sizes, and list lengths are `Config` fields.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, finding pairs, decoding with `sharp`, classifying, and rendering |
| [`src/compare.ts`](src/compare.ts) | Pixel comparison and grouping changed pixels into regions |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-fs](../tool-fs/README.md) — `read_image`, to look at an odd change before accepting it.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-snapshot-review) — the exact `snapshot_review` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why snapshots are reviewed before they are updated.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_SNAPSHOT_REVIEW` order.

##### snapshot_review guidance

```markdown
## snapshot_review When visual snapshot tests fail (Playwright toHaveScreenshot, or any runner that writes an -actual image beside an -expected one), call snapshot_review before you update the snapshots. Pass in `expected` the names of the snapshots you meant to change; it compares each pair pixel by pixel and splits them into those changes, odd changes you did not mean to make, and specks of rendering noise, with where each changed region is and its colors before and after. Look at an odd one with read_image before you accept it.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`snapshot_review` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-snapshot-review): `paths`, `pairs`, and `expected`.

#### Token effect

Fixed schema cost while `snapshot_review` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A header with the counts, then the snapshots changed as expected, the odd ones, those with noise only, those with no change, the expected names no snapshot matched, and those that could not be compared. A review after recoloring the header reads like this.

##### snapshot_review result

```markdown
snapshot_review: 4 snapshots compared; 1 as expected, 1 odd, 1 noise only, 1 unchanged.

Changed as expected:
- test-results/home-chromium/header: 20.0% of pixels changed in 1 region: 100×10 at (0, 0), #ffffff → #0000ff. Files: test-results/home-chromium/header-diff.png (expected test-results/home-chromium/header-expected.png).

Odd changes, not in expected; look at each before you accept it:
- test-results/home-chromium/footer: 0.8% of pixels changed in 1 region: 20×2 at (10, 40), #ffffff → #ff0000. Files: test-results/home-chromium/footer-actual.png (expected test-results/home-chromium/footer-expected.png).

Noise only (regions of at most 12 pixels, usually font smoothing or anti-aliasing):
- test-results/home-chromium/speck

No pixel changed: test-results/home-chromium/same.
```

#### Token effect

Data-dependent and bounded by `maxSnapshots` and `maxRegions`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Pixels, not meaning.** The tool says where pixels changed; whether the change is right is for the agent to judge, for example with `read_image`.
- **No alignment.** Content that moved by a few pixels shows as changed regions rather than as a move.
- **Name conventions.** Runners that write other file names need `pairs`.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool reads images on each call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
