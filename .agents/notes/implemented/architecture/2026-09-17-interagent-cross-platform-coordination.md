# Agent Note: Coordinate edits across physically separate agent platforms

Status: implemented

## Problem

Agent Teams coordinates work inside one session on one machine: a Lead creates named teammates, they exchange durable messages, and a shared task board tracks who owns what. That vocabulary stops at the process boundary. Its package README states the boundary directly — a team needs "several processes must coordinate over one team" and "teammates need separate working directories" to be unsupported.

A user with several machines wants the opposite: agents that run on physically separate platforms, reach each other over wifi on any network, agree on which platform edits which file, and see one platform's edit appear on the others while it is being made. Nothing in the repository provides that. The task board's `writeScopes` overlap warnings are advisory and single-process; `ctx.agentTeams` resolves a `TeamId` from one root Session.

The vocabulary that would cross that boundary had to be fixed before any provider is written, because the wire fields, the leadership rule, and the ownership boundary between the coordination service and the file transport are exactly the decisions a later implementation cannot change cheaply.

## Decision

Three or more agent platforms joined by a private link coordinate their edits through one Service Definition, declared in the private package `@eddym06/traceagent-experimental-inter-agent`. The package ships the vocabulary and nothing else: no provider, no link, no file mirroring, no tool.

### Seam roles

The InterAgent seam is the three roles required of any capability seam, and this change delivers only the first.

| Role | What it is | Where it lives |
|---|---|---|
| Service Definition | `InterAgentService` and its request/result types | `packages/experimental/inter-agent/src/index.ts` |
| Service Provider | Opens the private link, holds the roster, arbitrates lock grants, mirrors file changes | not written |
| Consumer | The Web header action, the agent-lifecycle hooks that submit candidates and publish changes | not written; its mount point, slot, and dictionary are recorded below |

`InterAgentService` declares `link`, `open`, `join`, `close`, `submit`, `publish`, and `changes`. Every method's caller-visible result is declared, so a provider implements the seam without another design pass.

### The cross-platform extension of the Team vocabulary

The seam reuses the Team domain's words instead of inventing synonyms, because the two coordinate the same things at different scope.

| Team concept | InterAgent counterpart | What changes |
|---|---|---|
| `TeamMemberView.role: 'lead' \| 'teammate'` | `InterAgentMember.role` | Membership is a platform, not a Session. |
| Task-board `ownerId` | `LockGrant.holder` | A grant is exclusive and time-bounded by `term`, not a durable task owner. |
| Advisory `writeScopes` + `scopesOverlap` | `LockGrant.paths` | Overlapping scopes warn; overlapping grants serialize. |
| Task `revision` compare-and-set | `LeadershipTerm` | Term invalidates grants issued before a handoff. |
| `TeamMessageSnapshot` mailbox | `FileChangeEvent` stream | The durable payload becomes an observed file version. |

Paths are repository-relative and normalized the way the task board normalizes `writeScopes`, so a path from one platform compares with a path from another without a translation step.

### Leadership follows the join order

`ElectLeader` selects the connected member with the lowest `joinOrdinal`. That single fact makes leadership survive a loss deterministically: every platform already holding the roster computes the same successor, so a leader that drops does not require a further election exchange, and two platforms cannot disagree about who leads. `LeadershipTrigger` records the three transitions (`link-established`, `member-joined`, `leader-lost`); `LeadershipState` carries the resolved `role`, `leader`, and `term`.

`term` increments when leadership changes hands, and a `LockGrant` names the term that issued it. A grant issued before a handoff cannot authorize a write after it, which is the partition-answerable rule the open questions below depend on.

### Edit coordination keeps the decision with the leader's model

A platform calls `submit` with an `EditCandidate` — the paths it will write, a description, and an `EditIntent` — before it acts. The leader answers with `LockDecision`: `granted`, `queued`, or `refused`. A platform locks only the paths it named; it holds no lock on anything else.

