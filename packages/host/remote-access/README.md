---
description: "Remote service that pairs a phone or another browser with this installation — one token per device, a persisted roster, revocation, and the public tunnel that carries it — behind the remote-control composer action."
kind: "package-reference"
---

# @eddym06/traceagent-host-remote-access

English | [中文](README.zh.md)

## Summary

The `remoteAccess` Remote is this installation's device roster for phone control, plus the public tunnel a phone on another network needs. Pairing creates a device with its own token, opens the tunnel when the deployment has no configured public address, and returns the root URL that carries the token; opening it on the phone exchanges the token for a cookie bound to that device. Revoking deletes the record and unregisters the token, so that phone is refused while every other device keeps working, and revoking the last one closes the tunnel.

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
| `getState` | Returns the address a pairing link would use, whether that address is reachable only from this machine, every paired device, the tunnel's state, and whether this build can open one. |
| `pairDevice` | Opens the public tunnel when this deployment has no configured public address, then creates one device with its own token and returns the link to open on it. The label defaults to `defaultLabel` and then to `Remote device`. |
| `revokeDevice` | Removes one device. Its token stops exchanging and its existing cookies stop verifying at the next request; removing the last device also closes the tunnel. |

A refused call returns `ok: false` with an `error` string instead of throwing, so the popup shows the reason inline.

### The pairing link

The link is `<base>/?token=<device token>`. `base` is the running tunnel's origin; otherwise the origin the caller is browsing through when the request names one, so a desktop opened over a tailnet hands the phone that same address; otherwise it comes from the `publicUrl` config, then from the web server's own address, using this machine's first non-internal IPv4 address when the server listens on every interface. A configured `publicUrl` (set with `--public-url`) wins over a loopback origin: opening the desktop on `127.0.0.1` then still prints a link a phone can open. A link built on a loopback address works only on this machine, and `getState` reports that as `reach: local` so the popup can say so. A phone on another network needs the server reachable there: create the link (which opens the built-in tunnel), or reach it through a tailnet or an all-interface bind with the matching `trustedHosts` authority.

### Trust

The token is the device's credential, 32 random bytes compared in constant time by `client-connection`. Treat the link like a password: anyone who opens it becomes that device. One link per device keeps revocation meaningful; revoking one phone never signs out the others or the desktop session.

### Reaching a phone on another network

Creating a link is what opens the public tunnel, unless the deployment configures a `publicUrl` or tailnet address of its own. The plugin spawns `cloudflared tunnel --url http://127.0.0.1:<port> --no-autoupdate` through `ctx.subprocess`, reads the printed `https://<name>.trycloudflare.com` origin, and adds that hostname to the `/api` Host/Origin fence for as long as the tunnel runs. The pairing link and QR then name the tunnel instead of `127.0.0.1`, and the session cookie is marked `Secure` because the tunnel terminates HTTPS. A quick tunnel needs no account or login.

The tunnel lives while at least one device is paired: a second link reuses the running tunnel, revoking one device leaves it up, and revoking the last device ends it. The hostname is ephemeral, so a tunnel opened after a stop prints a new address while the devices stay paired; share the link a fresh pairing returns. While it runs the tunnel is public, and the device token is the only credential, so revoke devices you no longer use instead of leaving them paired.

The launch is configurable per deployment; the defaults are Cloudflare's quick tunnel:

```yaml
- id: remote-access
  name: '@eddym06/traceagent-host-remote-access'
  config:
    tunnel:
      command: cloudflared
      args: ['tunnel', '--url', 'http://127.0.0.1:{port}', '--no-autoupdate']
      urlPattern: 'https://[a-z0-9-]+\.trycloudflare\.com'
      startTimeoutMs: 30000
      graceMs: 5000
```

`{port}` becomes the port the web server is bound to. `urlPattern` is matched against the child's output and its first match is the public origin, so another tunnel names its own shape. An invalid pattern or a non-positive timing fails the plugin load instead of the first pairing. Without a subprocess provider the popup says a link only works on the operator's own network, `getState` reports `tunnelAvailable: false`, and pairing still returns a link.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The service is the roster; `client-connection` is the verifier. On plugin load the persisted record is read first, and each device's token is registered with the Connection service before the gateway answers its first call, so a phone paired in an earlier run authenticates from its first request. Pairing writes the record through the credential store's serialized write path and only then publishes the device in memory and to Connection; a failed write leaves the roster untouched. Revocation writes the smaller roster first, then unregisters the token, so a phone never keeps access after the record that names it is gone.

### Tunnel lifetime

One `TunnelProcess` owns the child. `pairDevice` resolves the launch from config and the bound port, spawns through `ctx.subprocess` with `hostBinaryContainment()`, and waits for the origin pattern in the child's output under `startTimeoutMs`; a child that exits first leaves the pairing on the bound address and reports its last output line. The public hostname joins the request fence through `ctx.connection.trustAuthority(host)`, which returns a disposer, so the fence never grows by a name nobody withdrew. The live tunnel origin outranks both the caller's origin and `publicUrl` when a link is built.

Every start and stop bumps an epoch. A start that finishes after the last device was revoked sees the mismatch, ends its own child, and leaves the tunnel off: a roster with nothing paired never stays exposed. A child that dies on its own withdraws the fence grant and reports `status: 'error'` with its last output line. Disposing the plugin stops the child, and the subprocess provider terminates any managed range it still holds, so a crash of the server never leaves a public path behind.

### Source map

| File | Contents |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config`, load-time tunnel validation, and the load-then-provide `apply` |
| [`src/gateway.ts`](src/gateway.ts) | `RemoteAccessGateway`, the credential record, reachability, tunnel lifetime |
| [`src/tunnel.ts`](src/tunnel.ts) | Tunnel config and spec resolution, the child process, origin parsing |
| [`src/types.ts`](src/types.ts) | Wire types shared with the composer action |
| [`tests/gateway.spec.ts`](tests/gateway.spec.ts) | Roster reads, pairing, revocation, reachability, tunnel lifetime |
| [`tests/tunnel.spec.ts`](tests/tunnel.spec.ts) | Launch resolution and load-time validation |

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
- **Pairing requires a reachable address** - a loopback `baseUrl` produces a link only this machine can open; the tunnel is what makes it reachable elsewhere, and a build without a subprocess provider has none.
- **The tunnel hostname changes on every start** - a quick tunnel has no stable name, so a phone keeps its session but needs the link from a fresh pairing after the tunnel restarts. A named Cloudflare tunnel or a tailnet is the stable alternative, configured through the same `tunnel` keys.
- **The tunnel is not restarted automatically** - if `cloudflared` exits, the popup reports it and the next created link opens a new one.

<a id="dev-note"></a>
### Dev Note

The composer action reads `getState` on mount and while its popup is open. The trigger shows a dot when at least one device is paired, and every mutation reloads the roster so two open surfaces stay consistent. The popup polls `getState`, so a tunnel that dies on its own shows up within one refresh instead of waiting for the next pairing. No runtime invariant companion is published because the device roster and tunnel state are single-owner in-memory records serialized through the credential store.
