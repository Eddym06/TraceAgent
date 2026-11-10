---
description: "Remote service that pairs a phone or another browser with this installation: one token per device, a persisted roster, and revocation, behind the remote-control composer action."
kind: "package-reference"
---

# @eddym06/traceagent-host-remote-access

English | [中文](README.zh.md)

## Summary

The `remoteAccess` Remote is this installation's device roster for phone control. Pairing creates a device with its own random token and returns the root URL that carries it; opening that URL on the phone exchanges the token for a browser cookie bound to that device. Revoking the device deletes its record and unregisters its token, so the next request from that phone is refused while every other device keeps working. The roster persists in the credential store, so paired phones survive a restart.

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

Mount `@eddym06/traceagent-host-remote-access` in a profile that serves the web client and has the web server; the `web-app` bundle already does. Clients call three Remote methods under the `remoteAccess` namespace:

| Method | Effect |
|---|---|
| `getState` | Returns the address a pairing link would use, whether that address is reachable only from this machine, and every paired device. |
| `pairDevice` | Creates one device with its own token and returns the link to open on it. The label defaults to `defaultLabel` and then to `Remote device`. |
| `revokeDevice` | Removes one device. Its token stops exchanging and its existing cookies stop verifying at the next request. |

A refused call returns `ok: false` with an `error` string instead of throwing, so the popup shows the reason inline.

### The pairing link

The link is `<base>/?token=<device token>`. `base` is the origin the caller is browsing through when the request names one, so a desktop opened over a tunnel or tailnet hands the phone that same address; otherwise it comes from the `publicUrl` config, then from the web server's own address, using this machine's first non-internal IPv4 address when the server listens on every interface. A configured `publicUrl` (set with `--public-url`) wins over a loopback origin: opening the desktop on `127.0.0.1` then still prints a link a phone can open. A link built on a loopback address works only on this machine, and `getState` reports that as `reach: local` so the popup can say so. A phone on another network needs the server reachable there: a tunnel, a tailnet, or an all-interface bind with the matching `trustedHosts` authority.

### Trust

The token is the device's credential, 32 random bytes compared in constant time by `client-connection`. Treat the link like a password: anyone who opens it becomes that device. One link per device keeps revocation meaningful; revoking one phone never signs out the others or the desktop session.

### Reaching a phone on another network

A Cloudflare quick tunnel needs no account or login:

```sh
cloudflared tunnel --url http://127.0.0.1:3081
traceagent web --no-open --trusted-host <the printed trycloudflare host>
```

Open the printed tunnel URL with the launch token on the desktop, then pair the phone from the composer. The pairing link and QR use the origin you are browsing through, so they name the tunnel instead of `127.0.0.1`, and the session cookie is marked `Secure` because the tunnel terminates HTTPS. The tunnel hostname is ephemeral: restarting `cloudflared` changes it, while already paired devices keep working because their tokens are stored, not derived from the hostname. The tunnel is public; the device token is the only credential, so revoke devices you no longer use.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The service is the roster; `client-connection` is the verifier. On plugin load the persisted record is read first, and each device's token is registered with the Connection service before the gateway answers its first call, so a phone paired in an earlier run authenticates from its first request. Pairing writes the record through the credential store's serialized write path and only then publishes the device in memory and to Connection; a failed write leaves the roster untouched. Revocation writes the smaller roster first, then unregisters the token, so a phone never keeps access after the record that names it is gone.

### Source map

| File | Contents |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config` and the load-then-provide `apply` |
| [`src/gateway.ts`](src/gateway.ts) | `RemoteAccessGateway`, the credential record, reachability |
| [`src/types.ts`](src/types.ts) | Wire types shared with the composer action |
| [`tests/gateway.spec.ts`](tests/gateway.spec.ts) | Roster reads, pairing, revocation, reachability |

### Storage

One grant record at `remote-access/devices` holds `{ version, devices[] }`, and each entry keeps `id`, `label`, `createdAt`, and the device `secret`. Reading a record with another kind, another version, no list, or an invalid entry fails the plugin load loudly rather than silently dropping devices.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [client-connection](../../client/connection/README.md) - the browser cookie, Host/Origin fence, and `Secure` mode this roster feeds.
- [web-app](../../bundle/web-app/README.md) - the bundle that mounts this service and the composer action.

<a id="model-experience"></a>
## Model Experience

None, as this remote service registers no prompt, tool, or schema.

#### KV Cache effect

No model request carries the roster or a device token, so pairing and revocation cannot change the prompt prefix or its cache.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No expiry on a device token** - a paired device keeps its credential until someone revokes it; the browser cookie expires on `cookieMaxAgeDays`, but the next link exchange mints a new one.
- **Revocation is process-local** - the running server drops the token immediately; another process reading the same record (a CLI in a second process) is not re-read until the plugin reloads.
- **No rate limit or audit trail** - tokens are 32 random bytes, so guessing is infeasible, but failed attempts are not counted and connections are not logged.
- **Pairing requires a reachable address** - a loopback `baseUrl` produces a link only this machine can open.

<a id="dev-note"></a>
### Dev Note

The composer action reads `getState` on mount and while its popup is open. The trigger shows a dot when at least one device is paired, and every mutation reloads the roster so two open surfaces stay consistent.
