---
description: "The five model-facing EnvyClock tools: ask the user for API keys and passwords in a private form, and use them in a command or a web request by name, for users and maintainers choosing or configuring them."
kind: "package-reference"
---

# @eddym06/traceagent-tool-envyclock

## Summary

`ta-tool-envyclock` gives the agent five tools over the [EnvyClock vault](../envyclock/README.md). `envyclock_request` shows the user a form for one or more values, `envyclock_run` runs a command with stored values as environment variables, `envyclock_http` sends a web request with them, `envyclock_list` shows which ones exist, and `envyclock_forget` deletes one. The tools take and return names. A use the user has not allowed yet asks first, whatever autonomy level the session has.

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

The `agent`, `manual`, and `creator` presets include it. It needs `ctx.tools`, `ctx.systemPrompt`, `ctx.envyclock`, and `ctx.shellEnv`; where no surface mounts the vault, the tools stay absent.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-envyclock'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | Shell tool `envyclock_run` uses; `auto` picks `bash` when the agent has it and `pwsh` otherwise |
| `requestTimeoutMs` | `60,000` | Time limit of a web request that names none |
| `maxResponseBytes` | `32,000` | Bytes of a response body returned to the model |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-envyclock) is the exhaustive source.

### When the user is asked

| Use | Question |
|---|---|
| A command | Every time, unless the user turned on "use in commands without asking me" for that value |
| A web request to a host shown on the form | None: saving the form approved it |
| A web request to another host | Every time |
| Deleting a value | Every time |

A session that turns approval questions off refuses these uses instead of allowing them.

### While a form is open

The agent is not stopped: it finishes what does not need the values and ends its turn. Saving or declining the form opens the next turn, or reaches the running one. A message from the user closes the form without saving anything, and the agent learns so together with the message. A form that a restart ended is reported when the session opens again.

### Which of the two to use

`envyclock_http` is the narrower one: TraceAgent sends the request itself, over https or to this computer, does not follow redirects, and leaves cookies out of the answer, so the value reaches only the approved host. `envyclock_run` is for programs that need the value, such as a test suite or a command-line client. Such a program replaces a `.env` file: it reads the variable from its environment.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`envyclock_run` lends the values through `ctx.shellEnv.lend()` and then dispatches one nested call of the session's shell tool, so sandbox, time limits, and background handling are the shell tool's own and the values never appear in an argument. The loan ends with the call. `envyclock_http` settles the destination host before it reads any value and accepts a placeholder in the path, the query, a header, the body, or the login, never in the host. A value is escaped for the format around it: JSON, form, or address.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The tools, their consent questions, the notices about forms, and the guidance section |
| [`src/http.ts`](src/http.ts) | Request planning, filling in values, and reading the answer |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [envyclock](../envyclock/README.md) — the vault, what it protects, and what it cannot.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-envyclock) — the exact argument schemas.
- [tool-run-chain](../../shell/tool-run-chain/README.md) — owner of the nested shell call this package reuses.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

One guidance section at the shell tool's order.

##### EnvyClock guidance

```markdown
## EnvyClock
EnvyClock holds API keys, passwords, tokens, and other personal values. You can use them and never see them.
- When a task needs such a value, call envyclock_request: the user gets a form, you go on with the rest of the work, and a message tells you the names of what was saved. Ask for everything the task needs in one form. Never ask for a value in the chat, and never create or edit a .env file to hold one.
- Use a value with envyclock_http for a web request (write <<NAME>> where it goes) or envyclock_run for a command, which receives it as an environment variable: $NAME in bash, $env:NAME in PowerShell. Prefer envyclock_http when one request is enough, because the value then reaches only the host the user approved.
- Programs read the value from their environment, so write code that reads process.env.NAME or its equivalent, and start the program with envyclock_run.
- Results show [EnvyClock:NAME] where a value was hidden; never write that text into a file, and never try to print, encode, copy, or save a value.
- If a service rejects a value, call envyclock_request with the same name so the user can replace it.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Form notices

#### What the model sees

One user-role notice per form that ends, with the names it asked for: saved, declined, failed, closed by a message, or lost in a restart. It never holds a value.

#### Token effect

One or two sentences per form.

#### KV Cache effect

Appended to the history; earlier messages do not change.

### Tool schemas

#### What the model sees

The generated [`envyclock_*` schemas](../../../docs/tool-catalog.md#eddym06traceagent-tool-envyclock). The Web surface defers `envyclock_list` and `envyclock_forget` until the model looks for them.

#### Token effect

Fixed schema cost of the tools that are not deferred.

#### KV Cache effect

Prefix-stable while the schemas remain unchanged.

### Tool results

#### What the model sees

Names, never values: which ones were saved or left empty, a command's output, or a response's status, a few headers, and its body, all masked.

##### envyclock_request result

```markdown
Saved in EnvyClock: RESEND_API_KEY. Use them with envyclock_run or envyclock_http.
Left empty by the user: DATABASE_PASSWORD.
```

#### Token effect

Bounded by the shell tool's output limits and by `maxResponseBytes`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No `.env` file is written.** A program that reads only a file on disk, not its environment, needs the user to create it.
- **A token in a response body is shown.** A login endpoint that answers with a new token shows that token to the model, because the vault does not know it.
- **One command, one shell call.** The variables are gone for the next command, so each command that needs a value goes through `envyclock_run`.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The loan of a value ends in the same call that starts it, so there is no state for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
