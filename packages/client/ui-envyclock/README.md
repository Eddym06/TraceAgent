---
description: "The browser side of EnvyClock: the private form that takes over the composer when an agent needs a key or password, and the Settings list of what is stored, for users and Web client maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-envyclock

## Summary

This package shows EnvyClock in the Web client and the desktop app. When an agent asks for an API key, a password, or another personal value, a form replaces the message box: it says why the value is needed, where it may be used, and has one hidden field per value. A Settings section lists what is stored, without the values, and deletes entries. What the user types stays in the open form until it is saved and is not kept anywhere else in the browser.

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

The `web-app` bundle mounts it together with [envyclock](../../credentials/envyclock/README.md) and [envyclock-manager](../../host/envyclock-manager/README.md).

### The form

Each field shows the value's name, its purpose, whether it is for this project or every project, and the sites it may be sent to; a site added to a stored value is marked as new. A stored value can be kept by leaving its field empty. A pasted private key keeps its lines and shows only how many there are. One switch lets commands use the values without asking, and it is off unless the user turned it on before. The form can be collapsed to read the conversation, and declined.

### The Settings section

Settings → EnvyClock lists each value's label, name, purpose, scope, sites, and date. Deleting takes two presses. New values come only from the form an agent shows.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The `envyclock/request` Remote waterfall becomes a `PendingForm`, published as the session's pending interaction and matched by one entry of the `conversation.composer` chain. The typed values are component state only: there is no store, no draft, and no copy on the `PendingForm`, so unmounting the form drops them. That is why, unlike a question's draft, they do not survive switching to another session. The answer travels over the client's authenticated connection to the Host.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registration and the request's lifetime |
| [`src/client/contract.ts`](src/client/contract.ts) | `PendingForm` and the form's props |
| [`src/client/EnvyClockForm.tsx`](src/client/EnvyClockForm.tsx) | The form |
| [`src/client/EnvyClockSection.tsx`](src/client/EnvyClockSection.tsx) | The Settings section |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [EnvyClock subsystem page](../../../docs/subsystems/envyclock.md) — the request and answer types.
- [ui-user-questions](../ui-user-questions/README.md) — the composer takeover for ordinary questions.
- [ui-approval](../ui-approval/README.md) — shows the questions about using a stored value.

-----

<a id="model-experience"></a>
## Model Experience

None directly: the form's answer goes to the vault, and [tool-envyclock](../../credentials/tool-envyclock/README.md) owns what the model sees.

#### KV Cache effect

None; this package adds nothing to a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Typed values are lost when the form goes away.** Switching sessions, reloading, or crossing the phone layout width starts the form empty.
- **The browser is the user's own.** A browser extension that reads pages can read the form, and a browser may offer to save the value; the desktop app has neither.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. Registrations are effects owned by their registries, and a pending form settles once through its promise.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
