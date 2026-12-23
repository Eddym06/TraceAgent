---
description: "The browser side of visual change proposals: the user's app Before and After, with Apply, Ask for a change, and Discard, on a computer or a phone, for users and Web client maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-change-proposal

## Summary

This package shows a proposed change in the Web client and the desktop app. The page of the user's own app fills a tab of the right Sidebar; a selector switches between Before and After without moving anything else. Below it, one sentence says what changes, and Apply is the only primary action. On a phone the tab takes the whole screen.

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

The `web-app` bundle mounts it together with [change-proposals](../../session/change-proposals/README.md).

### Comparing

The tab opens by itself when a proposal the user is waiting for becomes ready, on the changed version and at the place that changes. Before and After share size and scroll position, and one fades into the other in 150 ms, or at once when the system asks for less motion. The left and right arrow keys switch too. A second selector shows the page as a computer or a phone sees it; on a phone the phone screen comes first. "See the exact changes" unfolds the text of every file.

### Deciding

| Action | Effect |
|---|---|
| Apply | Writes the change into the project, and offers Undo |
| Ask for a change | Sends what the user writes to the agent, which shows a new version; the earlier one stays available |
| Discard | Leaves the project as it is and tells the agent |

A line above the message box shows the step a proposal is at while it is prepared, and leads to the comparison until the user decides. The tab can cancel it. An app that does not start shows the last lines it printed. A proposal whose files changed in the meantime says so and offers to be made again.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Everything the view shows comes from the `changeProposals` projection, so two windows and a phone agree. Pictures and texts are read through the `changeProposals` Remote when they are needed. Ask for a change goes through the session's `conversation.send()`, the same way as the composer.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registration, and the calls to the Host |
| [`src/client/ProposalBody.tsx`](src/client/ProposalBody.tsx) | The tab: which proposal, its screens, its steps, and its failure |
| [`src/client/Pictures.tsx`](src/client/Pictures.tsx) | Before and After, one over the other |
| [`src/client/Decision.tsx`](src/client/Decision.tsx) | The buttons and notices of each state |
| [`src/client/ExactChanges.tsx`](src/client/ExactChanges.tsx) | The folded text of the change |
| [`src/client/ProposalDock.tsx`](src/client/ProposalDock.tsx) | The line above the message box, which also opens the tab |
| [`src/client/ProposalRow.tsx`](src/client/ProposalRow.tsx) | The `preview_change` row in the conversation |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Change proposals subsystem page](../../../docs/subsystems/change-proposals.md) — the states and records behind the view.
- [ui-sidebar-right](../ui-sidebar-right/README.md) — owner of the tab and of its full-screen form on a phone.
- [Design](../../../DISENO-VISTA-DE-PROPUESTAS.md) — what the next versions add.

-----

<a id="model-experience"></a>
## Model Experience

None, as [tool-change-proposal](../../session/tool-change-proposal/README.md) owns what the model sees. A request for a change is an ordinary user message.

#### KV Cache effect

None; this package adds nothing to a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The pictures are still.** Nothing in them can be clicked.
- **Files of any length are shown whole.** A change in two distant places of one file unfolds everything between them.
- **The tab opens only where the conversation is open.** A proposal that finishes while the user is in another conversation waits above the message box of its own.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The view holds only which side, screen, and proposal are shown; the projection owns everything else.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
