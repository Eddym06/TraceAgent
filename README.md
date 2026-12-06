<div align="center">

<img src="apps/desktop/build/icon.png" alt="TraceAgent logo" width="160" height="160" />

# TraceAgent

**Open-source, plugin-first AI agent harness for coding, terminal workflows, and workspace automation.**

[![Based on DeepSeek Harness](https://img.shields.io/badge/Based%20on-DeepSeek%20Harness-4f46e5)](https://github.com/deepseek-ai/deepseek-harness) [![Powered by Cordis](https://img.shields.io/badge/Architecture-Cordis%20Plugins-0ea5e9)](https://github.com/cordiverse/cordis) [![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-22.19%2B%20%7C%2024%2B-339933)](package.json)

[Desktop App](#1-desktop-app-exe--electron) · [Web UI](#2-web-workspace-from-terminal) · [CLI (`tui` / `headless`)](#3-cli-tui--headless) · [Configuration](#configuration) · [Documentation](#documentation)

English | [中文](README.zh.md)

</div>

---

## What is TraceAgent?

**TraceAgent** is an open-source AI agent harness based on [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness), built on an **everything-is-a-plugin** architecture powered by [Cordis](https://github.com/cordiverse/cordis) ([_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)).

Instead of hardcoding tools, UI panels, or model providers into a monolith, every capability in TraceAgent—tools, LLM adapters, MCP servers, skills, Git controls, and interactive terminals—is a composable plugin assembled through profiles.

> **Developer preview:** TraceAgent iterates rapidly and may introduce breaking changes. Review the [safety notice](SAFETY.md) before running untrusted tasks or plugins.

---

## Choose Your Interface

| Mode | Best For | Quick Command |
|---|---|---|
| **Desktop App (`.exe` / Electron)** | Native window experience without browser tabs | `pnpm run start:desktop` |
| **Web Workspace** | Full visual UI at `http://127.0.0.1:3080` | `npx @eddym06/traceagent web` |
| **CLI Interactive (`tui`)** | Working directly inside your terminal | `npx @eddym06/traceagent --profile tui` |
| **CLI Headless (`headless`)** | One-shot tasks, scripts, and CI automation | `npx @eddym06/traceagent --profile headless "task"` |

---

## Key Features

- **Desktop, Web & CLI** — Run TraceAgent as a standalone Electron desktop application, a browser workspace, an interactive terminal UI (`tui`), or a one-shot `headless` command.
- **Git Control & Live Review** — Inspect modified files, view inline diffs, stage/commit/push from **Git Control** (Source Control), and safely rewind turns.
- **`terminal-dynamics` in Chat** — Run terminal commands directly from chat code blocks in a compact, animated live terminal window with clickable links, background mode, and agent-readable output.
- **Everything-is-a-Plugin** — Add or swap LLM providers, MCP servers, skills, hooks, and UI panels through Cordis `cordis.yml` profiles without touching the core agent loop.
- **Local-First Storage** — Sessions, settings, and helper tools live locally in `~/.ta` (override with `TA_HOME`).

---

## Prerequisites & API Key

TraceAgent requires **Node.js `>=22.19` or `>=24`**.

Set your API key in your environment before launching (or configure additional model providers inside **Settings → Models** in the Web/Desktop UI):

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

TraceAgent includes a native Electron desktop application (`apps/desktop`).

#### Option A: Install with `.exe` (Windows)

Download the latest Windows `.exe` installer from [GitHub Releases](https://github.com/Eddym06/TraceAgent/releases) and run the setup wizard.

#### Option B: Build the `.exe` Installer from Source (Windows)

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm run package:desktop:win:x64:unsigned
```

The generated `.exe` installer is written under `apps/desktop/release/`.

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

By default, this starts the server at `http://127.0.0.1:3080` and opens your default browser.

Useful options:

```sh
# Use a custom port and skip opening a browser tab automatically
npx @eddym06/traceagent web --port 4000 --no-open
```

#### Run from source

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm traceagent web
```

`node install.mjs` (or `install.cmd` on Windows, `./install.sh` on macOS/Linux) verifies Node.js, sets up `pnpm`, installs dependencies, builds the workspace, and installs optional helpers into `~/.ta/tools`.

For active development with automatic rebuilds and hot reload:

```sh
pnpm traceagent dev
```

---

### 3. CLI (`tui` & `headless`)

Use TraceAgent directly in your terminal without opening a browser or Electron window.

#### Interactive Terminal UI (`tui`)

```sh
npx @eddym06/traceagent --profile tui
```

Or from a source checkout:

```sh
pnpm traceagent --profile tui
```

#### One-Shot Headless Mode (`headless`)

Execute a single prompt, print the result, and exit:

```sh
npx @eddym06/traceagent --profile headless "inspect this repository and summarize the architecture"
```

Or from source:

```sh
pnpm traceagent --profile headless "run the unit tests and fix any failure"
```

#### Custom Profiles & Help

```sh
# Create a custom profile based on the default web template and launch it
traceagent --profile my-workspace --from-default-profile web

# Show available options for a specific profile
traceagent --profile web --help
```

---

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `DEEPSEEK_API_KEY` | API key for DeepSeek models | — |
| `DEEPSEEK_BASE_URL` | Custom OpenAI-compatible / DeepSeek endpoint | Official API |
| `TA_HOME` | Directory for sessions, settings, and tools | `~/.ta` |
| `TRACEAGENT_LANG` | Interface language (`en` or `es`) | System locale |

---

## Documentation

| Resource | Description |
|---|---|
| [Web UI Guide](docs/user/guide/index.md) | Guide to sessions, models, MCP, memory, and workspace tools |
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
