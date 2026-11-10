---
description: "Phone icon in the traceagent web composer, next to the access selector, opening a popup that pairs a phone or another browser with its own token and lists the devices already paired."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-remote-access

English | [中文](README.zh.md)

## Summary

A phone icon sits beside the access selector in the composer. It opens the **Remote control** popup, where this installation pairs a phone or another browser: name the device, press **Create link**, and open the printed link on that device. The popup shows whether the link is reachable from the network, the link with a copy button, and every paired device with the date it was paired and a **Revoke** button. The icon carries a green dot while at least one device is paired. The popup reads and writes through the `remoteAccess` Remote.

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

Look for the phone icon in the composer's tool row. Selecting it opens the popup; the icon reads the roster once when the page loads, and the popup reloads it every four seconds while it is open and immediately after every pairing or revocation.

### Pairing a device

Type a name and press **Create link**. The popup shows the link with a **Copy** button, a styled QR code that opens the same link, and the note that the link acts as that device's password. When the link points at a loopback address the popup warns that it works only on this machine; otherwise it says the link is reachable from the network. Open the link on the phone, or scan the code, to sign that device in; it then sees the same sessions as this browser.

### Revoking a device

Each row in **Paired devices** carries the device name, the pairing date, and **Revoke**. Revoking deletes that device's record and token, so the phone is refused at its next request while every other device and this browser keep their sessions.

## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin registers one `conversation.input.left` entry with id `remote-access` and its own locale namespace. The injected face wraps three Remote calls and turns a transport failure into a thrown error, which the popup shows as its unavailable notice; refusals carried by the Remote (`ok: false`) are shown inline with their reason. The trigger's dot is derived from the roster length, and the roster is reloaded on open, on a four-second timer, and after each mutation.

### Source map

| File | Contents |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Slot registration and the injected Remote face |
| [`src/client/RemoteAccessAction.tsx`](src/client/RemoteAccessAction.tsx) | Trigger and popup |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Spanish copy |
| [`tests/remote-access.client.spec.tsx`](tests/remote-access.client.spec.tsx) | Pairing, revocation, copy, refresh, plugin registration |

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
- **Desktop-first layout** - the popup is sized for the composer; the wider mobile shell is a separate change.

<a id="dev-note"></a>
### Dev Note

The popup is a generic confirmation surface: the trigger, the link row, and the roster come from the shared primitives, and the package owns no host-side behavior.
