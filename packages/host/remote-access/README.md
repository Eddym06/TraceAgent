---
description: "Remote service that pairs a phone or another browser with this installation — one token per device, a persisted roster, revocation, and the tailnet publication or public tunnel that carries it — behind the remote-control composer action."
kind: "package-reference"
---

# @eddym06/traceagent-host-remote-access

English | [中文](README.zh.md)

## Summary

The `remoteAccess` Remote is this installation's device roster for phone control, plus the address a phone opens. The main route is Tailscale: the server keeps listening on loopback and `tailscale serve` puts a stable HTTPS address in front of it that only the tailnet's devices reach. A Cloudflare quick tunnel is the temporary alternative. Pairing creates a device with its own token and returns the root URL that carries it; revoking deletes the record, so that phone is refused while every other device keeps working.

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

Mount `@eddym06/traceagent-host-remote-access` in a profile that serves the web client and has the web server; the `web-app` bundle already does. Clients call four Remote methods under the `remoteAccess` namespace:

| Method | Effect |
|---|---|
| `getState` | Returns the address a link would use, the paired devices, the tunnel, and where this machine stands with Tailscale (`tailnet`). |
| `pairDevice` | Takes the route (`via`): `tailscale` publishes this server first, `tunnel` opens the public tunnel, `direct` uses the configured or browsed address. Creates one device and returns its link; a route that cannot carry it creates none. |
| `revokeDevice` | Removes one device. The last removal closes the tunnel and removes the publication. |
| `tailnetAction` | `sign-in`, `connect`, `switch` (with an account id), `sign-out`, `publish`, `replace` (take a busy HTTPS port), or `cancel` a waiting command. |

A refused call returns `ok: false` with an `error` string and, for Tailscale refusals, a `code`.

### The pairing link

The link is `<base>/?token=<device token>`. For `tailscale` the base is `https://<machine>.<tailnet>.ts.net`, which does not change between starts. For `tunnel` it is the tunnel's origin. For `direct` it is the origin the caller browses through when another device could open it, otherwise the `publicUrl` config (set with `--public-url`), otherwise the web server's own address.

### Tailscale

The host runs the `tailscale` CLI through `ctx.subprocess`, found on PATH or in the installer's folder. Each reading is `status --json`, `switch --list --json`, and `serve status --json`; nothing is cached, so an installation or sign-in done elsewhere shows on the next reading. `login`, `up`, and a first `serve` that needs HTTPS allowed print a page and wait: the state reports it as `pending` until the person finishes, cancels, or `pendingTimeoutMs` passes. An abandoned `login` switches back to the previous account.

The port is published with `tailscale serve --bg --https=443 http://127.0.0.1:<port>`. A port that already serves something else, or that is public through Funnel, is reported as `port-taken` and left alone unless the person replaces it. The published port is recorded, so a later run on another port (the desktop app listens on a random one) moves the entry. While `serve` points at this server, its tailnet name is accepted by the `/api` Host/Origin fence; `serve` keeps the `Host` header and sends `x-forwarded-proto: https`, so the session cookie is marked `Secure`.

The `tailscale` config keys are `command`, `httpsPort`, `commandTimeoutMs`, `urlTimeoutMs`, `pendingTimeoutMs`, `graceMs`, and `authUrlPattern`.

### Trust

The token is the device's credential, 32 random bytes compared in constant time by `client-connection`. Treat the link like a password: anyone who opens it becomes that device. One link per device keeps revocation meaningful; revoking one phone never signs out the others or the desktop session.

### The temporary tunnel

Pairing with `via: tunnel` opens the public tunnel. The plugin spawns `cloudflared tunnel --url http://127.0.0.1:<port> --no-autoupdate` through `ctx.subprocess`, reads the printed `https://<name>.trycloudflare.com` origin, and adds that hostname to the `/api` Host/Origin fence for as long as the tunnel runs. The link and QR then name the tunnel, and the session cookie is marked `Secure` because the tunnel terminates HTTPS. A quick tunnel needs no account or login.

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
| [`src/tailscale.ts`](src/tailscale.ts) | CLI location, `--json` parsing, `serve` judgement |
| [`src/tailnet.ts`](src/tailnet.ts) | State, waiting commands, publication, `/api` grant |
| [`src/types.ts`](src/types.ts) | Wire types shared with the composer action |
| [`tests/gateway.spec.ts`](tests/gateway.spec.ts) | Roster reads, pairing, revocation, reachability, tunnel lifetime |
| [`tests/tunnel.spec.ts`](tests/tunnel.spec.ts) | Launch resolution and load-time validation |
| [`tests/tailnet.spec.ts`](tests/tailnet.spec.ts) | Every Tailscale state and change, against a fake CLI |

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
- **The publication outlives the server** - `tailscale serve --bg` keeps the entry after TraceAgent exits, so the tailnet address answers with a proxy error until it runs again, and another program that later takes the same loopback port would be reachable from the tailnet until the entry is removed.
- **A tailnet change made outside TraceAgent** - the `/api` grant follows it at the next reading, not at once.
- **Linux may refuse `serve` without an operator** - the CLI asks for `sudo tailscale set --operator=$USER`; its message is shown as it is.
- **The tunnel hostname changes on every start** - a quick tunnel has no stable name, so a phone keeps its session but needs the link from a fresh pairing after the tunnel restarts. The tailnet route or a named Cloudflare tunnel (same `tunnel` keys) is stable.
- **The tunnel is not restarted automatically** - if `cloudflared` exits, the popup reports it and the next created link opens a new one.

<a id="dev-note"></a>
### Dev Note

The composer action reads `getState` on mount and while its popup is open. The trigger shows a dot when at least one device is paired, and every mutation reloads the roster so two open surfaces stay consistent. The popup polls `getState`, so a tunnel that dies on its own shows up within one refresh instead of waiting for the next pairing. No runtime invariant companion is published because the device roster and tunnel state are single-owner in-memory records serialized through the credential store.
