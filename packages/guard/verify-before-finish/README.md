---
description: "Advisory finish gate that sends the model back when a turn ends after file changes with no check run since or with a failed check, and can offer a review, for users and maintainers choosing, configuring, or debugging the plugin."
kind: "package-reference"
---

# @eddym06/traceagent-verify-before-finish

## Summary

This package keeps a model from reporting a change as done when no check ran or the last run failed. As such a turn ends, the plugin steers one more step that asks for a check, a fix, or an honest statement. Changes made by subagents count as the lead agent's, and a larger verified change can get one offer of a review. Every message is advisory and comes once per user turn by default. Read-only turns, prose-only changes and small verified changes stay silent. The `agent`, `manual` and `creator` presets mount it.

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

Mount this plugin when a model edits code autonomously and you want a last check before it answers. There is nothing to wire for the shipped presets: they already include it, and the defaults suit most repositories.

### When to choose it

Choose it for agents that change files and run commands. Avoid it where a final answer without a check is normal, for example an agent that only drafts text, because a reminder costs one extra model step whenever the gate fires. The gate does not run any command itself and never blocks a turn: it asks once for each reason and then lets the turn end.

### Setting what counts

When your repository needs different rules, mount the plugin with configuration:

```yaml
- name: '@eddym06/traceagent-verify-before-finish'
  config:
    maxReminders: 1                  # reminders of each kind per user turn before the turn may end
    maxListedPaths: 5                # changed paths named in the reminder
    hint: 'Checks here: pnpm run typecheck, pnpm run test.'
    ignoredPaths: ['\.(md|mdx|txt)$'] # changes that need no verification
```

| Field | Default | Meaning |
|---|---|---|
| `mutatingTools` | `write`, `edit`, `replace_lines`, `delete`, `multi_file_edit`, `patch`, `ast_replace`, `codemod`, `move_file`, `copy_file` | Tools whose successful calls change files |
| `shellTools` | `bash`, `pwsh` | Shell tools whose `command` argument can run a check |
| `verificationTools` | `run_tests` | Tools whose successful call is itself a check; may be empty |
| `verificationPatterns` | common test, type-check, lint and build commands, plus syntax-only checks (`node --check`, `python -m py_compile`, `python -m compileall`) | Regular expressions, tested case-insensitively; a command matching one counts as a check |
| `failurePatterns` | failure lines of Vitest, Jest, pytest, `node:test`, Go, Cargo, TypeScript, ESLint and npm/pnpm scripts | Regular expressions, tested case-insensitively on each output line; a match means the check failed although the command exited with 0. Used only when the command contains a pipe, a semicolon or a new line, because its exit code may then belong to another program |
| `browserTools` | `browser_navigate`, `browser_observe`, `browser_screenshot` | Tools whose result shows a page; may be empty |
| `browserPages` | addresses on this computer and `file:` | Regular expressions for the pages that can show the project's own work |
| `browserPaths` | `.html`, `.htm`, `.css`, `.scss`, `.sass`, `.less`, `.js`, `.mjs`, `.jsx`, `.tsx`, `.vue`, `.svelte`, `.astro`, `.svg` | Changed paths that looking at such a page verifies |
| `onlyWithProjectChecks` | `true` | Ask for a missing check only when the workspace root shows a way to check; a folder with none ends quietly |
| `checkMarkers` | `package.json`, `pyproject.toml`, `pytest.ini`, `tox.ini`, `noxfile.py`, `setup.cfg`, `Cargo.toml`, `go.mod`, `Makefile`, `deno.json`, `deno.jsonc`, `composer.json`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `Gemfile` | Files whose presence in the workspace root means the project can be checked. A `package.json` counts only when its `scripts` define a `test`, `lint`, `typecheck`, `type-check`, `check`, `build`, `verify` or `ci` step other than the `npm init` placeholder |
| `ignoredPaths` | prose documents (`.md`, `.mdx`, `.markdown`, `.txt`, `.rst`, `.adoc`) | Changed paths that need no verification |
| `reviewAfterFiles` | `0` | Changed files from which a top-level agent is offered a review once its checks are settled; `0` never offers one. The shipped presets use `4` |
| `reviewTool` | `subagent_review` | Tool that starts the reviewer; without it there is no offer |
| `maxReminders` | `1` | Reminders of each kind, missing check and failed check, per user turn |
| `maxListedPaths` | `5` | Paths named in the reminder before it counts the rest |
| `hint` | empty | Text appended to the reminder, for example the exact commands of your repository |

