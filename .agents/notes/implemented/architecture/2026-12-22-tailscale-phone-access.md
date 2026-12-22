# Agent Note: Tailscale is how a phone reaches this computer

Status: implemented

## Problem

Phone access opened a Cloudflare quick tunnel. Its address changed on every start, so a phone lost its link after each restart, it dropped at times, and it put a shell-capable server on a public URL. The setup also assumed the person already knew what to install and why.

## Decision

[`@eddym06/traceagent-host-remote-access`](../../../../packages/host/remote-access/README.md) drives the `tailscale` CLI. The server stays bound to loopback and `tailscale serve` publishes it on the machine's tailnet name over HTTPS. The popup reads the CLI and shows the one thing missing: installation, service, sign-in, approval, connection, MagicDNS, HTTPS permission, or a busy port. It offers account switching, adding, and signing out. The quick tunnel stays as an explicit, labelled temporary route; pairing names its route, so nothing public opens by default.

Sign-in and the first HTTPS permission are commands that print a page and wait. They are kept as one pending operation that the state reports, with a deadline, and an abandoned `login` switches back because it leaves the current account when it starts.

The publication is recorded by port. A run that listens elsewhere moves its own entry, and another program's entry or a Funnel one is never replaced without the person asking.

On the phone, a service worker that caches nothing answers an unreachable computer with an explanation and shows notifications, which mobile browsers refuse to do without one. This amends the [mobile presentation note](2026-11-10-mobile-presentation-for-web-shell.md): the worker exists, and still no interface is cached.

## Alternatives considered

**Binding to the local network.** Rejected: plain HTTP on `0.0.0.0` exposes command execution to every device on the Wi-Fi, and a phone browser gives no secure context there.

**Embedding Tailscale (`tsnet`) in the product.** Rejected: it needs a Go sidecar with its own identity and update channel, and the phone still needs the Tailscale app.

**Publishing without being asked.** Rejected: the first link, a person's action, publishes; revoking the last device removes it.

**Web Push for a locked phone.** Deferred: it needs a push subscription store, message encryption, and the browser vendor's push service. Notifications work while the phone page is alive.

## Consequences

The phone needs the Tailscale app signed in to the same tailnet. The publication persists after the server exits, documented as a limitation. Tailscale's CLI output is a dependency: an unknown backend state is reported as an error rather than guessed.

Testing the path on a phone viewport showed that the page could not be typed in: the enlarged touch target of the add button had no positioned button to hold it and covered the whole composer. A click inside a dialog owned by the sidebar also opened the drawer, because React delivers portal clicks to ancestors. Both are fixed with the closed drawer no longer casting its shadow over the screen edge.
