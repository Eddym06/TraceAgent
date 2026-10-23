# Agent Note: approved read folders become visible and revocable

Status: implemented

## Problem

Outside-workspace read approvals lived in a private `WeakMap` on `SandboxPolicyService`. A person could not see which directories the agent had been allowed to read for the rest of the session, could not take an approval back, and lost the list on restart because it existed only in process memory. The composer showed the access mode but not the exceptions the person had granted to that mode.

## Decision

Read approvals are session log state with one projection and one write path.

- **`sandbox/read-grants` carries the complete post-change list.** On approval the event records every approved directory, including the new one; on revocation it records every remaining directory. Replay applies the last event, so no delta chain or host-side reconstruction is needed, and the client and host read the same fold.
- **The `sandboxReadGrants` projection owns the list.** `SandboxPolicyService.approveRead` reads it before deciding whether a path is already free, and appends the next whole value after approval. The private `WeakMap` is removed, so restart and two tabs see identical grants.
- **`readGrants(session)` and `revokeRead(session, directory)` are the public service operations.** Revocation canonicalizes the path, matches one exact grant, and returns whether anything changed. A revoked directory asks again on its next read. Revoking an absent directory appends nothing.
- **`/sandbox` is the non-Web read and write path.** Bare `/sandbox` or `/sandbox list` reports the approved folders; `/sandbox revoke <directory>` revokes one. The command registers only when both `commands` and `sandboxPolicy` are composed, because the policy service owns the fold and the revoke.
- **The composer lists grants beside the access mode.** A compact chip appears only while grants exist, shows their count, and opens a menu whose rows name the directory and its localized Revoke action. The chip is disabled with the rest of the composer when input is locked. Selecting a row submits `/sandbox revoke <directory>` through the same command face as the access chip.

The durable event is ordinary event vocabulary, not a structural change: `SESSION_FORMAT_VERSION` does not move. `gen-persistence-catalog` and `gen-cordis-catalog` regenerate the known-event list and API docs.

## Alternatives considered

- **Keep the grants in memory and expose a service getter.** Rejected: the grants are durable user decisions, and an in-memory list would vanish on restart while the session log appeared to retain the approval decisions.
- **Store only the newly approved directory per event and fold a set delta.** Rejected by the whole-value event rule: a dropped or reordered event would leave replay and the live client diverging, and revocation would need tombstones.
- **Give each directory its own projection key.** Rejected: one session-wide list is the fact a person reads, and per-directory keys would make the panel enumerate an open key space.
- **Register `/sandbox` in the sandbox-policy package.** Rejected: the policy package owns the fold, but the user-facing command surface already lives in `permission-presets` beside `/permission`; registering both there keeps command vocabulary in one owner and avoids a new commands dependency in the policy package.
- **Revoke optimistically in the client.** Rejected: the event append is the commit point. The panel closes on selection and the projection removes the row once the host appends, so a refused command leaves the list truthful.
- **Render the panel as an always-visible list in the composer.** Rejected: the list is normally empty, and the composer row already collapses at narrow widths. The chip appears only when there is something to revoke.

## Consequences

Approvals survive restart and are visible in every attached client. Revocation is a logged user decision, so a later replay does not silently restore a grant the person removed. The invariant companion now rejects read-grant events with relative or duplicate directories before they can seed the fold.

The client chip adds one control to the composer only while grants exist; the access chip and Sandbox switch keep their existing positions. `/sandbox` output uses canonical directories, including paths with spaces (the rest of the line is the argument). Tests cover approval, projection, revocation, the command's list and error paths, and the panel's menu.