Ordering competing candidates is a leader decision, not a precedence the seam encodes. `EditIntent` and the free-text `description` are the leader's inputs because the leader has a model that can read the description. A fixed precedence table would contradict the requirement that a platform configuring variables in a file outranks one changing a function in that same file, which is a judgment about the change rather than about the file.

### The link, the mirror, and the comparison reuse existing extension points

No new transport, file-observation, or presentation stack is introduced.

| Need | Existing extension point | Why it is the right one |
|---|---|---|
| Private link between platforms | `ClientTransportHooks` in [`packages/client/connection/src/client/index.ts`](../../../../packages/client/connection/src/client/index.ts) | Its doc comment reserves exactly this case: a shell owning "a different physical transport … provides both halves here instead of forking this plugin". A cross-platform link is that case. |
| Real-time roster and change delivery | The Gateway stream protocol in [`packages/api/gateway/src/stream-protocol.ts`](../../../../packages/api/gateway/src/stream-protocol.ts) and its server/client halves | A framed, ordered, cancellable downlink with ready and failure frames already exists. |
| Mirroring local file changes | `fs/observed` observed by [`packages/api/workspace-files`](../../../../packages/api/workspace-files/README.md) | Its `changes` stream already yields `{ absolutePath, version }` for a file inside the workspace root, sourced from `fs/observed` rather than an OS watcher. A provider republishes those observations instead of adding a watcher. |
| Rendering the link control | The `conversation.session.header.actions` list slot in [`packages/client/ui-slots`](../../../../packages/client/ui-slots/src/index.ts) | It is an OrderedList slot scoped to a Session, and Agent Teams' `TeamAction` already occupies it. |

The provider's file mirroring therefore publishes what `workspace-files` already reports and applies what it receives through `ctx.fs`, which keeps a sandbox or remote backend applying changes in its own execution world.

### The interface mount point

The InterAgent control is one more occupant of the existing `conversation.session.header.actions` list:

```ts ignore-check
ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
  name: 'conversation.session.header.actions',
  id: 'inter-agent',
  order: 30,
  component: InterAgentAction,
}))
```

The slot map needs no new key, and the component takes `PropsRuntime<'conversation.session.header.actions'>` intersected with the injected link actions and `PropsLocale<typeof NS>`. Every visible string is a dictionary entry, because `verify-client-ui-i18n` rejects copy embedded in a component. The declared dictionary keys cover the lit and unlit button, the link island and its copy control, the paste field, and the hold-to-disable hint; the icon is a component, not text.

`InterAgentLinkView` is exactly what that control renders: `phase` drives lit versus unlit, `link` is the island's copyable text while hosting, and `role`, `term`, and `members` populate the roster.

### Shared-checkout detection compares files, not directory names

`CheckoutProbe` carries the files a platform intends to touch and a digest for each. `SharedCheckoutAssessment` reports `shared`, `divergent`, or `unknown` with the counts and the paths that disagreed. Comparing intended files rather than `rootLabel` is what makes the verdict useful: two platforms in differently named directories that will edit the same files do share a checkout, and two platforms in identically named directories that will edit different files do not.

The comparison is specified, not implemented. Which digest to use and where the compared file set comes from belong to the provider.

### Open questions

These stay open deliberately. Each one is answerable only while implementing the provider, and resolving any of them here would fix a decision with no evidence behind it.

**Privacy and authentication of the link.** "Private" currently means whoever holds the link joins. Whether that suffices, whether a secret derived from the link is required, and whether a leaked link exposes only coordination or also file content are undecided. The seam separates `submit` from `publish` so a provider can keep coordination working while refusing to mirror content.

**The tunnel.** A link crossing arbitrary networks needs a broker or a NAT-traversal technique, and that dependency is not chosen. The requirement is a maintained implementation rather than a hand-written one, with its cost and its behavior when the broker is unreachable documented. `link()` returning a phase rather than throwing keeps an unreachable broker reportable.