Invalid configuration fails at startup, never as a silent change of behavior: an invalid regular expression, an empty `mutatingTools` or `shellTools` list, an empty `checkMarkers` list while `onlyWithProjectChecks` is on, a count that is not an integer of at least 1, or a `reviewAfterFiles` that is not an integer of at least 0. The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-verify-before-finish) lists every accepted value.

### What you get

A model that edits a file and then answers without running a check receives one reminder and gets another step to run the project's checks or to say plainly that it could not. A model whose test, type check, lint or build passed after its last change never sees it. When the last run of a check failed, the model is told that the work is not done, and gets a step to fix it or to say plainly that it could not. Looking at the project's own page in the agent browser verifies markup, styles and browser scripts, but not server code.

When a subagent changed files, the lead agent is asked for a check of its own, even if the subagent ran one. In a folder with nothing to run, such as a loose script with no manifest, the reminder stays silent: there is no project check to ask for, and the model's own answer says what it ran.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Advisory, not veto.** The plugin never blocks a call or a turn. It adds one steering message at the point the loop would end, and the model decides what to do with it.
- **At turn end, not per edit.** The per-edit validation in [`edit-validation`](../edit-validation/README.md) rolls back a change when a check fails. That is right for a check that must hold after every edit, and wrong for a multi-file rename, whose intermediate states are broken. This gate looks only at the end of the turn, when the work is meant to be consistent.
- **Observe the tool pipeline, run nothing.** Detection reads `tools/post-execute`; the plugin spawns no process. When `onlyWithProjectChecks` is on it also reads the workspace root's marker files, once per reminder decision, through the optional `fs` service; without that service, a session folder, or a readable one, it reminds as if checks existed.

### Detection

Each agent has one record, kept in a `WeakMap` and cleared by a new user message (`agent/pre-step`). It holds the changed paths, the ones no check has covered, the checks whose last run failed, and the checks running in the background:

- A successful call to a `mutatingTools` tool adds its paths to the record as unverified. Paths come from `file_path`, `to` (the destination of `move_file` and `copy_file`), `edits[].file_path` or `paths[]`; a call that names none counts as an unknown path. A call with `preview: true`, a `codemod` call without `apply`, a failed call, and a path matching `ignoredPaths` change nothing.
- A `shellTools` command is split at `&&`, `||`, `|`, `;` and new lines; each part that matches a `verificationPatterns` entry is a check, named without its output redirections. A nonzero exit code or a timeout is a failure. A call that failed without an exit code, such as one the approval policy declined, did not run.
- A successful `verificationTools` call is a check named after the tool and its `filter`. It failed when its value has `passed: false`; a call that returned an error did not run.
- Every check that ran covers the changes made before it. A failed check stays recorded until the same check passes, or a wider run of it: `npx vitest run` settles `npx vitest run a.spec.ts`.
- A check started in the background is read from the `jobs` service when the turn ends. While it runs the gate stays silent, because its completion notice starts another turn. A killed or unknown job did not run.
- A `browserTools` result whose `URL:` line matches `browserPages` covers the unverified paths that match `browserPaths`, unless the page answered with an HTTP error. A subagent's look also covers what the agents above it changed before it, so a lead can delegate the look; files the subagent changed itself still arrive unverified.
- When a subagent goes idle, its changed paths move to its parent's record as unverified, with the checks it left failing. The parent is found through the `agents` service, and a parent that is no longer live gets nothing.

### Delivery

