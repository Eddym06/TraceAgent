# Agent Note: Quick start without choosing a workspace

Status: implemented

## Problem

A first start showed a locked composer until the user picked a folder. Someone with a small question or a throwaway idea had to create and register a folder for it.

## Decision

- **One general Workspace.** The [Workspace Controller](../../../../packages/api/workspace-controller/README.md) takes a `quickStartDirectory`. It announces the path to Clients and creates and registers the directory on first use. The shipped Web profile sets `~/TraceAgent/quick-start`.
- **Outside the harness home.** `~/.ta` holds settings, sessions, and credentials. A working directory there would put them beside the files an agent edits.
- **It replaces a missing choice only.** Startup and New Session use it when no Workspace is registered. Otherwise the current or most recent Workspace still wins, and the picker lists Quick start as one more choice.
- **An ordinary Workspace.** It can be renamed or removed. The title comes from the Client's language when it is registered and is not changed later.
- **Off without configuration.** Browser scenarios and the Web preview leave it out, so their empty start stays the one they describe.

## Alternatives considered

- **A directory for each Session.** It would keep unrelated files apart, but a Workspace contains only Sessions whose directory equals its own path, so each one would become another Workspace in the sidebar.
- **Unlocking the composer without a Session.** Drafts, attachments, commands, and modes belong to a Session; they would all need a second home until one exists.

## Consequences

Quick-start Sessions share files. A user who registers a project later continues in the most recent Workspace, whichever it is.
