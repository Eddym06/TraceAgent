<div align="center">

<img src="apps/desktop/build/icon.png" alt="TraceAgent logo" width="160" height="160" />

# TraceAgent

**Open-source, plugin-first AI agent harness for coding, terminal workflows, and workspace automation.**

[![Based on DeepSeek Harness](https://img.shields.io/badge/Based%20on-DeepSeek%20Harness-4f46e5)](https://github.com/deepseek-ai/deepseek-harness) [![Powered by Cordis](https://img.shields.io/badge/Architecture-Cordis%20Plugins-0ea5e9)](https://github.com/cordiverse/cordis) [![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-22.19%2B%20%7C%2024%2B-339933)](package.json)

[Overview](#what-is-traceagent) · [Features](#key-features) · [Desktop App](#1-desktop-app-exe--electron) · [Web UI](#2-web-workspace-from-terminal) · [CLI](#3-cli-tui--headless) · [Configuration](#configuration) · [Project Structure](#project-structure) · [Docs](#documentation)

English | [中文](README.zh.md)

</div>

---

## What is TraceAgent?

**TraceAgent** is an open-source AI agent harness based on [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness), redesigned around an **everything-is-a-plugin** architecture powered by [Cordis](https://github.com/cordiverse/cordis) ([_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)).

Instead of hardcoding tools, UI panels, or model providers into a single monolith, TraceAgent composes every capability—LLM providers, file and shell tools, Git workflows, MCP servers, skills, and interactive UI panels—as independent plugins assembled through named profiles.

> **Developer preview:** TraceAgent iterates rapidly and may introduce breaking changes. Review the [safety notice](SAFETY.md) before running untrusted tasks or plugins.

---

## Choose Your Interface

| Mode | Best For | Quick Command |
|---|---|---|
| **Desktop App (`.exe` / Electron)** | Native desktop window with zero browser clutter | `pnpm run start:desktop` |
| **Web Workspace** | Full visual IDE-like workspace at `http://127.0.0.1:3080` | `npx @eddym06/traceagent web` |
| **CLI Interactive (`tui`)** | Interactive agent sessions directly inside your terminal | `npx @eddym06/traceagent --profile tui` |
| **CLI Headless (`headless`)** | One-shot tasks, shell scripts, and CI automation | `npx @eddym06/traceagent --profile headless "task"` |

---

## Key Features

### Workspace, Review & Git Control

- **Overview Sidebar** — Quick access to **Review**, **Files**, **Git Control**, **Terminal**, **Context**, and **Background Tasks** from a single collapsible column.
- **Git Control (Source Control)** — Built-in Git panel to inspect modified files, view inline diffs, stage/unstage changes, commit, pull, push, browse the commit graph, and restore automatic safety copies.
- **Turn-Level Undo & Checkpoints** — Safely undo or redo file edits made by the agent per turn (`workspace-checkpoint-store` and change journal), even in non-Git workspaces.
- **Live Plan & Composer Docks** — Track multi-step agent plans (`todo_write`), edited file summaries, `@` file mentions, and `/` slash commands right above the composer.

### Interactive Terminals & `terminal-dynamics`

- **One-Click Execution from Chat** — Whenever the agent writes a terminal command block (`bash`, `sh`, `zsh`, `shell`, `powershell`, `pwsh`, `cmd`, etc.), TraceAgent marks it as terminal code and adds **Copy** and **Run** buttons.
- **`terminal-dynamics` Window** — Clicking **Run** opens a compact, animated live terminal (`xterm.js`) right below the Overview panel that executes the command in your session workspace.
- **Full Terminal Control** — Clickable `http://` and `https://` links, selection copy (`Ctrl+C`), **Background** mode (minimizes to a live status bar with **Show**, **Stop**, and **Close**), **Stop** (`SIGINT`), and **Close** (`X`).
- **Agent-Readable Output** — The agent can read the retained output and exit status of `terminal-dynamics` at any time via `terminal_dynamics_read`.
- **Persistent Sidebar Terminals** — Open full persistent terminal tabs in the right sidebar that survive page reloads and session switches.

### Extensibility, Models & Automation

- **Multi-Provider LLM Support** — Use DeepSeek, OpenAI-compatible endpoints, Anthropic, or custom providers configured via environment variables or **Settings → Models** (including benchmark comparison charts).
- **MCP Servers & Skills** — Connect external [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) servers (`stdio` or HTTP) and load reusable skills from `~/.ta` or `.agents/skills/`.
- **Sandboxed Execution & Approvals** — Configurable permission presets, interactive approval prompts, and OS-level sandboxing for shell and filesystem tools.
- **Subagents, Workflows & Schedules** — Delegate tasks to isolated subagents, run programmatic workflows, trigger tasks via webhooks, or schedule recurring automations.
- **TypeScript & Python SDKs** — Embed TraceAgent in your own tools and pipelines using the TypeScript SDK (`packages/sdk`), Python SDK (`python/`), or the Agent Client Protocol (`acp`).

---

## Prerequisites & API Key

TraceAgent requires **Node.js `>=22.19` or `>=24`**.

Set your API key in your environment before launching (or configure providers later inside **Settings → Models** in the Web/Desktop UI):

```sh
# macOS / Linux
export DEEPSEEK_API_KEY="your-api-key"
```

```powershell
# Windows PowerShell
$env:DEEPSEEK_API_KEY = "your-api-key"
```

---

## Run

### 1. Desktop App (`.exe` / Electron)

TraceAgent includes a native Electron desktop application (`apps/desktop`) with automatic local backend management.

#### Option A: Install with `.exe` (Windows)

Download the latest Windows `.exe` installer from [GitHub Releases](https://github.com/Eddym06/TraceAgent/releases) and run the setup wizard.

#### Option B: Build the `.exe` Installer from Source (Windows)

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm run package:desktop:win:x64:unsigned
```

The generated `.exe` installer is placed under `apps/desktop/release/`.

#### Option C: Launch Electron Directly from Source

```sh
pnpm run start:desktop
```

If you want to rebuild all workspace packages before launching Electron:

```sh
pnpm run dev:desktop
```

---

### 2. Web Workspace from Terminal

Launch the Web UI directly with `npx`:

```sh
npx @eddym06/traceagent web
```

By default, this starts the local server at `http://127.0.0.1:3080` and opens your default browser. Over SSH, it prints the URL without attempting to open a local browser window.

Common options:

```sh
# Run on a custom port without opening a browser tab automatically
npx @eddym06/traceagent web --port 4000 --no-open
```

#### Run from source

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm traceagent web
```

`node install.mjs` (or `install.cmd` on Windows, `./install.sh` on macOS/Linux) checks Node.js, sets up `pnpm`, installs dependencies, builds the workspace, and installs optional helper tools into `~/.ta/tools`. You can also pass `--check`, `--skip-tools`, `--skip-deps`, `--skip-build`, or `--home <dir>`.

For active development with automatic rebuilds and hot reload:

```sh
pnpm traceagent dev
```

---

### 3. CLI (`tui` & `headless`)

Use TraceAgent directly from your terminal without opening a browser or Electron window.

#### Interactive Terminal UI (`tui`)

```sh
npx @eddym06/traceagent --profile tui
```

Or from a source checkout:

```sh
pnpm traceagent --profile tui
```

#### One-Shot Headless Mode (`headless`)

Execute a single task, print the result to stdout, and exit:

```sh
npx @eddym06/traceagent --profile headless "inspect this repository and summarize the architecture"
```

Or from source:

```sh
pnpm traceagent --profile headless "run the unit tests and fix any failure"
```

#### Custom Profiles & Help

TraceAgent composes capabilities through named profiles (`web`, `tui`, `headless`, or custom profiles):

```sh
# Create a custom profile based on the default web template and launch it
traceagent --profile my-workspace --from-default-profile web

# Inspect a composed profile without booting
traceagent --profile web --dump-config

# Show available options for a specific profile
traceagent --profile web --help
```

---

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `DEEPSEEK_API_KEY` | API key for DeepSeek models | — |
| `DEEPSEEK_BASE_URL` | Custom DeepSeek or OpenAI-compatible API endpoint | Official API |
| `TA_HOME` | Directory for sessions, settings, profiles, and helper tools | `~/.ta` |
| `TRACEAGENT_LANG` | Interface language (`en` or `es`) | System locale |

---

## Project Structure

```text
apps/
  cli/            CLI launcher (web, tui, headless, dev, plugin)
  desktop/        Electron desktop application and Windows/macOS packagers
  desktop-host/   Backend host process managed by the Electron shell
  web/            Browser client application
packages/
  core/           Agent loop, session lifecycle, tools, system prompt
  api/            Gateway, Typert RPCs, session & workspace controllers
  client/         Modular UI plugins (chat, composer, sidebars, terminal, git)
  llm/            LLM capability definitions and model providers
  terminal/       Persistent PTY backends and terminal tools
  fs/ shell/      Sandboxed filesystem, bash, and PowerShell capabilities
  sdk/            TypeScript JSON-RPC client/server SDK
python/           Python SDK and runtime
docs/             User guides, architecture reference, and cookbooks
```

---

## Common Development Commands

```sh
pnpm run build          # Build all host and client packages
pnpm run typecheck      # Typecheck host and client TypeScript projects
pnpm run test           # Run unit tests
pnpm run lint           # Run linter across the workspace
pnpm run dev:desktop    # Rebuild and launch the Electron desktop app
pnpm traceagent dev     # Start the web workspace with hot reload
```

---

## Documentation

| Resource | Description |
|---|---|
| [Web UI Guide](docs/user/guide/index.md) | Guide to sessions, models, MCP, memory, and workspace tools |
| [Model Providers](docs/user/guide/providers.md) | Configuring DeepSeek and custom OpenAI/Anthropic-compatible providers |
| [Docs Tree](docs/) | Complete user and contributor documentation |
| [Architecture](docs/architecture.md) | Plugin composition, core loop, capability seams, and extension points |
| [Development Guide](docs/development.md) | Contributor setup, testing, and CI gates |
| [Agent Rules](AGENTS.md) | Standing conventions for AI agents working in this repository |

---

## Community & Contributing

- **Questions & Ideas**: [GitHub Discussions](https://github.com/Eddym06/TraceAgent/discussions)
- **Plugin Discovery**: Tag your plugin repository with [`dsh-plugin`](https://github.com/topics/dsh-plugin)
- **Contributing**: Read [CONTRIBUTING.md](CONTRIBUTING.md)

---

## Upstream & Citation

TraceAgent is based on [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness).

```bibtex
@misc{traceagent2026,
  title={TraceAgent: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/Eddym06/TraceAgent}},
}
```

## License

[MIT](LICENSE) — Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
