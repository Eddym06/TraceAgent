---
description: "Remote service that generates the private link other agent platforms join with, accepts their handshake on a web route, and reports the roster, for the InterAgent composer action and for maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-host-inter-agent-link

English | [中文](README.zh.md)

## Summary

The `interAgentLink` Remote is one platform's side of an InterAgent link. One platform opens the link and gets a private URL; another pastes it to join. The host answers the join on `/interagent/join/<token>`, keeps the roster in join order, and the earliest member leads. A platform is either idle, hosting, or joined. The link is in-memory and closes when the server stops. This package carries identity and roster only; it does not yet coordinate edits between platforms.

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

Mount `@eddym06/traceagent-host-inter-agent-link` in a profile that serves the web client and has the web server; the `web-app` bundle already does. Clients call four Remote methods under the `interAgentLink` namespace:

| Method | Effect |
|---|---|
| `getState` | Returns the phase (`off`, `hosting`, `joined`), the invitation while hosting, whether it is reachable only from this machine, this platform's role, and the roster. A joined platform refreshes the roster from its host first. |
| `openLink` | Generates a random invitation token and starts accepting joins. Calling it again returns the same link. |
| `closeLink` | Closes the invitation, or leaves the link this platform joined. |
| `joinLink` | Posts this platform's identity to the invitation in the pasted link; the host answers with the roster. |

A failed call returns `ok: false` with an `error` string instead of throwing, so a caller can show the reason inline.

### The link

The link is `<base>/interagent/join/<token>`. The base comes from the `publicUrl` config when set; otherwise from the web server's own address, using this machine's first network address when the server listens on every interface. A link built on a loopback address works only on this machine, and `getState` reports that as `reach: local` so the UI can say so. To connect other devices, start the server with a non-loopback host or set `publicUrl` to a tunnel or public address.

### Trust

The token in the path is the only credential, compared in constant time; the route answers 404 for every other token and while no link is open. Anyone holding the link can join, so share it only with the platform you mean to connect. The handshake body is capped at 8 KiB.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The service holds three pieces of in-memory state: the invitation token, the roster it hosts, and the roster it last read from the host it joined. Leadership is derived from the join order at read time: the lowest join ordinal leads, so no election message exists. A joiner is identified by a random id created when the service starts, and a repeated join by the same id changes nothing.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `InterAgentLinkGateway`: the `interAgentLink` Remote and the `/interagent/join` route |
| [`src/types.ts`](src/types.ts) | Public payload types |
| — | No runtime invariant companion is published; the state is a token and two short rosters. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [InterAgent seam vocabulary](../../experimental/inter-agent/README.md) — the platform identity, roster, and leadership vocabulary this service follows.
- [HTTP server subsystem](../webserver/README.md) — where the join route is registered.
- [InterAgent composer action](../../client/ui-inter-agent/README.md) — the browser surface that calls this service.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a Remote-only service that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No shared editing yet** — the link carries identity and roster only; edit candidates, lock grants, and file mirroring from the seam vocabulary are not implemented.
- **In-memory** — the link, the roster, and the platform id are lost when the server stops.
- **No leader handover** — if the hosting platform goes away, a joined platform keeps its last roster and does not elect a new leader.
- **Reachability is the operator's job** — the server does not open ports or create tunnels.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The handshake route sits outside the browser session token on purpose: a joining platform has only the invitation. That is also why the invitation token is long and random.

</details>
