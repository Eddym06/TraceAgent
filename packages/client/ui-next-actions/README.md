---
description: "Web card for the propose_next_actions tool: the recorded offer, its choices, and the user message each choice sends."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-next-actions

## Summary

After an agent offers a next step, this package renders that offer as a card in the transcript: a question, an optional detail line, and one to three choices. Picking a choice sends that choice's prompt as an ordinary user message through the session's own conversation service; dismissing the offer sends nothing. The card replaces the tool's raw row, stays visible when compact mode folds the turn's work into a disclosure, and keeps offering nothing once a newer turn exists.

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

Compose this plugin with the [tool](../../interaction/tool-next-actions/README.md) and a Web conversation surface. The card needs a live Chat target: it reads the newest turn from that snapshot to decide whether its choices are still offerable.

### Choices and outcomes

The recommended action comes first and renders as the filled button; every other action is quiet, and a `decline` action only dims the card. A pick shows the sent prompt as a one-line receipt, so the reader can see what the agent will receive. A rejected send keeps the choices in place and reports the reason, so the pick can be retried.

### When the offer goes quiet

A card whose turn is no longer the newest renders its question and detail without choices, under one line that asks the reader to reply in the chat. Nothing is cancelled and no state is held: the transcript's newest turn alone decides, so replaying the session reproduces the same state.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/client/next-actions.ts`](src/client/next-actions.ts) | Conversation Definition, wire reading of the recorded arguments, and the Chat Node payload |
| [`src/client/NextActionsCard.tsx`](src/client/NextActionsCard.tsx) | The card, its pick handling, and the outcome lines |
| [`src/client/index.ts`](src/client/index.ts) | Definition registration, dictionaries, both renderer entries, and the send action |
| — | No runtime invariant companion is published: the card owns no state beyond a component-local pick outcome, and the Session log owns every recorded offer. |

### Why a Chat Node and not a Tool row

Compact mode folds a settled turn's Tool calls into a disclosure. A suggestion is the turn's closing content the way its prose is, so the Definition publishes a node with `processIndependent: true` and the raw `propose_next_actions` row is claimed by an empty toolview.

### Sending

The plugin resolves the session's own conversation service through `ctx.sessions.scope(sessionId)` and calls `send(prompt)`, the same verb the composer uses. The message is therefore an ordinary queued turn, indistinguishable from one the user typed.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-next-actions](../../interaction/tool-next-actions/README.md) — the model-facing tool whose arguments this card renders.
- [ui-chat](../ui-chat/README.md) — the Chat target, its Node kinds, and compact-transcript folding.
- [ui-user-questions](../ui-user-questions/README.md) — the blocking question surface, which takes the composer instead of the transcript.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `@eddym06/traceagent-tool-next-actions`, whose schema and result this package presents.

#### KV Cache effect

No direct invalidation; the tool package owns the model-visible call and result.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The pick outcome is page-local** — a reload re-renders an already-sent offer with its choices while its turn is still the newest, and the agent answers the sent message normally.
- **Two offers in one turn render two cards** — nothing enforces the single-offer guidance the tool description states.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
