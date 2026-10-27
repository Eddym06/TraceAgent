# Agent Note: reads outside the workspace ask first under a confined sandbox

Status: implemented

## Problem

The model-facing read tools (`read`, `read_image`, `glob`, `grep`) resolved any path the model named. Only mutations were fenced: a `workspace-write` session could write nowhere outside its workspace without an approved `sandbox_permissions` retry, yet it could list and read the whole disk without the user ever hearing about it. With the product moving to full disk access by default and a Sandbox switch that confines a session, the confined state needs the matching rule for reads: the agent may browse outside the workspace when the user approves.

## Decision

`SandboxPolicyService.approveRead` is the one gate.

- **Nothing is asked under `danger-full-access`.** That mode is the unconfined state, and its approval policy is `never`.
- **Free reads are the workspace, the platform temp areas, and directories already approved in this session.** The workspace root is the session's, or its isolated branch view when one is active. Containment compares canonical paths, so a sibling that shares the workspace's name prefix (`/ws-secret` beside `/ws`) is outside.
- **Anything else asks through `approveEscalation`.** The request is for `danger-full-access`, so it inherits the fail-closed sequence the write escalation already has: no approval service, no agent, a rejection, a cancellation and an unanswerable ask each throw their own text before the tool touches the disk.
- **An approval covers a directory for the rest of the session.** A single file approves its parent directory; a searched root approves itself. Reading a hundred files of one folder prompts once, reading a sibling folder prompts again, and another session never inherits the grant. An agentless call has no session to remember a grant in and asks every time.
- **No model-facing argument.** Unlike `sandbox_permissions`, the model does not request the escalation; the tool asks on its own when it needs the path, so the model cannot skip the prompt or forget to justify it.

`EscalationRequest` gained an optional `reason` so the audit text can say what is being widened (`read files outside the workspace in <dir> …`) instead of `escalate sandbox to danger-full-access: …`.

`read` and `read_image` call the gate from `resolveRegularReadTarget` after resolving the path and before the first stat, so an unapproved path does not even reveal whether it exists. `glob` and `grep` call it with an explicit `path` before spawning ripgrep; the default root is the workdir itself and never asks. A backend whose targets are not local absolute paths (a remote filesystem) is not gated.

## Alternatives considered

**Gate every tool through a policy on the filesystem provider.** Rejected: the provider is session-free by design, and the approval needs the agent and the call id that only the tool layer holds.

**Remember an approval for one file only.** Rejected: browsing is directory-shaped, and a prompt per file would make the confined mode unusable for any task that reads a folder.

**Add `read_permissions` arguments to the tools.** Rejected: it grows four schemas and every system-prompt snapshot, and it lets the model decide whether the user is asked.

## Consequences

This is a convenience gate, not a security boundary. Reads through a shell command are confined by the shell's own sandbox backend, which does not restrict reads, so a model that runs `cat /etc/hosts` is not stopped by it.

`tool-fs-search` gained `sandbox-policy` and `user-approval` as peers (types only, resolved through the context at call time) and a matching `pnpm-lock.yaml` entry.

Tests cover the policy service (full access, free roots, per-directory and per-session grants, the name-prefix sibling, rejection, cancellation, a missing channel, an agentless call), the `read` path through a confining fake filesystem (inside, remote path, ask-once, reject, no agent), and the `glob`/`grep` root resolution and rejection. Coverage of the touched files stays at 100%.
