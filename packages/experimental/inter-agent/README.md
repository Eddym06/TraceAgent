---
description: "InterAgent seam vocabulary for coordinating edits across physically separate agent platforms: platform identity, join order, leadership role, submitted edit candidates, lock grants, and observed file changes."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-inter-agent

## Summary

Use these declarations to coordinate several agent platforms running on separate machines over different networks. The types name the platform identity and join order that decide leadership, the edit candidate a platform submits before it writes, the lock grant that authorizes it, and the file change a platform publishes for the others to mirror. `InterAgentService` is the Service Definition; no provider ships here.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Consume these types from a Service Provider that owns the private link between platforms, or from a Consumer that renders link state and authorizes writes. The package publishes no service instance, so a composition that imports it registers nothing.

```ts
import { electLeader, type EditCandidate, type InterAgentMember } from '@deepseek-ai/dsh-experimental-inter-agent'

const members: InterAgentMember[] = [
  { platformId: PlatformId('a'), joinOrdinal: 0, role: 'leader', label: 'workstation' },
  { platformId: PlatformId('b'), joinOrdinal: 1, role: 'follower', label: 'laptop' },
]

// Leadership follows the join order, so every platform holding this roster agrees.
const leader = electLeader(members)
```

| Exported name | Meaning |
|---|---|
| `PlatformId`, `InvitationId`, `LockGrantId`, `CandidateId` | Branded identities for one platform, one invitation, one grant, and one submitted candidate. |
| `InterAgentMember` | One member with its `joinOrdinal`, which alone decides leadership succession. |
| `InterAgentInvitation` | A private link another platform joins with, carrying the opaque link text and its host. |
| `InterAgentLinkView` | What the header action renders: link phase, the copied link while hosting, this platform's role, the leadership term, and the roster. |
| `EditCandidate` | What one platform intends to change: target paths, a description, and an `EditIntent`. |
| `LockGrant`, `LockDecision` | The authorization a leader issues, or the refusal or queue position it returns instead. |
| `FileChangeEvent` | One file version a platform observed and publishes so the others mirror it. |
| `FileDigest`, `CheckoutProbe`, `SharedCheckoutAssessment` | The comparison that decides whether two platforms work in the same checkout. |
| `LeadershipTrigger`, `LeadershipState`, `electLeader` | The leadership machine's triggers, its state, and the roster-to-leader selection. |

`EditIntent` and the candidate's `description` are the leader's inputs when it orders competing candidates on the same paths. Their ordering is a decision the leader makes, not a precedence this package fixes.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package root only re-exports declarations from [`src/index.ts`](src/index.ts). No runtime invariant companion is published because the package holds no runtime state and owns no independently observable relationship.

Paths here are repository-relative and normalized the way the Team task board normalizes its advisory write scopes, so one platform's path naming compares directly with another's.

`electLeader` reads `joinOrdinal` alone. A platform whose link drops stops participating; the remaining platforms compute the same successor from the roster they already hold, without a further exchange. A grant names the `LeadershipTerm` that issued it, so a grant from before a handoff cannot authorize a write after it.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Agent Teams](../agent-team/README.md) — the single-checkout roster, mailbox, and task board this vocabulary extends across platforms.
- [InterAgent Agent Note](../../../.agents/notes/implemented/architecture/2026-09-17-interagent-cross-platform-coordination.md) — the seam roles, the extension points it reuses, and the open questions.
- [Client transport hooks](../../client/connection/README.md) — the carrier override a shell with a different physical transport installs.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

This package declares the seam; it implements no part of it. There is no provider, no private link, no file mirroring, and no port conflict resolution, so a composition that mounts only this package coordinates nothing.

The link's privacy and authentication, the tunnel that carries it across networks, partition behavior, partial-edit synchronization, content privacy, the single commit, and the leader's model budget are open questions recorded in the Agent Note. Each decision belongs to the provider that implements the seam.

- **No provider ships** — the package adds no `ctx` service, no tool, no prompt section, and no slot occupant.
- **`electLeader` is the only behavior** — every other guarantee in the seam is a contract for a provider that does not exist yet.
- **The tunnel, the mirror, and the transport are unchosen** — the open questions in the Agent Note name each one.
- **The shared-checkout comparison is specified, not implemented** — which digest to use and where the compared file set comes from belong to the provider.

-----

<a id="dev-note"></a>
## Dev Note

The package is private and excluded from releases while its contract changes. It carries no `invariant` export because it has no runtime state.
