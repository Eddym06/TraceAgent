---
description: "Durable delivery of messages from the agent of one ordinary session to the agent of another, for Host plugin authors and maintainers of messages between sessions."
kind: "package-reference"
---

# @eddym06/traceagent-api-session-mailbox

## Summary

`ctx.sessionMailbox.send()` hands a message from the agent of one session to the agent of another ordinary session. It opens the receiving session when it is closed, and its agent reads the message at its next step or starts working on it. The message is stored until the receiving session's log holds it, so closing the application does not lose it. The [`message_session`](../../session-query/tool-peer-sessions/README.md) tool is its consumer.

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

The `web-app` bundle mounts it beside the [session controller](../session-controller/README.md), which opens sessions. It has no configuration.

`send({ from, to, title, introduction, text })` resolves when the receiving agent has the message, not when it has read it. It rejects, and keeps nothing, when the receiving session cannot be opened or belongs to a subagent. The caller writes the introduction, which tells the receiving agent who writes, asks the user for permission, and limits how often messages are sent; this service does none of that.

The receiving log records an `agent-message` with the sender's session id and title. The conversation shows the title and `text` as a message from another session's agent, not from the user.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### How long a message is stored

Messages are kept in the `session_mailbox` storage domain under their message id.

| What happens | The stored message |
|---|---|
| The receiving log holds the message and is on disk | Removed |
| The user drops it from an open session, for example by stopping the agent | Removed after one second |
| The session or the application closes before the agent read it | Kept, and handed over at the next start |
| At the next start, the log already holds it, or the session was deleted | Removed |
| At the next start, the session cannot be opened for another reason | Kept for the following start |

A closing session discards its waiting messages in the same way as a stopped one. The service tells them apart by whether the agent is still registered one second later.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `SessionMailbox`: storage, delivery, and delivery again after a restart |
| — | No runtime invariant companion is published: whether a stored message was read is decided from the receiving log, and no second record exists to compare. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Session subsystem reference](../../../docs/subsystems/session.md) — sessions and their logs.
- [Decision note](../../../.agents/notes/implemented/feature/2026-12-28-messages-between-sessions.md) — why messages are stored and when the user is asked.

-----

<a id="model-experience"></a>
## Model Experience

### Message from another session

#### What the model sees

One user-role message with two text blocks, exactly the `introduction` and `text` the caller passed.

#### Token effect

The length of both texts, retained in the receiving session.

#### KV Cache effect

Append-only; nothing after the request prefix is invalidated.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **A stored message starts the receiving agent at the next start of the application,** without the user opening that session.
- **Only text is delivered,** without attachments.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
