<div align="center">

<img src=".github/assets/readme/hero.png" alt="TraceAgent: the autonomous coding agent you can supervise, because every step it takes leaves a trace" width="100%" />

<br />

[![npm](https://img.shields.io/npm/v/@eddym06/traceagent?style=flat-square&color=4b5160&label=npm)](https://www.npmjs.com/package/@eddym06/traceagent) [![Release](https://img.shields.io/github/v/release/Eddym06/TraceAgent?style=flat-square&color=4b5160&label=desktop)](https://github.com/Eddym06/TraceAgent/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE) [![Node.js](https://img.shields.io/badge/node-22.19%2B%20%7C%2024%2B-339933?style=flat-square)](package.json) [![Based on DeepSeek Harness](https://img.shields.io/badge/based%20on-DeepSeek%20Harness-4f46e5?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)

[Quick start](#quick-start) · [Features](#features) · [Run it](#run) · [Costs](#what-it-costs) · [Architecture](#how-it-works) · [Docs](#documentation)

English | [中文](README.zh.md)

</div>

## What is TraceAgent?

**TraceAgent is an open-source coding agent that works on its own for long stretches and keeps a full record of everything it does.** You give it a task; it reads your project, plans, edits files, runs commands and tests, and delegates side work to subagents. Every step lands in a trace you can read, review, and roll back turn by turn, so you can let it run unattended and step in only when something needs you.

The name carries both meanings of the word. A *trace* is the record the agent leaves behind: navigable, reviewable, reversible. To *trace* is to plot a path and follow it alone. The record is what makes the autonomy safe to use.

TraceAgent runs on your own machine as a desktop app, a browser workspace, a terminal UI, or a headless CLI, all driven by the same engine. It is tuned for DeepSeek models, which keeps a long session in the range of cents to a few dollars, and it works with any OpenAI- or Anthropic-compatible provider.

<div align="center">
  <img src=".github/assets/readme/tour.gif" alt="Recording of the TraceAgent desktop app: a task to fix failing tests is typed, the agent runs the tests, edits the file and runs them again, then the Trajectory view shows every step" width="92%" />
  <br />
  <sub>The desktop app fixing a failing test on a demo project. Model replies are scripted for the recording; the commands and the edit run for real.</sub>
</div>

<table>
  <tr>
    <td width="50%" align="center"><a href=".github/assets/readme/app-home.png"><img src=".github/assets/readme/app-home.png" alt="TraceAgent new session screen with the todo-api workspace selected" /></a><br /><sub>Start from a folder and a task</sub></td>
    <td width="50%" align="center"><a href=".github/assets/readme/app-trajectory.png"><img src=".github/assets/readme/app-trajectory.png" alt="Trajectory view with a timeline of model and tool steps and a checkpoint" /></a><br /><sub>Trajectory: every model and tool step</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href=".github/assets/readme/app-review.png"><img src=".github/assets/readme/app-review.png" alt="Chat next to the Files panel showing a one-line diff of src/paginate.js" /></a><br /><sub>Review the diff, then Keep or Undo</sub></td>
    <td width="50%" align="center"><a href=".github/assets/readme/app-presets.png"><img src=".github/assets/readme/app-presets.png" alt="Agent presets settings with the Manual, Plan, Agent and Creator modes" /></a><br /><sub>Agent presets: Manual, Plan, Agent, Creator</sub></td>
  </tr>
</table>

> [!WARNING]
> TraceAgent is a developer preview and changes quickly, including breaking changes. Read the [safety notice](SAFETY.md) before you run untrusted tasks or plugins.

## Quick start

You need **Node.js 22.19+ or 24+** and an API key from [DeepSeek](https://platform.deepseek.com/) or another provider.

<div align="center">
  <img src=".github/assets/readme/quickstart.gif" alt="Terminal animation: set DEEPSEEK_API_KEY, then start the web workspace, the terminal UI, or a headless task with npx" width="80%" />
</div>

```sh
# macOS / Linux
export DEEPSEEK_API_KEY="your-api-key"
npx @eddym06/traceagent web
```

```powershell
# Windows PowerShell
$env:DEEPSEEK_API_KEY = "your-api-key"
npx @eddym06/traceagent web
```

The web workspace opens at `http://127.0.0.1:3080`. You can also skip the variable and add your key later in **Settings → Models**.

| I want to… | Run |
|---|---|
| Use the browser workspace | `npx @eddym06/traceagent web` |
| Stay in the terminal | `npx @eddym06/traceagent --profile tui` |
| Run one task from a script or CI | `npx @eddym06/traceagent --profile headless "run the tests and explain any failures"` |
| Use the desktop app | Download [`TraceAgent.exe`](https://github.com/Eddym06/TraceAgent/releases/latest) |

## Features

| | |
|---|---|
| **🧭 A trace you can trust**<br>Every turn is recorded: messages, tool calls, file edits, and command output. The **Trajectory** view shows the full path, and **Undo** rolls back a turn's file changes, even outside a Git repository. | **🌿 Git Control built in**<br>Inspect diffs, stage, commit, pull, push, and browse the commit graph from the Overview rail, and restore the automatic safety copies TraceAgent keeps of your files. |
| **⚡ Run commands from chat**<br>Shell code blocks in chat get **Copy** and **Run**. A run opens a compact live terminal with clickable URLs, **Background**, and **Stop**, and the agent can read its output. | **🧠 Built for long, unattended runs**<br>Long commands move to the background on their own, servers stay alive as services, and the agent closes its turn and wakes up when a job finishes instead of blocking. |
| **🎛️ Agent presets**<br>Pick how each new task works: **Manual** asks permission before edits or commands, **Plan** explores and produces a decision-complete plan before any change, **Agent** is the full autonomous coding agent, and **Creator** has full access for building Cordis plugins and changing TraceAgent itself. Duplicate any preset to make a custom mode. | **🧩 Everything is a plugin**<br>Tools, model providers, MCP servers, skills, subagents, workflows, and UI panels compose through `cordis.yml` profiles. Inspect and configure them live in **Settings → Plugins**. |
| **🤝 Delegate to other agents**<br>Hand work to **Claude Code, Codex, OpenCode, Cursor, Goose, or Antigravity** from **Settings**, each with its own access mode and model. | **🪶 Frugal with tokens**<br>Repeated terminal lines fold into one, progress bars keep only their last state, and very large outputs reach the model as a summary that keeps every error line, so long sessions stay cheap. |

Also included: [MCP servers and memory](docs/user/guide/mcp-memory.md), [scheduled reminders](docs/user/guide/schedule.md), [review sessions from GitHub webhooks](docs/user/guide/github-review.md), a [Python SDK](docs/user/guide/python-sdk.md), an [Agent Client Protocol server](packages/acp/README.md), and an English and Spanish interface.

<a id="run"></a>

## Run

TraceAgent has four interfaces over one engine. Pick the one that fits the moment.

### 🖥️ Desktop app (Windows `.exe`)

1. Download **`TraceAgent.exe`** from the latest [GitHub Release](https://github.com/Eddym06/TraceAgent/releases/latest).
2. Run the installer. On an unsigned build, Windows SmartScreen may ask for confirmation: choose **More info → Run anyway**.
3. Open **TraceAgent** from the Start menu. The app manages its local backend and downloads updates in the background; click **Restart to Update** when one is ready, or check the **Updates** section in **Settings**.

<details>
<summary><b>Launch or package the desktop app from source</b></summary>

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm run start:desktop                      # open Electron
pnpm run dev:desktop                        # rebuild workspace packages, then open Electron
pnpm run package:desktop:win:x64:unsigned   # build TraceAgent.exe
```

Installer artifacts (`TraceAgent.exe`, `.blockmap`, `latest*.yml`) are written under `apps/desktop/`.

</details>

### 🌐 Web workspace

```sh
npx @eddym06/traceagent web                      # http://127.0.0.1:3080
npx @eddym06/traceagent web --port 4000 --no-open
```

Over SSH the command prints the host URL instead of opening a browser. The [Web UI guide](docs/user/guide/index.md) covers models, workspaces, and your first task.

### ⌨️ Terminal UI and headless CLI

```sh
npx @eddym06/traceagent --profile tui
npx @eddym06/traceagent --profile headless "inspect this repository and summarize the architecture"
```

<details>
<summary><b>Custom profiles and config inspection</b></summary>

```sh
traceagent --profile my-workspace --from-default-profile web   # create a profile from the web template
traceagent --profile web --dump-config                         # print the composed profile without booting
traceagent --profile web --help                                # list a profile's options
```

The [CLI reference](apps/cli/reference/README.md) documents profile boot and app arguments.

</details>

### Run from source

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs        # or install.cmd on Windows, ./install.sh on macOS and Linux
pnpm traceagent web     # pnpm traceagent dev for live reload
```

`install.mjs` checks Node.js, sets up `pnpm`, installs dependencies, builds the project, and installs optional helpers into `~/.ta/tools`. From a checkout, replace `npx @eddym06/traceagent` with `pnpm traceagent` in any command above.

## What it costs

TraceAgent itself is free and open source under the MIT license. There is no subscription: you pay your model provider for the tokens you use, and nothing else.

<div align="center">
  <img src=".github/assets/readme/cost-per-session.png" alt="Bar chart of the model cost of one long agent session: DeepSeek V4.1 Flash $0.33 off-peak and $0.66 peak, DeepSeek V4 Pro $1.43 and $2.85, Claude Sonnet 5.5 $5.48, GPT-6.2 Sol $5.48, Claude Opus 5.5 $10.96, GPT-6.3 Astra $21.92" width="92%" />
</div>

### How you pay for each tool

| Tool | How you pay | Price per month |
|---|---|---|
| **TraceAgent** | Free (MIT). You bring an API key and pay per token. | $0 plus model usage |
| **Claude Code** | A Claude subscription, or an Anthropic API key billed per token | Pro $20 ($17 billed yearly) · Max $100 (5× Pro usage) · Ultra $200 (10× Pro usage) |
| **Codex** | A ChatGPT subscription, usage-based credits, or an OpenAI API key | Plus $20 · Pro from $100 ($100, $200 or $500) · Free and Go include limited Codex access |

### List prices per million tokens (USD)

| Model | Used by | Input | Cached input | Output |
|---|---|---:|---:|---:|
| DeepSeek V4.1 Flash, off-peak | TraceAgent default | $0.15 | $0.003 | $0.60 |
| DeepSeek V4.1 Flash, peak | TraceAgent default | $0.30 | $0.006 | $1.20 |
| DeepSeek V4 Pro, off-peak | TraceAgent | $0.66 | $0.022 | $1.98 |
| DeepSeek V4 Pro, peak | TraceAgent | $1.32 | $0.044 | $3.96 |
| Claude Sonnet 5.5 | Claude Code (API key) | $2.00 | $0.10 | $10.00 |
| Claude Opus 5.5 | Claude Code (API key) | $4.00 | $0.20 | $20.00 |
| GPT-6.2 Sol | Codex (usage-based) | $2.00 | $0.10 | $10.00 |
| GPT-6.3 Astra | Codex (usage-based) | $8.00 | $0.40 | $40.00 |

DeepSeek charges half price off-peak. Peak hours are 01:00–04:00 and 06:00–10:00 UTC, Monday to Friday, excluding Chinese public holidays; every other hour is off-peak.

### Reading the comparison

- **The example session** in the chart sends 12 million input tokens (90% served from cache) and receives 200,000 output tokens, which is typical of a long agent run where each step re-reads the conversation. On those list prices, DeepSeek V4.1 Flash costs about 8 to 17 times less than Claude Sonnet 5.5 or GPT-6.2 Sol for the same token counts.
- **It is not a like-for-like quality comparison.** The models differ in capability, and each vendor's tokenizer turns the same text into a different number of tokens. Anthropic also bills cache writes at 1.25× the input price, which the example leaves out, so Claude's real figure is slightly higher.
- **Subscriptions and per-token billing are different deals.** Claude and ChatGPT plans charge a flat monthly fee with usage windows; per-token billing has no cap and no minimum. Which is cheaper depends on how much you use and how often you would hit a plan's limits.
- **You are not locked in.** TraceAgent can use Anthropic- or OpenAI-compatible endpoints directly, or delegate a task to Claude Code or Codex through your existing subscription.

<sub>Prices checked on 2026-12-16 from the official pages: [DeepSeek API pricing](https://api-docs.deepseek.com/quick_start/pricing), [Claude API pricing](https://platform.claude.com/docs/en/about-claude/pricing), [Claude plans](https://claude.com/pricing), and [Codex pricing](https://learn.chatgpt.com/docs/pricing). Vendors change prices often; check those pages before you decide.</sub>

## How it works

TraceAgent is based on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and built on [Cordis](https://github.com/cordiverse/cordis), a plugin system described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512). The engine owns the agent loop and the session record; everything else, from file tools to model providers, is a plugin that a profile mounts.

```mermaid
flowchart LR
  D["Desktop app"] --> E
  W["Web workspace"] --> E
  T["Terminal UI"] --> E
  H["Headless CLI and CI"] --> E
  E["Engine: agent loop and session trace"] --> P["Plugins composed by a cordis.yml profile"]
  P --> Tools["Tools: files, shell, terminal, Git, web, browser"]
  P --> Models["Models: DeepSeek, OpenAI and Anthropic compatible"]
  P --> Ext["MCP servers, skills, subagents, workflows"]
  P --> Agents["External agents: Claude Code, Codex and more"]
```

<details>
<summary><b>Repository layout</b></summary>

```text
apps/
  cli/            CLI launcher (web, tui, headless, dev, plugin)
  desktop/        Electron desktop app and installer packaging
  desktop-host/   Backend host process managed by Electron
  web/            Browser client
packages/
  core/           Agent loop, session lifecycle, tools, system prompt
  api/            Gateway, Typert RPCs, session and workspace controllers
  client/         UI plugins (chat, composer, sidebars, terminal, Git)
  llm/            Model capability and providers
  terminal/       Persistent PTY sessions and terminal tools
  fs/ shell/      Sandboxed filesystem, bash, and PowerShell
  sdk/            TypeScript JSON-RPC client and server
python/           Python SDK and runtime
docs/             User guides, architecture reference, cookbooks
```

</details>

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `DEEPSEEK_API_KEY` | API key for DeepSeek models | none |
| `DEEPSEEK_BASE_URL` | Custom DeepSeek or OpenAI-compatible endpoint | Official API |
| `TA_HOME` | Folder for sessions, settings, profiles, and tools | `~/.ta` |
| `TRACEAGENT_LANG` | Interface language (`en` or `es`) | System locale |

Other providers, including custom OpenAI- and Anthropic-compatible gateways, are set up in **Settings → Models**; see [Model providers](docs/user/guide/providers.md).

## Documentation

| Guide | What you will find |
|---|---|
| [Web UI guide](docs/user/guide/index.md) | Models, workspaces, and running a task |
| [Model providers](docs/user/guide/providers.md) | DeepSeek and custom OpenAI- or Anthropic-compatible providers |
| [Architecture](docs/architecture.md) | Plugin composition, the agent loop, and extension points |
| [Development guide](docs/development.md) | Contributor setup, testing, and CI |
| [Agent rules](AGENTS.md) | Standing conventions for AI agents working in this repository |

## Community

- **Questions and ideas:** [GitHub Discussions](https://github.com/Eddym06/TraceAgent/discussions)
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Plugins:** tag your plugin repository with [`dsh-plugin`](https://github.com/topics/dsh-plugin) so others can find it

<details>
<summary><b>Citation (BibTeX)</b></summary>

```bibtex
@misc{traceagent2026,
  title={TraceAgent: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/Eddym06/TraceAgent}},
}
```

</details>

## License

[MIT](LICENSE). Third-party dependencies and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
