# Agent Note: Device pairing replaces the inter-agent composer seat

Status: implemented

## Problem

The composer's left tool row carried **InterAgent**: a private link that joined other TraceAgent platforms into one roster, with leader/follower roles and an `interagent/join` handshake. It coordinated platforms with each other; it did not let the person who owns this installation drive it from a phone.

That is the surface people actually asked for. The same installation already serves the whole GUI over HTTP, and `client-connection` already authenticates every `/api` call and WebSocket stream with a signed, authority-bound cookie. What was missing was a way to give **one phone** its own credential, see which devices hold one, and revoke one without touching the desktop session.

The old link also had a security shape that fits its purpose and not this one: a single in-memory invitation token, a roster held in memory, no persistence, and no per-device revocation. Nothing about it survived a restart.

## Decision

Replace both InterAgent packages (`host-inter-agent-link`, `client-ui-inter-agent`) with a remote-access pair that reuses the composer seat:

- `host-remote-access` (`remoteAccess`) creates a device with 32 random bytes as its token, persists the roster in the credential store, and exposes `getState`, `pairDevice`, and `revokeDevice`. The link it returns is `<base>/?token=<device token>`.
- `client-connection` now accepts registered device tokens at the root exchange. The minted cookie payload carries the device id, and `isAuthenticated` refuses a cookie whose device is no longer registered. Revocation is therefore one map deletion for that device, not a secret rotation for everyone.
- The roster is read before the gateway is provided, so a phone paired in an earlier run authenticates from its first request after a restart.
- `secureCookies` (`auto` by default) marks the session cookie `Secure` when a trusted proxy reports HTTPS through `x-forwarded-proto`, so a tunnel or tailnet deployment does not send a plaintext bearer cookie.
- `client-ui-remote-access` keeps the same slot (`conversation.input.left`), the same placement and card chrome, and swaps the icon and copy for a phone: create a link, copy it, scan a styled QR code, see the paired devices, revoke one. The code is drawn from our own module matrix (`qrcode-generator`) rather than an image library: rounded modules, finder rings, a teal-cyan gradient, and the phone mark in the cleared center, with error-correction H making the logo harmless.
- The pairing link uses the **origin the caller is browsing through** (`getState`/`pairDevice` take an optional `baseUrl`), so a desktop opened over a tunnel hands the phone that tunnel address instead of `127.0.0.1`. `client-connection`'s `Secure` cookie follows the same deployment automatically.

The transport stays loopback by default. Reaching a phone on another network remains a deployment choice — a tunnel, a tailnet, or an explicit non-loopback bind with `trustedHosts` — because this API runs shell commands and must not be exposed by default. A `cloudflared` quick tunnel needs no account: it mints an ephemeral HTTPS hostname, and the device token remains the only credential.

## Alternatives considered

**Keep InterAgent and add remote control beside it.** Rejected by the owner's direction: the interconnect surface was not the requested feature, and two adjacent icons for overlapping network stories would mislead. The seat is a scarce, prominent place in the composer.

**One shared signing secret with per-device records.** Rejected: a cookie signed by the process secret carries no independent revocation unless the payload also names a live device, and then the device map is doing the work anyway. Per-device tokens plus a device id in the signed payload is the smaller, clearer mechanism.

**Short pairing codes typed by hand.** Deferred: a 6-8 character code needs rate limiting, lockout, and a one-time redemption window, none of which exist yet. A 32-byte link pasted or shared once is ready now.

**A built-in relay or tunnel.** Rejected for this repository: running a relay means operating a service, owning certificates, and carrying other people's sessions. A tailnet or an identity-aware tunnel does that better and stays outside the product.

## Consequences

The old packages are gone, including the experimental `inter-agent` vocabulary package that no shipped provider used. The composer seat now pairs devices.

Revocation is immediate in the process that owns the roster; a second process reading the same credential record (a CLI) is not re-read until the plugin reloads. There is no rate limit or audit trail on device authentication, and the cookie's `Secure` mode depends on a proxy telling the truth about HTTPS. A phone still needs a reachable address: a loopback `baseUrl` produces a link only this machine can open.
