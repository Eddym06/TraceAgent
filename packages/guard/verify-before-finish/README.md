---
description: "Advisory finish gate that asks the model to verify, or to say it could not, when a turn ends after file changes with no check run since, for users and maintainers choosing, configuring, or debugging the plugin."
kind: "package-reference"
---

# @eddym06/traceagent-verify-before-finish

## Summary

This package keeps a model from reporting a change as done when it never ran a check. If the agent changed files and ran no test, type check, lint or build since its last change, the plugin steers one more step as the turn ends, asking for a check or an honest statement that none ran. The reminder is advisory and fires once per user turn by default. Read-only turns, prose-only changes and verified turns stay silent. The `agent`, `ask`, `plan` and `creator` presets mount it.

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

Choose it for agents that change files and run commands. Avoid it where a final answer without a check is normal, for example an agent that only drafts text, because a reminder costs one extra model step whenever the gate fires. The gate does not run any command itself and never blocks a turn: it asks, once, and then lets the turn end.

### Setting what counts

When your repository needs different rules, mount the plugin with configuration:

```yaml
- name: '@eddym06/traceagent-verify-before-finish'
  config:
    maxReminders: 1                  # reminders per user turn before the turn may end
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
| `onlyWithProjectChecks` | `true` | Remind only when the workspace root shows a way to check; a folder with none ends quietly |
| `checkMarkers` | `package.json`, `pyproject.toml`, `pytest.ini`, `tox.ini`, `noxfile.py`, `setup.cfg`, `Cargo.toml`, `go.mod`, `Makefile`, `deno.json`, `deno.jsonc`, `composer.json`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `Gemfile` | Files whose presence in the workspace root means the project can be checked. A `package.json` counts only when its `scripts` define a `test`, `lint`, `typecheck`, `type-check`, `check`, `build`, `verify` or `ci` step other than the `npm init` placeholder |
| `ignoredPaths` | prose documents (`.md`, `.mdx`, `.markdown`, `.txt`, `.rst`, `.adoc`) | Changed paths that need no verification |
| `maxReminders` | `1` | Reminders per user turn |
| `maxListedPaths` | `5` | Paths named in the reminder before it counts the rest |
| `hint` | empty | Text appended to the reminder, for example the exact commands of your repository |

Invalid configuration fails at startup, never as a silent change of behavior: an invalid regular expression, an empty `mutatingTools` or `shellTools` list, an empty `checkMarkers` list while `onlyWithProjectChecks` is on, or a count that is not an integer of at least 1. The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-verify-before-finish) lists every accepted value.

### What you get

A model that edits a file and then answers without running a check receives one reminder and gets another step to run the project's checks or to say plainly that it could not. A model that ran a test, type check, lint or build after its last change never sees the reminder. A check that ran and failed still counts as run: the model saw the output, so asking again would not help. In a folder with nothing to run, such as a loose script with no manifest, the reminder stays silent: there is no project check to ask for, and the model's own answer says what it ran.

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

Each agent has one record, kept in a `WeakMap` and cleared by a new user message (`agent/pre-step`):

- A successful call to a `mutatingTools` tool adds its paths to the record and marks it unverified. Paths come from `file_path`, `to` (the destination of `move_file` and `copy_file`), `edits[].file_path` or `paths[]`; a call that names none counts as an unknown path. A call with `preview: true`, a `codemod` call without `apply`, a failed call, and a path matching `ignoredPaths` change nothing.
- A successful `verificationTools` call (by default `run_tests`) marks the record verified. A run that reports failing tests still counts, because the model saw the failures; a call that returned an error did not run.
- A `shellTools` call whose `command` matches a `verificationPatterns` entry marks the record verified. A call that failed with an `[exit code: N]` marker still counts, because it ran; a call that failed without one, such as a call the approval policy declined, does not.
- Verification applies to changes made before it. A later change marks the record unverified again.

### Delivery

On `agent/turn-stopping`, when the record holds unverified paths, fewer than `maxReminders` reminders went out, and the workspace shows a way to check (or `onlyWithProjectChecks` is off), the plugin calls `agent.steer()` with a user message whose source is `{ kind: 'plugin', plugin: 'verify-before-finish', form: 'notice', summary: '<n> unverified change(s)' }`. The loop sees a pending next-step message and does not end the turn, so the model takes one more step. The message is appended to the session log like any other message.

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

When a turn ends with unverified changes, the agent receives the message below as a plugin notice. `<paths>` lists up to `maxListedPaths` changed paths, then `and <n> more`. The `hint` text, when configured, follows the last sentence. No tool schema or normal-call text is added.

##### Reminder

```markdown
Verification reminder: you changed <paths> this turn and have not run a check since. Before you finish, run the project's own checks (tests, type check, lint or build, whichever this project uses) and fix what fails. If you already verified the change another way, say what you ran. If no check exists or you cannot run one, say so in your answer instead of implying the change was verified. Your last reply is already shown, so add only what the check changed instead of repeating it. If you offered next steps with propose_next_actions this turn, offer them again as your very last call after the checks: that offer is hidden once more work follows it.
```

#### Token effect

Zero tokens in turns that need no reminder. When it fires, the reminder adds its own text to retained history and costs one extra model step for that turn.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the gate is a poor fit. They are current package constraints, not a task backlog.

- **Command-pattern detection** — a check counts only when its shell command matches `verificationPatterns`. A custom script with an unrelated name, or a program run to confirm behavior, draws a reminder unless you add a pattern; the cost is one step in which the model says what it ran.
- **Shell commands only** — verification through a terminal session or a browser is not recognized.
- **The gate does not judge the result** — a check that ran and failed counts as run, and a command that matches a pattern but verifies nothing, such as `echo test`, counts too.
- **In-memory record** — a session resumed from persistence starts with an empty record, so changes made before the resume are not reminded about.
- **One agent, one record** — a parent and its subagent never share a record.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and directions that are not decided. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

Open questions: reading the workspace manifest to name the repository's own check commands in the reminder, and counting a run of the program under test as verification for tasks where no test suite exists.

</details>
