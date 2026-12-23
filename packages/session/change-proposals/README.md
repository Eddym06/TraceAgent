---
description: "Visual change proposals: copy a project, start its current and its changed version, capture the same page of both, and write the change only when the user applies it, for users and maintainers configuring or extending the comparison."
kind: "package-reference"
---

# @eddym06/traceagent-change-proposals

## Summary

`ctx.changeProposals` shows the user a change in their own app before it is made. An agent hands over edits; the service writes them into a copy of the project, starts the current and the changed version, and takes a picture of the same page of both. The project stays as it is until the user presses Apply, and applying writes exactly the text that was compared. [tool-change-proposal](../tool-change-proposal/README.md) is the agent's way in and [ui-change-proposal](../../client/ui-change-proposal/README.md) is the user's.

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

The `web-app` bundle mounts it. It needs `ctx.agents`, `ctx.browser`, `ctx.fs`, `ctx.sessionProjections`, `ctx.sessions`, and `ctx.shell`; without the agent browser there are no pictures, so there are no proposals either.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-change-proposals'
```

| Field | Default | Meaning |
|---|---|---|
| `root` | `$TA_HOME/proposals` | Copies under `work/`, and the text and pictures of finished proposals under `sessions/` |
| `maxCopyBytes` | 512 MiB | Largest project, without dependencies, that is copied |
| `skipFolders` | build output and caches | Folder names a copy leaves out |
| `startTimeoutMs` | `120,000` | Longest wait until the app answers |
| `desktop`, `mobile` | 1280 × 800, 390 × 844 | Screens the page is captured at |
| `maxPageHeight` | `5,000` | Tallest picture in CSS pixels; a longer page is cut |
| `keepDecided`, `retentionDays` | `10`, `30` | How many decided proposals of a session keep their pictures, and for how long |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-change-proposals) is the exhaustive source.

### What each state means

| State | Meaning | What the user can do |
|---|---|---|
| `preparing`, `building` | The copies are made, started, and captured | Cancel |
| `ready` | Before and After can be compared | Apply, ask for a change, discard |
| `applying`, `applied` | The text is being written, or is in the project | Undo |
| `undone` | The files are as they were | Apply again |
| `stale` | A file changed after the pictures were taken; nothing was written | Have it made again |
| `conflict` | A file could not be written; what was written was put back | Apply again |
| `failed` | There is nothing to compare, and the project is unchanged | Have it fixed |
| `discarded` | The user turned it down | |

### What the copies hold

Both versions run in copies, also the current one, because a development server writes into its own folder. Dependencies are hard links to the installed files, so eleven thousand of them take about half a second and no disk space; on another drive, or when the agent's commands are confined, they are copied. `.git`, build output, and caches stay out. So do `.env` files, unless the user allowed them: with them the app works on real data.

When both versions insist on the same port, they run one after the other.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **The project is written once, by Apply.** Everything before it happens in the harness home.
- **What is applied is what was shown.** The service keeps the complete text of every file before and after. Apply compares each file with both: when one holds anything else, nothing is written and the proposal is `stale`. A merge would produce a text nobody has seen.
- **Writing is all or nothing.** A failure puts the files already written back. A crash in between leaves a `conflict`, and applying again finishes it, because a file may hold either text.
- **No server outlives its proposal.** The servers stop before the proposal is offered. The user looks at pictures.
- **The session log is the state.** Each transition is an ignorable `proposal/state` event with the whole proposal but no text or pictures, and the `changeProposals` projection is the last event of each id.
- **The agent is told, not woken.** Apply, Undo, and Discard put a notice into the agent's next step. Whether there is more to do is the user's to say.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ChangeProposalService`: the comparison, the decision, and the projection |
| [`src/edits.ts`](src/edits.ts) | The text every file would have, and which files a proposal may touch |
| [`src/dependencies.ts`](src/dependencies.ts) | `node_modules` for a copy |
| [`src/servers.ts`](src/servers.ts) | Starting an app, finding where it answers, stopping it |
| [`src/static-server.ts`](src/static-server.ts) | The server for a project that is only files |
| [`src/store.ts`](src/store.ts) | Texts and pictures of finished proposals |
| [`src/types.ts`](src/types.ts) | Client-safe states and records |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Change proposals subsystem page](../../../docs/subsystems/change-proposals.md) — the states, the records, and the decision calls.
- [tool-change-proposal](../tool-change-proposal/README.md) — what the agent calls and when.
- [ui-change-proposal](../../client/ui-change-proposal/README.md) — the comparison the user sees.
- [workspace-branch-view](../workspace-branch-view/README.md) — owner of the project copy.
- [tool-browser](../../browser/tool-browser/README.md) — owner of the Chromium that takes the pictures.
- [Agent Note](../../../.agents/notes/implemented/feature/2026-12-23-visual-change-proposals-seen-before-they-are-made.md) — the decisions and their alternatives.

-----

<a id="model-experience"></a>
## Model Experience

### Decision notices

#### What the model sees

One user-role notice when the user applies, undoes, or turns down a proposal, or when applying found a changed file. It names the proposal and its files.

##### Applied notice

```markdown
The user applied proposal p1 ("Green"). Its edits are now in the project: src/style.css. Do not make them again.
```

#### Token effect

One or two sentences per decision.

#### KV Cache effect

Appended to the history; earlier messages do not change.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Pictures, not a live app.** Hover, menus, animations, and pages behind a click are not shown. A live view of both versions is the next step of the [design](../../../DISENO-VISTA-DE-PROPUESTAS.md).
- **A page behind a login shows the login.** The pictures are taken in a clean browser. Allowing the `.env` files lets the app start, but nobody signs in.
- **A Python environment is not copied.** A `.venv` holds absolute paths, so the command has to name the project's own interpreter.
- **Links that leave the project are not followed**, and a file reached through a link cannot be part of a proposal.
- **Only text files can change.** A proposal cannot add or replace an image or a font.
- **A project over 512 MiB without its dependencies is refused**, because copying it twice would take longer than looking helps.
- **A confined command may not be able to start the app.** Dependencies are then copied instead of linked, which is slower, and a sandbox that denies child processes stops most development servers.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The invariants that matter cross the file system and other processes, so the specs check them with real servers and real folders.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
