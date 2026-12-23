<div align="center">

<img src=".github/assets/readme/hero.png" alt="TraceAgent: the autonomous coding agent you can supervise, because every step it takes leaves a trace" width="100%" />

<p><b>An open-source coding agent that works autonomously and keeps a complete, reversible record of what it does.</b></p>

[![npm](https://img.shields.io/npm/v/@eddym06/traceagent?style=flat-square&color=4b5160&label=npm)](https://www.npmjs.com/package/@eddym06/traceagent) [![Release](https://img.shields.io/github/v/release/Eddym06/TraceAgent?style=flat-square&color=4b5160&label=desktop)](https://github.com/Eddym06/TraceAgent/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](LICENSE) [![Node.js](https://img.shields.io/badge/node-22.19%2B%20%7C%2024%2B-339933?style=flat-square)](package.json)

[Quick start](#quick-start) · [Features](#features) · [Run](#run) · [Efficiency](#efficiency) · [Architecture](#how-it-works) · [Documentation](#documentation)

English | [中文](README.zh.md)

</div>

## Overview

TraceAgent is a coding agent for tasks that take more than a few turns. Given a goal, it reads the project, plans the work, edits files, runs commands and tests, and hands side work to subagents. It can run for long periods without supervision.

Every model call, tool call, file edit and command output is written to a session trace. You can follow the trace while the agent works, review it afterwards, and roll back any turn from a checkpoint, with or without a Git repository.

TraceAgent runs locally as a desktop application, a browser workspace, a terminal UI or a headless CLI. It is model-agnostic: it works with any provider that exposes an OpenAI- or Anthropic-compatible API.

The project is built around three goals:

- **Efficiency.** Use fewer tokens and less wall-clock time for the same task.
- **Designed for the agent.** Shape tools, context and delegation around how a model actually works through a task.
- **Accountability.** Keep every step on the record, with its cost and duration, and make it reversible.

<div align="center">
  <img src=".github/assets/readme/tour.gif" alt="Recording of the TraceAgent desktop app: a task to fix failing tests is typed, the agent runs the tests, edits the file and runs them again, then the Trajectory view shows every step" width="92%" />
  <br />
  <sub>The desktop app fixing a failing test in a demo project. Model replies are scripted for the recording; commands and edits run for real.</sub>
</div>

<table>
  <tr>
    <td width="50%" align="center"><a href=".github/assets/readme/app-home.png"><img src=".github/assets/readme/app-home.png" alt="TraceAgent new session screen with the todo-api workspace selected" /></a><br /><sub>New session: choose a folder and describe the task</sub></td>
    <td width="50%" align="center"><a href=".github/assets/readme/app-trajectory.png"><img src=".github/assets/readme/app-trajectory.png" alt="Trajectory view with a timeline of model and tool steps and a checkpoint" /></a><br /><sub>Trajectory view: every model and tool step</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href=".github/assets/readme/app-review.png"><img src=".github/assets/readme/app-review.png" alt="Chat next to the Files panel showing a one-line diff of src/paginate.js" /></a><br /><sub>Review: inspect the diff, then keep or undo it</sub></td>
    <td width="50%" align="center"><a href=".github/assets/readme/app-presets.png"><img src=".github/assets/readme/app-presets.png" alt="Agent presets settings with the Manual, Plan, Agent and Creator modes" /></a><br /><sub>Presets: Manual, Plan, Agent and Creator</sub></td>
  </tr>
</table>

> [!WARNING]
> TraceAgent is a developer preview. Interfaces and formats change between releases, including breaking changes. Read the [safety notice](SAFETY.md) before running untrusted tasks or plugins.

## Quick start

Requirements: Node.js 22.19+ or 24+, and an API key for a model provider.

<div align="center">
  <img src=".github/assets/readme/quickstart.gif" alt="Terminal animation: start TraceAgent with npx as a web workspace, as a terminal UI, or as a headless task" width="80%" />
</div>

```sh
npx @eddym06/traceagent web
```

The web workspace opens at `http://127.0.0.1:3080`. Add a provider and key under **Settings → Models**, choose a folder, and describe the task.

| Goal | Command |
|---|---|
| Browser workspace | `npx @eddym06/traceagent web` |
| Terminal UI | `npx @eddym06/traceagent --profile tui` |
| Single task from a script or CI | `npx @eddym06/traceagent --profile headless "run the tests and explain any failures"` |
| Desktop app | Download [`TraceAgent.exe`](https://github.com/Eddym06/TraceAgent/releases/latest) |

## Features

- **Session trace and undo.** Each turn records messages, tool calls, file edits and command output. The Trajectory view shows the full sequence, and Undo restores the files changed in a turn, including outside a Git repository.
- **Version control.** Diffs, staging, commits, pull, push and the commit graph are available from the Overview panel, together with the automatic safety copies TraceAgent keeps of edited files.
- **Long-running work.** Slow commands move to the background, development servers stay up as managed services, and the agent resumes when a job finishes instead of blocking the turn.
- **Commands from chat.** Shell blocks in a conversation can be copied or run. A run opens a live terminal with clickable URLs, background and stop controls, and its output is available to the agent.
- **Presets.** Agent works autonomously and is the default. Manual asks the first time a conversation uses a tool that can change something, and the first time it opens a site. Creator has full access for building plugins and modifying TraceAgent itself. Any preset can be duplicated into a custom mode.
- **Delegation.** Tasks can be handed to other coding agents installed on the machine, each with its own access level and model.
- **Compact tool output.** Repeated lines are folded, progress bars keep only their final state, and very large outputs reach the model as summaries that preserve every error line.
- **Plugin architecture.** Tools, model providers, skills, subagents, workflows and interface panels are plugins that can be inspected and configured at runtime under **Settings → Plugins**.

Also available: [external tool servers and memory](docs/user/guide/mcp-memory.md), [scheduled reminders](docs/user/guide/schedule.md), [review sessions triggered from GitHub](docs/user/guide/github-review.md), a [Python SDK](docs/user/guide/python-sdk.md), an [Agent Client Protocol server](packages/acp/README.md), and an interface in English and Spanish.

<a id="run"></a>

## Run

TraceAgent ships four interfaces over the same engine. Sessions, settings and history are shared between them.

### Desktop app (Windows)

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

### Web workspace

```sh
npx @eddym06/traceagent web                      # http://127.0.0.1:3080
npx @eddym06/traceagent web --port 4000 --no-open
```

Over SSH the command prints the host URL instead of opening a browser. The [Web UI guide](docs/user/guide/index.md) covers models, workspaces, and your first task.

### Terminal UI and headless CLI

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

## Efficiency

Most coding agents can complete a task such as "the tests fail, fix it". What separates them is the cost of getting there: the tokens consumed and the time taken. TraceAgent is designed to reduce both, independently of the model behind it.

| Source of waste | How TraceAgent handles it |
|---|---|
| Repetitive command output | Folds repeated lines and keeps only the final state of progress bars |
| Large build or test logs | Sends a summary that keeps every error line |
| Commands that run for minutes | Runs them in the background and resumes the agent on completion |
| Side work in the main conversation | Delegates it to subagents with their own context |
| An incorrect edit | Reverts the turn from a checkpoint without another prompt |

Each session reports tokens, cache hits, steps and run time, per turn and in total.

### Measuring it

1. Choose a task with a clear completion criterion, such as a failing test, and start each agent from the same commit.
2. Use the same model in every agent where possible; otherwise the comparison measures the model rather than the agent.
3. Record total tokens (input, cached and output), wall-clock time to a passing result, and whether manual intervention was needed.
4. Repeat several times and compare medians, since individual runs vary.

Comparative benchmarks have not been published yet. When they are, they will be added here with the tasks, versions and logs needed to reproduce them.

## How it works

The engine owns two things: the agent loop and the session record. Everything else, from file tools to model providers and interface panels, is a plugin loaded by a profile. A profile is a plain configuration file, so the same engine can run as a desktop app, a web server or a CI job by changing which plugins it mounts. The plugin system is [Cordis](https://github.com/cordiverse/cordis), described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512); see [Architecture](docs/architecture.md) for details.

```mermaid
flowchart LR
  D["Desktop app"] --> E
  W["Web workspace"] --> E
  T["Terminal UI"] --> E
  H["Headless CLI and CI"] --> E
  E["Engine: agent loop and session trace"] --> P["Plugins loaded by a profile"]
  P --> Tools["Tools: files, shell, terminal, version control, web"]
  P --> Models["Models: any provider you connect"]
  P --> Ext["Extensions, skills, subagents, workflows"]
  P --> Agents["Delegation to external coding agents"]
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
| `TA_HOME` | Folder for sessions, settings, profiles, and tools | `~/.ta` |
| `TRACEAGENT_LANG` | Interface language (`en` or `es`) | System locale |

Model providers and their keys, including custom OpenAI- and Anthropic-compatible gateways, are set up in **Settings → Models**; see [Model providers](docs/user/guide/providers.md).

## Documentation

| Guide | What you will find |
|---|---|
| [Web UI guide](docs/user/guide/index.md) | Models, workspaces, and running a task |
| [Model providers](docs/user/guide/providers.md) | Built-in and custom OpenAI- or Anthropic-compatible providers |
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

[MIT](LICENSE). TraceAgent started from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Third-party dependencies and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
