# Agent Note: The public tunnel belongs to remote access

Status: implemented

## Problem

Pairing a phone worked only when the phone could reach the server, and reaching it from another network was the operator's manual job: start `cloudflared tunnel --url http://127.0.0.1:3081` in a terminal, copy the printed `trycloudflare.com` hostname into `traceagent web --trusted-host <host> --public-url https://<host>`, and remember to kill the tunnel afterwards. Three things went wrong with that shape.

The tunnel outlived the thing that needed it. A `cloudflared` started outside the harness stayed up after the server exited, so an installation nobody was watching remained reachable. The popup that paired the phone could not turn the tunnel off, because it did not know it existed.

The hostname could not be configured. The `/api` Host/Origin fence reads `trustedHosts` at load, and a quick tunnel invents its hostname when the child starts, so the fence rejected the very origin the pairing link named. The only workaround was restarting the server with the flag after each tunnel start — which also changed the launch token and signed every open browser out.

The two halves disagreed about the address. `publicUrl` was static configuration while the tunnel was a process, so a pairing link could name a dead hostname.

## Decision

The tunnel lives inside `@eddym06/traceagent-host-remote-access`, not in a package of its own. The popup that pairs the device is the surface that opens the tunnel, and the gateway that owns the device roster is the only place that knows which origin a pairing link should use. A separate tunnel package would have had to duplicate the popup section, the link construction, and the trust registration to be useful.

### The roster decides the tunnel, not a switch

Pairing creates the device and the public path in one step: `pairDevice` resolves the link's base address first, opening the tunnel when the deployment configures no `publicUrl`, and only then mints the token and builds the URL. The QR code and the copy row therefore carry the `trycloudflare.com` address itself, not a local one the phone could not open. Revoking the last device closes the tunnel, because a public path with nothing paired is exposure with no user.

A second link reuses the running tunnel rather than spawning another child, so the address a phone already holds keeps working while its neighbour is paired. A tunnel that cannot start does not fail the pairing: `tunnelState` carries the reason, the popup renders it in the tunnel line, and the link falls back to whatever address the server is reachable at — the same address a build without a subprocess provider produces.

### One managed child per public path

`src/tunnel.ts` resolves a launch from the `tunnel` config and the port the web server is bound to, then spawns it through `ctx.subprocess` with `hostBinaryContainment()`. The defaults are Cloudflare's quick tunnel, which needs no account: `cloudflared tunnel --url http://127.0.0.1:{port} --no-autoupdate`, with `https://[a-z0-9-]+\.trycloudflare\.com` as the origin pattern. `command`, `args`, `urlPattern`, `startTimeoutMs`, and `graceMs` are config fields; a deployment running another tunnel names its own command and pattern instead of matching whichever URL appears in diagnostics.

The child is the whole lifetime of the public path. `TunnelProcess` reads the origin from either output stream, keeps a bounded tail for diagnostics, and exposes `exited`, `log`, and `stop`. `stop()` terminates the managed range and waits for quiescence. Because the range belongs to the subprocess provider, disposing that provider — which happens when the plugin's fiber is disposed — terminates the child too, so a server crash cannot leave a public path behind.

### Runtime trust, withdrawn with the tunnel

The fence gained `ctx.connection.trustAuthority(authority): () => void`. It validates the entry as a bare `host[:port]`, refcounts repeated grants of the same authority, and returns a disposer that withdraws only that grant; configured `trustedHosts` entries are never removed. `HostConnectionService` keeps the live grants beside the configured array and passes the concatenation to `isTrustedApiRequest`, so a hostname known only at runtime joins the same fence every other authority uses.

### An epoch so a revocation wins every race

Every start and close bumps `tunnelEpoch`. The start records the epoch before spawning; when the origin arrives it compares the epoch and, if the last device was revoked meanwhile, ends the child it just opened and leaves the tunnel off. A roster with nothing paired never stays exposed, including the window between the last revocation and the origin appearing. Concurrent pairings share one in-flight start instead of spawning two children.

A tunnel that dies on its own withdraws the fence grant, clears the public origin, and reports `status: 'error'` with the child's last output line. The popup polls `getState` every four seconds while it is open, so the line stops claiming the tunnel is up without waiting for the next pairing.

### The live origin outranks configured ones

`reachability()` prefers the running tunnel's origin over `publicUrl`, and `baseFor()` returns it before considering the origin the caller browses through, which would otherwise be `127.0.0.1` on a desktop. Pairing links and the QR code are built from that same value, so they name the tunnel while it runs and fall back when it stops.

### Load-time validation

`assertTunnelConfig` compiles the origin pattern and validates the timings when the plugin loads, so a pattern that could never match fails the profile instead of the first pairing. A build without a subprocess provider keeps loading and keeps pairing: `getState` reports `tunnelAvailable: false` and the popup says the link only works on the operator's own network.

## Alternatives considered

**A separate `host-tunnel` package.** Rejected: the tunnel is only useful together with the device roster, and splitting it would duplicate the popup section, the pairing-link origin, and the trust registration.

**A tunnel switch beside the pairing form.** Rejected: it is a second control for one lifetime. A switch could leave the tunnel running with nothing paired, or off while a phone held a link that no longer resolved, and the operator had to remember both. Opening it with the first link and closing it with the last revocation makes the roster the single answer to "is this installation exposed?".

**Static `trustedHosts` for a pre-provisioned hostname.** Rejected as the default because it needs an account, a named tunnel, and a config edit before the first phone can connect; the quick tunnel is the zero-setup path. The same `tunnel` keys express the named tunnel when a deployment wants a stable hostname.

**Rewriting `publicUrl` at runtime instead of a second source.** Rejected: `publicUrl` is deployment configuration, and mutating it would make the configured value and the live one indistinguishable after a stop.

**An automatic restart loop for the child.** Rejected for now: a quick tunnel restarts under a new hostname, so a silent restart would invalidate the link the operator just shared. Reporting the failure and letting a person create a fresh link keeps the address the popup shows honest.

**Killing the child by pid from the gateway.** Rejected: `ctx.subprocess` owns the managed range, including descendants and the Windows job object, and duplicating that signalling would be a second, weaker implementation.

## Consequences

- The tunnel hostname changes every time one opens. A paired phone keeps its session — tokens are stored, not derived from the hostname — but the link it holds stops resolving, so a new pairing is what hands out a working address. A named tunnel is the stable alternative through the same config keys.
- While at least one device is paired, the installation is reachable by anyone holding a pairing link. The device token remains the only credential, so revocation is the way to end that exposure.
- `cloudflared` must be installed and on `PATH` (or named by absolute path in `command`). A missing binary surfaces as a tunnel-line reason while the link still names the bound address.
- The plugin now depends on `@eddym06/traceagent-subprocess` and on the host face of `client-connection`; profiles that omit the subprocess provider keep pairing with no tunnel.
- A pairing that never gets an origin is bounded by `startTimeoutMs` and then terminated, so a hung child cannot keep the popup waiting indefinitely.
- No automatic restart and no traffic accounting: the tunnel is a reachability path, not an exposure policy, and the device roster stays the authority for who may use it.
