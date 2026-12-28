# Agent Note: Messages between sessions

Status: implemented

## Problem

An agent could read another session but not ask its agent anything or hand it work. The user carried text from one conversation to the other.

## Decision

- **A tool, `message_session`,** in [`tool-peer-sessions`](../../../../packages/session-query/tool-peer-sessions/README.md), next to the tools that find and read sessions. It sends and returns at once. The answer is another message in the opposite direction, so no agent waits for another.
- **A Host service, [`session-mailbox`](../../../../packages/api/session-mailbox/README.md),** delivers. Tools are mounted per agent, while opening a session and keeping messages belong to the application. Without the service the tool does not exist, as in headless runs.
- **Messages are stored before delivery.** Closing the application clears what an agent had not read, so its own pending list is not enough.
- **The message keeps the existing `agent-message` source** and adds the optional `senderTitle`, so logs of older builds stay readable. With a title the conversation shows the message openly, like one of the user's; messages between a parent and its subagents stay out of the conversation as before. Its introduction says that the user did not write it and that the receiver's own instructions and permissions come first.
- **The user is asked about every message** unless the sender has full access outside Manual mode. The receiver works with its own permissions, which can be wider than the sender's, so one yes must not cover later messages.
- **A limit of ten messages since the user last wrote** stops two agents that only answer each other. It is counted from the log, so a restart does not reset it.

## Alternatives considered

- **Waiting for the answer inside the tool call.** Rejected: the other agent can work for long or wait for the user, and two agents can wait for each other.
- **One permission per session.** Rejected for now because of the wider permissions above.
- **Letting subagents write to other sessions.** Rejected: the lead agent answers for what leaves its session.

## Consequences

A message starts an agent, which uses the user's credit. Applications that mount the tool without the mailbox show only the two reading tools.
