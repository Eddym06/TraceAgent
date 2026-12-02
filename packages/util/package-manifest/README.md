---
description: "Shared TypeScript declarations for package identity, runtime requirements, and TA plugin metadata."
kind: "package-library"
---

# @eddym06/traceagent-package-manifest

English | [中文](README.zh.md)

## Summary

Use `TaPackageManifest` for package metadata, `TaManifest` for the public fields under `ta`, and member types such as `TaClientManifest` for one domain. Each reader owns JSON parsing, validation, and default resolution.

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

Import from the package root. Use a development dependency when only checking your own source; use a production dependency if your published declarations reference these types.

```ts
import type { TaClientManifest, TaPackageManifest } from '@eddym06/traceagent-package-manifest'

const client: TaClientManifest = { platform: 'web' }
const manifest: TaPackageManifest = {
  name: 'example-ta-plugin',
  version: '1.0.0',
  engines: { node: '>=24', traceagent: '0.1.5-alpha.1' },
  ta: {
    manifestVersion: 1,
    bundle: { patch: './cordis.patch.yml' },
    client,
  },
}
```

`TaPackageManifest` describes the package.json fields used by TA, with required `name` and `version`; it is not an exhaustive npm schema. Local profile readers use `Partial<TaPackageManifest>` because profiles need no published version. `TaManifest` describes only public author fields under `ta`. TypeScript checks the example and erases `import type`; these interfaces do not parse JSON or write a file.

The following metadata fields are optional. Omitting them leaves the format version or compatible host versions undeclared; readers do not infer defaults.

| Field | Meaning |
|---|---|
| `ta.manifestVersion` | Manifest format identifier; the declared format is `1`, independent of the npm package version and Session format version. |
| `engines.ta` | Author-declared compatible TA versions as a SemVer range, including exact prerelease versions. This field sits beside `engines.node` and `engines.npm`; an engines object may omit `ta`. |

Public composition declarations are defined in [`src/types.ts`](src/types.ts). Internal `configTrees`, `sessionFormatMigration`, and generated `moduleFallback` metadata remain owned by their image-packer, catalog, and launcher readers; the public types do not expose them.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package root re-exports declarations from [`src/types.ts`](src/types.ts) plus `resolveTaNamespace`, the single runtime helper. `resolveTaNamespace(manifest)` is pure: it returns `manifest.ta` when present, otherwise the legacy `manifest.dsh`, otherwise `undefined`; it has no side effects, no warnings, and no validation. That helper is a documented exception to the type-only design, and it exists so package.json files written before the `ta` rename keep resolving. No runtime invariant companion is published because the package has no runtime state or independently observable relationships.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Profile launcher](../../boot/app-boot/README.md#profiles) — manifest loading and composition.
- [Public package metadata](../../../.agents/notes/implemented/architecture/2026-09-10-public-package-manifest.md) — field placement and reader ownership.

<a id="model-experience"></a>
## Model Experience

None, as the package ships type declarations and one pure manifest accessor that registers nothing model-facing.

#### KV Cache effect

Type declarations add no model input, so provider cache reuse is unaffected.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Static typing only.** Consumers read and validate the JSON fields they use, then adapt the shared declarations to their runtime data. Apart from `resolveTaNamespace`, the package supplies no parser, getter helpers, file checks, or defaults.
- **Compatibility is declarative.** Current installers and loaders do not enforce `ta.manifestVersion` or `engines.ta`; declaring a range does not reject incompatible hosts or validate SemVer syntax.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
