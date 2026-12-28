---
description: "The browser side of EnvyLock: the private form above the composer when an agent needs a key or password, and the Settings list of what is stored, for users and Web client maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-envylock

## Summary

This package shows EnvyLock in the Web client and the desktop app. When an agent asks for an API key, a password, or another personal value, a small card appears above the message box. It says why the value is needed and what saving it allows, and has one hidden field per value. The agent goes on working and the user can go on writing; sending a message closes the card and saves nothing. A Settings section lists what is stored, without the values, and deletes entries. What the user types stays in the page's memory until the form ends.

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

The `web-app` bundle mounts it together with [envylock](../../credentials/envylock/README.md) and [envylock-manager](../../host/envylock-manager/README.md).

### The form

The card shows each value's name and field, and under the field what saving newly allows: the sites it may be sent to, and use in every project. For a stored value it names only the sites that are new. Details has the rest: each value's purpose and whole reach, how the values are protected, and the switch that lets commands use them without asking, which is off unless the user turned it on before. While that switch is on, the card says so with Details closed too.

A stored value can be kept by leaving its field empty. A pasted private key keeps its lines and shows only how many there are. The card can be collapsed to its title, and declined. It never takes the keyboard focus, because the user may be writing. When an agent asks twice, the second form follows the first.

### The Settings section

Settings → EnvyLock lists each value's label, name, purpose, scope, sites, and date. Deleting takes two presses. New values come from the form an agent shows, or from a key typed on the Plugins page.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The `envylock/request` Remote waterfall becomes a `PendingForm`, shown by one entry of the `conversation.input.dock` list, which follows the oldest form of its session. The `PendingForm` keeps the draft in a private field, so it survives a visit to another session, and drops the typed values when it is answered or withdrawn. The form is also published as the session's pending interaction, below approvals and questions, so the sidebar marks the session as waiting without hiding a question that stops the agent. The Host withdraws the form when the user sends a message. The answer travels over the client's authenticated connection to the Host.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registration and the request's lifetime |
| [`src/client/contract.ts`](src/client/contract.ts) | `PendingForm`, the open forms, and the card's props |
| [`src/client/EnvyLockForm.tsx`](src/client/EnvyLockForm.tsx) | The card |
| [`src/client/EnvyLockSection.tsx`](src/client/EnvyLockSection.tsx) | The Settings section |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [EnvyLock subsystem page](../../../docs/subsystems/envylock.md) — the request and answer types.
- [ui-user-questions](../ui-user-questions/README.md) — the composer takeover for ordinary questions.
- [ui-approval](../ui-approval/README.md) — shows the questions about using a stored value.

-----

<a id="model-experience"></a>
## Model Experience

None, as the form's answer goes to the vault and [tool-envylock](../../credentials/tool-envylock/README.md) owns what the model sees.

#### KV Cache effect

None; this package adds nothing to a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Typed values are lost when the page reloads.** The form comes back empty, because nothing typed is stored in the browser.
- **The browser is the user's own.** A browser extension that reads pages can read the form, and a browser may offer to save the value; the desktop app has neither.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. Registrations are effects owned by their registries, and a pending form settles once through its promise.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