On `agent/turn-stopping`, a record with changed paths leads to at most one message: a failed check first, then a missing check (when the workspace shows a way to check, or `onlyWithProjectChecks` is off), then the review offer. The plugin calls `agent.steer()` with a user message whose source is `{ kind: 'plugin', plugin: 'verify-before-finish', form: 'notice', summary }`, where the summary counts the failed checks, unverified changes, or unreviewed changes. The loop sees a pending next-step message and does not end the turn, so the model takes one more step. The message is appended to the session log like any other message.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config` schema, fail-loud validation, tool and turn listeners |
| — | No runtime invariant companion is published; the per-agent record is private to the plugin's listeners and exposes no package-owned event or snapshot that an independent companion can observe. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Tools subsystem reference](../../../docs/subsystems/tools.md) — the `tools/post-execute` waterfall this plugin observes.
- [Generated configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-verify-before-finish) — every accepted config field and its source declaration.
- [guard group map](../README.md) — the sibling guard packages and the loop-hygiene family.
- [`edit-validation`](../edit-validation/README.md) — the per-edit check that rolls a change back, which this gate complements.

-----

<a id="model-experience"></a>
## Model Experience

### Verification reminder

#### What the model sees

When a turn ends with unverified changes, the agent receives the first message below as a plugin notice; when the last run of a check failed, the second. The sentence "No check has run since" of the second appears only when a later change is unverified. When a subagent made some of the changes, both say "you or your subagents changed", and the first says "you have not run a check yourself since". `<paths>` lists up to `maxListedPaths` changed paths, then `and <n> more`. The `hint` text, when configured, follows the last sentence. No tool schema or normal-call text is added.

##### Reminder

```markdown
Verification reminder: you changed <paths> this turn and have not run a check since. Before you finish, run the project's own checks (tests, type check, lint or build, whichever this project uses) and fix what fails. If you already verified the change another way, say what you ran. If no check exists or you cannot run one, say so in your answer instead of implying the change was verified. Your last reply is already shown, so add only what the check changed instead of repeating it. If you offered next steps with propose_next_actions this turn, offer them again as your very last call after the checks: that offer is hidden once more work follows it.
```

##### Failed check

```markdown
Verification reminder: you changed files this turn, and the last run of `<checks>` failed. No check has run since the change to <paths>. The work is not done while a check fails: fix the cause and run it again. If it already failed before the change, or you cannot fix it, say so plainly in your answer and do not present the work as finished. Your last reply is already shown, so add only what the check changed instead of repeating it. If you offered next steps with propose_next_actions this turn, offer them again as your very last call after the checks: that offer is hidden once more work follows it.
```

#### Token effect

Zero tokens in turns that need no reminder. When it fires, the reminder adds its own text to retained history and costs one extra model step for that turn.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Review offer

#### What the model sees

With `reviewAfterFiles` above 0, a top-level agent whose changes reach that count and whose checks are settled receives this message once, unless it already started `reviewTool`. `<n>` counts the changed files.

##### Offer

```markdown
Review suggestion: you changed <n> files this turn and nobody has reviewed the result. If this completes a piece of work, start <reviewTool> now with what was asked, what changed and how you checked it. If the work is not complete or a review would add nothing, finish without mentioning this message.
```

#### Token effect

Zero tokens unless it fires; then its own text, one model step, and whatever the review costs.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the gate is a poor fit. They are current package constraints, not a task backlog.

- **Command-pattern detection** — a check counts only when its shell command matches `verificationPatterns`. A custom script with an unrelated name, or a program run to confirm behavior, draws a reminder unless you add a pattern; the cost is one step in which the model says what it ran.
- **No terminal sessions** — a check run in a persistent terminal is not recognized.
- **Checks are compared by their command** — a command that matches a pattern but verifies nothing, such as `echo npm test`, counts, and a failure settled through a different command still draws one reminder.
- **A page is not judged** — opening the page counts, whatever it shows; reading it is the model's work.
- **In-memory record** — a session resumed from persistence starts with an empty record, so changes made before the resume are not reminded about.
- **Changes from a finished parent's time** — a subagent that ends after its parent left memory reports to nobody.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and directions that are not decided. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

Open questions: reading the workspace manifest to name the repository's own check commands in the reminder, and counting a run of the program under test as verification for tasks where no test suite exists.

</details>
