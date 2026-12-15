---
description: "Delegation to external coding agents from TraceAgent: which agents are supported, how each one is found and started, and what the settings card controls."
kind: "package-reference"
---

# @eddym06/traceagent-host-external-agents

## Summary

This package lets the TraceAgent model delegate work to Claude Code, Codex, OpenCode, Cursor, Goose, or Antigravity. Nothing is registered until the user enables an agent in Settings, and only an agent found on this computer gets a tool.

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

The Web bundle mounts it. Install an agent and sign in to it yourself, then open Settings, Plugins, External agents, enable it, and save. Each agent takes a permission level, a note that tells the model when to use it, and for Claude Code, Codex, and Antigravity a model name.

| Agent | How it runs | Found by |
|---|---|---|
| Claude Code | The Claude Code subagent provider, running your installed `claude.exe` | `PATH` |
| Codex | The Codex subagent provider, running your installed `codex` | `PATH` |
| OpenCode | `opencode acp` over the Agent Client Protocol | `PATH` |
| Cursor | `agent acp` over the Agent Client Protocol | `PATH` or `%LOCALAPPDATA%\cursor-agent` |
| Goose | `goose acp --with-builtin developer` | `PATH` |
| Antigravity | `agy --mode <mode> --print <task>`, one process per task | `PATH` or `%LOCALAPPDATA%\agy\bin` |

TraceAgent never reads or asks for the agents' credentials; the card only reports that a Claude Code or Codex sign-in file exists.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`ExternalAgentsGateway` installs the `external-agents` settings section and, on each change, mounts or disposes one provider plugin and one `tool-subagent` instance per agent. The `externalAgents.list` Remote waits for that to finish, so its `active` and `error` fields match the saved settings. A `.cmd` shim is started through the command interpreter with fixed arguments only; the print provider refuses a shim because its task text would pass through `cmd`.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Settings section, registration, Remote, prompt section |
| [`src/catalog.ts`](src/catalog.ts) | The supported agents and their commands |
| [`src/detect.ts`](src/detect.ts) | Finding programs and sign-in files |
| [`src/print-provider.ts`](src/print-provider.ts) | Provider for a one-shot print command |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Subagent capability](../../subagent/subagent/README.md) — the provider registry these agents join.
- [Delegation tool](../../subagent/tool-subagent/README.md) — the tool each enabled agent gets.
- [ACP provider](../../subagent/subagent-acp/README.md) — how protocol agents are driven and their permission requests answered.

-----

<a id="model-experience"></a>
## Model Experience

### Enabled agent tools

#### What the model sees

One `subagent_<name>` tool per enabled agent that was found, with the schema of the delegation tool.

#### Token effect

One tool schema per enabled agent on every request.

#### KV Cache effect

Enabling or disabling an agent changes the tool list, which can invalidate reuse for sessions already open.

### Agent list

#### What the model sees

A system-prompt paragraph that introduces the external agents, followed by one line per enabled agent with its tool name, product name, and the user's note.

#### Token effect

A short paragraph plus one line per enabled agent; nothing when none is enabled.

#### KV Cache effect

Prefix-stable while the enabled agents and their notes are unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Outside TraceAgent's sandbox** — each agent runs as its own program with its own permission rules.
- **One task per run** — an agent starts with only the delegation prompt and is not resumed.
- **Sign-in is not verified** — only Claude Code and Codex sign-in files are looked for; other agents show an unchecked sign-in until a run fails.
- **Model choice** — agents reached over the Agent Client Protocol use their own configured model.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

**Runtime invariant:** No companion is published. The settings section, Remote, prompt section, providers, and tools are effect-owned.
