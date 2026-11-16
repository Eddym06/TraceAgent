# Agent Note: The public tunnel belongs to remote access

Status: implemented

## Problem

Pairing a phone worked only when the phone could reach the server, and reaching it from another network was the operator's manual job: start `cloudflared tunnel --url http://127.0.0.1:3081` in a terminal, copy the printed `trycloudflare.com` hostname into `traceagent web --trusted-host <host> --public-url https://<host>`, and remember to kill the tunnel afterwards. Three things went wrong with that shape.

The tunnel outlived the thing that needed it. A `cloudflared` started outside the harness stayed up after the server exited, so an installation nobody was watching remained reachable. Turning remote access off in the popup could not turn the tunnel off, because the popup did not know it existed.

The hostname could not be configured. The `/api` Host/Origin fence reads `trustedHosts` at load, and a quick tunnel invents its hostname when the child starts, so the fence rejected the very origin the pairing link named. The only workaround was restarting the server with the flag after each tunnel start — which also changed the launch token and signed every open browser out.

The two halves disagreed about the address. `publicUrl` was static configuration while the tunnel was a process, so a pairing link could name a dead hostname.

## Decision

The tunnel lives inside `@eddym06/traceagent-host-remote-access`, not in a package of its own. The popup that pairs the device is the surface that turns the tunnel on, and the gateway that owns the device roster is the only place that knows which origin a pairing link should use. A separate tunnel package would have had to duplicate the popup section, the link construction, and the trust registration to be useful.

### One managed child per public path

`src/tunnel.ts` resolves a launch from the `tunnel` config and the port the web server is bound to, then spawns it through `ctx.subprocess` with `hostBinaryContainment()`. The defaults are Cloudflare's quick tunnel, which needs no account: `cloudflared tunnel --url http://127.0.0.1:{port} --no-autoupdate`, with `https://[a-z0-9-]+\.trycloudflare\.com` as the origin pattern. `command`, `args`, `urlPattern`, `startTimeoutMs`, and `graceMs` are config fields; a deployment running another tunnel names its own command and pattern instead of matching whichever URL appears in diagnostics.

The child is the whole lifetime of the public path. `TunnelProcess` reads the origin from either output stream, keeps a bounded tail for diagnostics, and exposes `exited`, `log`, and `stop`. `stop()` terminates the managed range and waits for quiescence. Because the range belongs to the subprocess provider, disposing that provider — which happens when the plugin's fiber is disposed — terminates the child too, so a server crash cannot leave a public path behind.

### Runtime trust, withdrawn with the tunnel

The fence gained `ctx.connection.trustAuthority(authority): () => void`. It validates the entry as a bare `host[:port]`, refcounts repeated grants of the same authority, and returns a disposer that withdraws only that grant; configured `trustedHosts` entries are never removed. `HostConnectionService` keeps the live grants beside the configured array and passes the concatenation to `isTrustedApiRequest`, so a hostname known only at runtime joins the same fence every other authority uses.

### An epoch so a stop wins every race

Every start and stop bumps `tunnelEpoch`. `startTunnel` records the epoch before spawning; when the origin arrives it compares the epoch and, if a stop happened meanwhile, ends the child it just opened and reports the tunnel as off. What the operator turned off never stays exposed, including the window between clicking off and the origin appearing. Concurrent `startTunnel` calls share one in-flight promise instead of spawning two children.

A tunnel that dies on its own withdraws the fence grant, clears the public origin, and reports `status: 'error'` with the child's last output line. The popup polls `getState` every four seconds while it is open, so the switch stops claiming the tunnel is up without waiting for another click.

### The live origin outranks configured ones

`reachability()` prefers the running tunnel's origin over `publicUrl`, which is preferred over the caller's own origin and then the bound address. Pairing links and the QR code are built from that same value, so they name the tunnel while it runs and fall back when it stops.

### Load-time validation

`assertTunnelConfig` compiles the origin pattern and validates the timings when the plugin loads, so a pattern that could never match fails the profile instead of the first click. A build without a subprocess provider keeps loading: `getState` reports `tunnelAvailable: false` and the popup disables the switch with the reason.

## Alternatives considered

**A separate `host-tunnel` package.** Rejected: the tunnel is only useful together with the device roster, and splitting it would duplicate the popup section, the pairing-link origin, and the trust registration.

**Static `trustedHosts` for a pre-provisioned hostname.** Rejected as the default because it needs an account, a named tunnel, and a config edit before the first phone can connect; the quick tunnel is the zero-setup path. The same `tunnel` keys express the named tunnel when a deployment wants a stable hostname.

**Rewriting `publicUrl` at runtime instead of a second source.** Rejected: `publicUrl` is deployment configuration, and mutating it would make the configured value and the live one indistinguishable after a stop.

**An automatic restart loop for the child.** Rejected for now: a quick tunnel restarts under a new hostname, so a silent restart would invalidate the link the operator just shared. Reporting the failure and letting a person decide keeps the address the popup shows honest.

**Killing the child by pid from the gateway.** Rejected: `ctx.subprocess` owns the managed range, including descendants and the Windows job object, and duplicating that signalling would be a second, weaker implementation.

## Consequences

- The tunnel hostname changes on every start. A paired phone keeps its session — tokens are stored, not derived from the hostname — but the link it holds stops resolving, so the popup tells the operator to open the fresh link after each start. A named tunnel is the stable alternative through the same config keys.
- While the tunnel is on, the installation is reachable by anyone holding a pairing link. The popup says so, and the device token remains the only credential.
- `cloudflared` must be installed and on `PATH` (or named by absolute path in `command`). A missing binary surfaces as a failed start with the provider's message.
- The plugin now depends on `@eddym06/traceagent-subprocess` and on the host face of `client-connection`; profiles that omit the subprocess provider keep working with the tunnel disabled.
- A start that never prints an origin is bounded by `startTimeoutMs` and then terminated, so a hung child cannot keep the popup waiting indefinitely.
- No automatic restart and no traffic accounting: the tunnel is a reachability path, not an exposure policy, and the device roster stays the authority for who may use it.
