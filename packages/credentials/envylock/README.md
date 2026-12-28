---
description: "EnvyLock, the encrypted vault of API keys, passwords, and other values an agent can use and does not see: what it protects, how masking works, and what it cannot prevent, for users, reviewers, and maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-envylock

## Summary

`ta-envylock` keeps values such as API keys and passwords in an encrypted folder and lets an agent work with their names. The user types a value into a form, the agent gets its name, and host code uses it on the agent's behalf. Stored values and the secrets of the project's `.env` files show as `[EnvyLock:NAME]` in tool results and in the session log. A program that receives a value can still disguise or send it; [what it cannot prevent](#what-it-cannot-prevent) lists such cases.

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

Mount it in the host composition of a surface that can show the form; the `web-app` bundle already does. It provides `ctx.envylock` and needs `ctx.agents`, `ctx.sessions`, `ctx.sessionProjections`, and `ctx.tools`; with `ctx.fs` it also labels `.env` files. The model reaches it through [tool-envylock](../tool-envylock/README.md).

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-envylock'
```

| Field | Default | Meaning |
|---|---|---|
| `taHome` | `$TA_HOME` or `~/.ta` | Harness home that holds the vault folder |
| `maxItems` | `12` | Most fields one form may ask for |

### Where the values are

The folder is `$TA_HOME/.envylock`, readable only by its owner and hidden in the Windows file explorer. `vault.json` holds each value encrypted with AES-256-GCM, next to its readable name, purpose, and hosts. `key.json` holds the key that opens them:

- **On Windows** the key is sealed for the signed-in user by the system's data protection, so a copy of the folder is useless on another account or computer.
- **On macOS and Linux** the key is an owner-only file in the same folder, so whoever copies the whole folder can open it. The form says so.

A value belongs to the workspace it was saved from, or to every workspace when the agent asked for a `global` one. Its name, visibility, hosts, and command consent are bound to the encrypted value, so editing them in the file makes the value unreadable instead of widening its use.

### What it protects against

| Way a value could reach the model or the log | What happens |
|---|---|
| The form's answer | It goes to the vault alone; the notice to the agent holds names |
| A command or a web page prints the value | Masked in the result, also in JSON escapes, percent-encoding, hexadecimal, and Base64 |
| Background output, notices, and hook text | Masked before they enter the session log |
| A background job's live output in the user's tasks tab | Masked over everything the job printed so far, so a value that arrived in two chunks is recognized |
| An old value that a running program still prints after it was replaced or deleted | Masked until TraceAgent closes |
| The user pastes a stored value in the chat | Masked before it enters the session log |
| Reading the vault folder with a file or shell tool | Refused when the call names the folder |
| Reading a `.env` file, by any tool | Its secret values show as labels; see [`.env` files](#env-files) |
| An edited vault file that adds a host or drops the question | The value no longer opens |

### Values from another page

Host code that takes a key on a page of its own, such as the Plugins page, stores it with `saveShared()`, visible in every workspace. `fillShared()` puts such values where a setting has the label `[EnvyLock:NAME]`, as the [MCP client](../../mcp/mcp-client/README.md) does for `env` and `headers`.

<a id="env-files"></a>
### `.env` files

The `.env` files of a session's workspace, `.env.local` and the like included, are found before its first tool call and whenever a call names one. Their secret values are hidden like the vault's, and the file tools show the file with labels:

```dotenv
# Main settings
OPENAI_API_KEY=[EnvyLock:OPENAI_API_KEY]
PORT=3000
DATABASE_URL=postgres://app:[EnvyLock:DATABASE_URL.password]@db:5432/shop
```

- **The file on disk keeps its real values.** Programs read it as before. An agent edits the labelled text, and each label is written back as its value: unchanged where it stands, quoted anew where it moved.
- **What is not a secret stays visible:** numbers, switches, names, paths, addresses without a login, comments, and templates such as `.env.example`. A value that is not recognized as a setting is hidden.
- **Short or ordinary passwords** such as `postgres` are hidden beside their variable, not everywhere, because the word is in ordinary text too.
- **A second value of the same name** gets a longer label, `[EnvyLock:NAME#2]` or `[EnvyLock:NAME@apps/web/.env]`. The vault's own names come first.
- **A label works only as a value in a `.env` file.** A call that puts one into another file or into a command is refused.
- **Putting a value of the vault into a file asks the user** and is refused where Git would commit the file.

<a id="what-it-cannot-prevent"></a>
### What it cannot prevent

- **A command that gets a value can do anything with it.** It can reverse it, split it, or send it to another site. That is why commands ask first unless the user turned the question off.
- **Any program running as the same user can open the vault.** The folder check stops a call that names it, not a program that finds it.
- **A secret in a `.env` file that looks like a setting is shown:** ordinary words under a name that says nothing, such as `LOGIN=admin:summer`.
- **Agents that run outside TraceAgent's tools,** such as Codex or Claude Code sessions, read files themselves and see a `.env` file as it is.
- **Undo history holds the real file.** Checkpoints keep a `.env` file with its values, on this computer.
- **A file on another machine or in a container** is recognized by its form, and only when the call names it.
- **A file that a command writes holds the plain value.** Reading it back through a tool is masked; the file is not. Output too long for a result is kept in such a file.
- **While a value is still being printed, up to five of its characters can show** in the background tasks tab, or seven of an encoded form, until the rest arrives.
- **A value typed in the chat before it was stored** is already in that session's log and was already sent to the model provider. Replace such a key at its service.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Names are the interface.** Everything the service returns for display is an `EnvyLockEntryInfo`, which has no field for a value. Only `open()` returns values, for host code that uses them.
- **Two masking layers.** A `tools/execute` wrapper mounted before all others masks results and errors, so nested callers and hooks see masked text. `ctx.sessions.filterText()` masks whatever else enters the log, and the log is the only source of model history. The background tasks tab reads job output through the same filter, with `ctx.sessions.filteredText()`.
- **Refusing what cannot be hidden.** A value under six characters is refused, because masking it everywhere would garble ordinary output.
- **Labels are a view, not a copy.** `ctx.fs.setTextView()` changes what text operations show and accept, so no labelled file exists on disk. Byte operations keep the real content, which makes copies and undo exact.
- **The memory note belongs to the host.** After each change the service rewrites one note per notebook that lists names and purposes, so the agent remembers what exists without having to record it.
- **A form does not stop the agent.** `request()` returns when a window can show the form. One agent's forms queue behind each other, and each start and end is an ignorable `envylock/form` event, from which a reopened session learns which forms are gone.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `EnvyLockService`: open forms, storage rules, memory note, masking hooks, folder check |
| [`src/vault.ts`](src/vault.ts) | The two files, encryption, and the cross-process writer lock |
| [`src/redact.ts`](src/redact.ts) | The spellings of a value that masking recognizes |
| [`src/dotenv.ts`](src/dotenv.ts) | Reading a `.env` file without losing a character, and which of its values are secret |
| [`src/envfiles.ts`](src/envfiles.ts) | Finding the files, their labels, and the way back from labels to values |
| [`src/diagnose.ts`](src/diagnose.ts) | What is wrong with a value, said without showing it |
| [`src/ignored.ts`](src/ignored.ts) | Whether Git leaves a file out |
| [`src/win32.ts`](src/win32.ts) | Windows data protection and the hidden attribute |
| [`src/types.ts`](src/types.ts) | Client-safe form and listing types |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [EnvyLock subsystem page](../../../docs/subsystems/envylock.md) — the exact request, answer, and entry types.
- [tool-envylock](../tool-envylock/README.md) — the tools the model calls.
- [ui-envylock](../../client/ui-envylock/README.md) — the form and the Settings list.
- [credentials](../credentials/README.md) — the separate store for the harness's own provider keys.
- [Agent Note](../../../.agents/notes/implemented/feature/2026-12-23-envylock-values-an-agent-uses-and-never-sees.md) — the design, its alternatives, and the threat model.

-----

<a id="model-experience"></a>
## Model Experience

### Masked text

#### What the model sees

`[EnvyLock:NAME]` in place of a stored value or a secret of a `.env` file, in tool results and in user messages.

#### Token effect

One short marker per occurrence, usually shorter than the value.

#### KV Cache effect

None after the text is logged; masking runs before an event enters the log and never rewrites a logged one.

### Memory note

#### What the model sees

One note in the workspace notebook, and one in the global notebook, that lists the stored names with their label and purpose. `ta-agent-memory` shows it in later sessions.

##### Memory note

```markdown
EnvyLock keeps these values for you. You can use them and never see them: envylock_run puts them in a command, envylock_http in a web request, and envylock_request asks the user for a new one or a replacement. Stored:
- RESEND_API_KEY: Resend API key. Sends the test emails.
```

#### Token effect

At most 2,000 characters per notebook.

#### KV Cache effect

Follows `ta-agent-memory`: a session reads its notes when it starts.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The cases a vault of this kind cannot prevent are under [What it cannot prevent](#what-it-cannot-prevent). The rest is deferred work:

- **No system key store on macOS and Linux.** Keychain and Secret Service would keep the key out of the folder.
- **A very large workspace is searched in part.** After 20,000 folders the search stops; a file beyond them is found when a call names it. After a search that took long, a new file below the workspace folder can be missed for a while (100 ms of searching: five seconds) when a program reads it and neither the call nor its result names it; one in the workspace folder itself is seen at once.
- **Masking knows a fixed list of encodings.** A compressed, encrypted, or custom-encoded value passes through.
- **A piece of a value can pass.** Two pieces with other text between them are recognized; a value cut into three pieces, or into pieces under six characters, is not. The scheme of an address, such as `postgres://`, is never masked by itself.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The vault file is the only state; authenticated encryption already rejects an entry that disagrees with its facts.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
