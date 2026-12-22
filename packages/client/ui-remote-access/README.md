---
description: "Phone icon in the traceagent web composer, next to the access selector, opening a popup that guides a person through Tailscale on the computer and the phone, pairs the phone with its own token, and lists the devices already paired."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-remote-access

English | [中文](README.zh.md)

## Summary

A phone icon sits beside the access selector in the composer. It opens a popup that walks a person from nothing installed to their phone opening this server: Tailscale on the computer, Tailscale on the phone, then a QR code. It also offers a temporary public tunnel as the other way to connect, and lists every paired device with a **Revoke** button. The icon carries a green dot while at least one device is paired.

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

Look for the phone icon in the composer's tool row. The popup reads the state when the page loads, every three seconds while it is open, and after every change, so an installation or a sign-in done outside TraceAgent appears without a restart.

### The three steps

| Step | What the popup shows |
|---|---|
| This computer | Not installed (download link), not running, signed out (**Sign in**, or an account already on this machine), waiting for an administrator, disconnected (**Connect**), starting, MagicDNS off, or the signed-in account and this machine's tailnet name with **Change account** |
| The phone | The phones the tailnet already has and whether each is connected, or how to add one |
| Open TraceAgent | A device name and **Show QR**; the page Tailscale asks to approve HTTPS on the first time; a warning when another program holds the HTTPS port |

**Change account** switches to another account on the machine, adds one, or signs out, and warns that links opened under the previous address stop working.

### Other ways to connect

The collapsed section offers a temporary Cloudflare tunnel, labelled as changing its address on every start, and, when the server is already reachable at a network address, a link for that address.

### Revoking a device

Each row in **Paired devices** carries the device name, the pairing date, and **Revoke**. Revoking deletes that device's record and token, so the phone is refused at its next request while every other device keeps its session. Revoking the last device closes the tunnel and removes the tailnet publication.

## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers one `conversation.input.left` entry with id `remote-access` and its own locale namespace. The injected face wraps four Remote calls and turns a transport failure into a thrown error. Refusals carry a code that the popup words in the reader's language; a CLI failure is shown in Tailscale's own words. The popup renders the host's state and never infers it, so every step it shows is one the host observed.

### Source map

| File | Contents |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Slot registration and the injected Remote face |
| [`src/client/RemoteAccessAction.tsx`](src/client/RemoteAccessAction.tsx) | Trigger, popup, other routes, and roster |
| [`src/client/TailnetSteps.tsx`](src/client/TailnetSteps.tsx) | The three guided steps and the account panel |
| [`src/client/PairingLink.tsx`](src/client/PairingLink.tsx) | QR code and copyable link |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Spanish copy |
| [`tests/remote-access.client.spec.tsx`](tests/remote-access.client.spec.tsx) | Pairing, revocation, every Tailscale state, account changes, plugin registration |

</details>

<a id="further-exploration"></a>
## Further Exploration

- [host-remote-access](../../host/remote-access/README.md) - tokens, the persisted roster, and revocation.
- [web-app](../../bundle/web-app/README.md) - the bundle that mounts this action.

<a id="model-experience"></a>
## Model Experience

None, as this browser-side composer action registers no prompt, tool, or schema.

#### KV Cache effect

The popup, the roster, and the pairing link never enter a model request, so pairing a device cannot change the prompt prefix or its cache.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The QR carries the secret link** - anyone who photographs the screen can pair their own device with that token; treat the popup like a password prompt.
- **No rename or expiry** - a device keeps the name it was given and its credential until it is revoked.
- **The phone step cannot see a phone before it joins the tailnet** - it lists what Tailscale reports.
- **The temporary tunnel address changes per start** - a quick tunnel has no stable name.

<a id="dev-note"></a>
### Dev Note

The popup is a generic confirmation surface: the trigger, the link row, and the roster come from the shared primitives, and the package owns no host-side behavior. No runtime invariant companion is published because every rendered state derives directly from the host `getState` snapshot without independent local projections.
