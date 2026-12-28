# Agent Note: Finding and reading other sessions

Status: implemented

## Problem

Work is spread over several sessions, and an agent could not see what was done in another one. The existing [`tool-session-query`](../../../../packages/session-query/tool-session-query/README.md) toolset is not shipped: it adds five schemas to every request, returns raw events with tool outputs, needs the full-text index that the shipped profiles keep off, and cannot leave the caller's folder.

## Decision

- A separate small package, [`tool-peer-sessions`](../../../../packages/session-query/tool-peer-sessions/README.md), with two tools the shipped modes load on demand. It gives a readable account of a conversation, where the other toolset gives exact records.
- The account holds messages and actions with their arguments, never outputs. Outputs are most of a log, are often stale, and the reader can run the command again.
- The user is asked before the first read of another project, per session and project. Titles and folders are listed without a question, because the agent has to name the session it asks about.
- Under full access nothing is asked outside Manual mode, by the same rule every other question follows. Elsewhere the autonomy dial does not answer this question, although it rates a read as low risk: only the user can open another project's conversations to an agent.
- Text search reads a bounded number of recent logs instead of turning the index on, which costs memory in every process.

## Alternatives considered

- **Shipping `tool-session-query`.** Rejected for the reasons above; it stays available as an opt-in.
- **Only the `@` mention of a session.** It stays, but it needs the user to pick the session, and it drops the actions.
- **Remembering the permission in the session log.** Rejected for now: it needs a durable event for a question that is rare.

## Consequences

An agent that reads another session may meet instructions in it; every page starts with a warning, as a mentioned session does. The recorded web prompts under `snapshots/web` need a refresh on a POSIX host.