**Conflict resolution under partitions.** `term` invalidates grants across a handoff, and lowest-`joinOrdinal` makes the successor deterministic, but the behavior when a leader drops between granting and announcing is not decided. The seam's answer must be idempotent under replay.

**Real-time sync and partial edits.** Propagating intermediate states while a file is written is undecided: whole-file events versus deltas, and what happens when the receiving platform holds unsaved local changes. `FileChangeEvent` carries a `version` for exactly that comparison.

**Content privacy.** Sending file text between platforms is a security decision, not an implementation detail. What leaves each machine and whether it can be switched off is undecided; the separation of `submit` from `publish` leaves room for a deployment that coordinates without sharing content.

**The single commit.** Every platform finishing leaves one platform to commit and push. What happens when that platform drops first — elect another, or leave the work uncommitted — is undecided.

**The leader's model budget.** Ranking candidates consumes the leader's context and money. When the leader consults its model and with what budget is undecided; `queued` exists so a leader can defer a decision rather than spend on every submission.

## Alternatives considered

**Extend `ctx.agentTeams` with cross-platform members.** Rejected because `TeamId` is the root `SessionId` and its records are Session events folded by `foldTeam`. Making membership a platform would either break that identity or make one Session log the authority for records it does not own, and it would put a network transport inside the single-checkout Team service.

**Declare InterAgent as its own transport stack, independent of the client and Gateway plugins.** Rejected because both extension points already carry the needed contract, and their doc comments reserve the case. A second stack would duplicate a framed cancellable downlink and a carrier override while giving deployments two ways to mean the same thing.

**Put a fixed precedence table in the seam.** Rejected because the ordering the requirement describes is a judgment about a change, not a property of a path. A table would either be wrong for changes it did not anticipate or grow into a policy engine that duplicates a model the leader already has.

**Make `writeScopes` locking rather than advisory.** Rejected because the task board is durable session state and a lock with an owner needs expiry and release semantics across restarts and process loss, which the partition question below already makes undecidable inside one process. `LockGrant` is a separate, term-scoped value instead.

**Derive the leader from the lowest platform identifier, or from a timestamp.** Rejected because both need every platform to agree on a shared ordering they cannot observe. `joinOrdinal` is assigned by the link that admits the member, so the loser of a race is never ambiguous.

**Implement the provider and the UI in the same change.** Rejected because the transport, the mirroring policy, and the privacy questions above are unresolved. Fixing the vocabulary first means the provider is written against a reviewed contract instead of a contract that moves while it is being used.

## Consequences

The coordination vocabulary is publishable and reviewable now, while the private link, the tunnel, the file mirroring, and the Web control remain unwritten. A composition that mounts only this package coordinates nothing: it adds no `ctx` service, no tool, no prompt, and no slot occupant, which is why the package is private and records no Model Experience section.

`InterAgentService` is a Service Definition with no provider, so nothing in the repository can exercise it end to end. The seam is validated by types alone, and `electLeader` is the only behavior with a definition — every remaining guarantee in this note is a contract for the future provider.

The seam is deliberately larger than one provider will need: `submit` and `publish` are separate so a deployment can coordinate without sharing file content, and `link()` reports a phase so an unreachable broker is observable rather than fatal.

Reusing `fs/observed` through `workspace-files` means mirroring inherits that service's limits: only instrumented filesystem operations report, the OS is not watched, and a file mutated by an external program is invisible until something reads it through `ctx.fs`.

Placing the control in `conversation.session.header.actions` means the InterAgent button appears only where the Web composition mounts that slot and only inside a Session, which is the scope the link's roster belongs to.

## Testing

`pnpm run typecheck` covers the package through its `tsconfig.host.json` reference and its `tsconfig.base.json` alias. The package declares no runtime state, so it publishes no `invariant` companion and no test suite; `electLeader` becomes testable when a provider consumes it. `pnpm run doc-sync` covers the README, the package table, and the audited Model Experience classification in [`scripts/verify-package-readme-model-experience.ts`](../../../../scripts/verify-package-readme-model-experience.ts).
