---
description: "Remote service that lists EnvyClock entries without their values and deletes one, for the Settings section and for maintainers of the Web API."
kind: "package-reference"
---

# @eddym06/traceagent-host-envyclock-manager

## Summary

The `envyclockManager` Remote lets the Settings page show what the [EnvyClock vault](../../credentials/envyclock/README.md) holds and delete an entry. It returns names, purposes, sites, and dates. No method returns a value or stores one: values enter the vault only through the form an agent asks for.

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

Mount it next to `ta-envyclock` in a profile that serves the Web client; the `web-app` bundle already does.

| Method | Effect |
|---|---|
| `listEntries` | Every stored entry without its value, and how the vault is protected on this machine |
| `removeEntry` | Deletes one entry and updates the agent's memory note; says whether it existed |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`src/index.ts`](src/index.ts) forwards both calls to `ctx.envyclock`; the listing type has no field a value could travel in. The Typert build generates the Remote descriptors.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [envyclock](../../credentials/envyclock/README.md) — the vault this service reads.
- [ui-envyclock](../../client/ui-envyclock/README.md) — the Settings section that calls it.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a Remote-only service that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **List and delete only.** Changing a site or the command consent of a stored value goes through the agent's form.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The vault is the only state, and it belongs to ta-envyclock.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
