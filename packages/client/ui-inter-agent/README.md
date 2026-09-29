---
description: "InterAgent icon in the composer of the traceagent web client, next to the access selector, opening a popup that generates the private link between agent platforms or joins one."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-inter-agent

English | [中文](README.zh.md)

## Summary

A small network icon sits beside the access selector in the composer. It opens the **InterAgent** popup, where this platform either generates a private link for another platform to join, or pastes another platform's link to join it. The popup shows the link with a copy button, whether it is reachable only from this machine, and the roster with each member's role. The icon carries a green dot while a link is active. The popup reads and writes through the `interAgentLink` Remote.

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

Look for the icon in the composer's tool row, right after **Full access**. Selecting it opens the popup; the icon reads the link phase once when the page loads, and the popup refreshes it every four seconds while it is open.

### Sharing a link

On **Share a link**, **Generate link** asks the host for a private link. The popup then shows the link with a **Copy** button and a note: when the link points at a loopback address it warns that it works only on this machine, and otherwise it says platforms on the same network can join. **Stop sharing** closes the link.

### Joining a link

On **Join a link**, paste the other platform's link and press **Connect**. A refusal, such as a closed invitation or an unreachable platform, is shown under the field. Once joined, the popup shows **Joined** and a **Disconnect** button.

### The roster

While a link is active the popup lists every member, marks this platform as **You**, and marks the earliest member as **Leader**.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The plugin registers one entry in the `conversation.input.left` slot, which the composer renders right after the access selector, and injects four callbacks — state, open, close, join — that each call the `interAgentLink` Remote and turn a failed result into a thrown error. The component owns only view state and the pasted text; everything else is re-read from the host.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Plugin entry: dictionaries, slot registration, and the four Remote callbacks |
| [`src/client/InterAgentAction.tsx`](src/client/InterAgentAction.tsx) | The trigger and the popup |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Chinese dictionaries |
| [`src/index.ts`](src/index.ts) | Inert Host loader entry |
| — | No runtime invariant companion is published; the action holds no state beyond the host's answer. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [InterAgent link service](../../host/inter-agent-link/README.md) — the Remote this action calls and the join route.
- [InterAgent seam vocabulary](../../experimental/inter-agent/README.md) — the platform and roster vocabulary behind the roster view.
- [Conversation UI](../ui-conversation/README.md) — the composer that renders the slot.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side composer action that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Identity and roster only** — connecting platforms does not yet share edits or locks.
- **The link must be reachable** — a loopback link works only on the same machine.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
