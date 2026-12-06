<div align="center">

<img src="apps/desktop/build/icon.png" alt="TraceAgent logo" width="160" height="160" />

# TraceAgent

**Open-source, plugin-first AI agent harness for coding, terminal workflows, and workspace automation.**

[![Based on DeepSeek Harness](https://img.shields.io/badge/Based%20on-DeepSeek%20Harness-4f46e5)](https://github.com/deepseek-ai/deepseek-harness) [![Powered by Cordis](https://img.shields.io/badge/Architecture-Cordis%20Plugins-0ea5e9)](https://github.com/cordiverse/cordis) [![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-22.19%2B%20%7C%2024%2B-339933)](package.json)

English | [中文](README.zh.md)

</div>

---

## What is TraceAgent?

**TraceAgent** is an open-source agent harness based on [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness), redesigned around an **everything-is-a-plugin** architecture powered by [Cordis](https://github.com/cordiverse/cordis) ([_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)).

Whether you prefer a **Desktop app**, a **local Web workspace**, or a **terminal CLI**, TraceAgent gives you a unified agent environment with durable sessions, live file review & Git Source Control, interactive terminals (`terminal-dynamics`), MCP servers, skills, and extensible model providers.

> **Developer preview:** TraceAgent iterates rapidly and may introduce breaking changes. Review the [safety notice](SAFETY.md) before running untrusted tasks or plugins.

---

## Key Features

- **Desktop, Web & CLI** — Run as a standalone Electron desktop application, a browser-based workspace (`http://127.0.0.1:3080`), an interactive terminal UI (`tui`), or a one-shot `headless` command.
- **Interactive Workspace & Git Control** — Inspect changed files, review diffs, stage/commit/push from the built-in Source Control panel, and rewind turns safely.
- **Terminal & `terminal-dynamics`** — Execute terminal commands directly from chat code blocks in a compact live terminal window whose output the agent can read.
- **Everything-is-a-Plugin** — Compose tools, LLM providers, MCP servers, skills, hooks, and UI panels through Cordis profiles without modifying the core loop.
- **Durable Local Data** — Sessions, settings, and helper tools stay locally under `~/.ta` (override with `TA_HOME`).

---

## Quick Start

Set your model API key in your environment (or configure providers later from **Settings → Models** in the UI):

```sh
export DEEPSEEK_API_KEY="your-api-key"
```

On Windows PowerShell:

```powershell
$env:DEEPSEEK_API_KEY = "your-api-key"
```

---

## Run

### 1. Desktop App (`.exe` / Electron)

TraceAgent ships a native Electron desktop shell (`apps/desktop`).

- **Windows Installer (`.exe`)**: Download the latest `.exe` installer from [GitHub Releases](https://github.com/Eddym06/TraceAgent/releases) and run it to install TraceAgent on Windows.
- **Build the `.exe` installer from source** (Windows):

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm run package:desktop:win:x64:unsigned
```

- **Launch Electron directly from source**:

```sh
pnpm run start:desktop
```

Use `pnpm run dev:desktop` if you want to rebuild all workspace packages before launching Electron.

---

### 2. Web Workspace from Terminal

Launch the Web UI directly with `npx` (requires Node.js `>=22.19` or `>=24`):

```sh
npx @eddym06/traceagent web
```

By default, this starts the server at `http://127.0.0.1:3080` and opens your browser automatically.

Common flags:

```sh
# Run on a custom port without opening a browser tab
npx @eddym06/traceagent web --port 4000 --no-open
```

#### Run from source

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm traceagent web
```

`node install.mjs` (or `install.cmd` on Windows, `./install.sh` on macOS/Linux) checks Node.js, sets up `pnpm`, installs dependencies, builds the workspace, and installs optional helpers into `~/.ta/tools`.

For active development with automatic rebuilds and hot reload:

```sh
pnpm traceagent dev
```

---

### 3. CLI (`tui` & `headless`)

You can also use TraceAgent directly from your terminal without opening a browser or Electron window.

#### Interactive Terminal UI (`tui`)

```sh
npx @eddym06/traceagent --profile tui
```

Or from a source checkout:

```sh
pnpm traceagent --profile tui
```

#### One-Shot Headless Execution (`headless`)

Run a single task, print the result, and exit:

```sh
npx @eddym06/traceagent --profile headless "inspect this repository and summarize the architecture"
```

Or from source:

```sh
pnpm traceagent --profile headless "run the unit tests and fix any failure"
```

#### Profiles & Plugins

TraceAgent composes capabilities through named profiles (for example `web`, `tui`, `headless`, or custom profiles):

```sh
# Create a custom profile from the default web template and boot it
traceagent --profile my-workspace --from-default-profile web

# Inspect available CLI options for a profile
traceagent --profile web --help
```

---

## Documentation

| Resource | Description |
|---|---|
| [Web UI Guide](docs/user/guide/index.md) | Walkthrough of sessions, models, MCP, memory, and workspace tools |
| [Docs Tree](docs/) | Full user and contributor documentation |
| [Architecture](docs/architecture.md) | Plugin composition, core loop, capability seams, and extension points |
| [Development Guide](docs/development.md) | Contributor setup, testing, and CI gates |
| [Agent Rules](AGENTS.md) | Standing conventions for AI agents working in this repository |

---

## Community & Support

- **Questions & Ideas**: [GitHub Discussions](https://github.com/Eddym06/TraceAgent/discussions)
- **Plugin Discovery**: Tag your plugin repository with [`dsh-plugin`](https://github.com/topics/dsh-plugin)
- **Chat**: [TraceAgent Discord Community](https://discord.gg/Ycq5dCaS4)
- **Contributing**: See [CONTRIBUTING.md](CONTRIBUTING.md)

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

[MIT](LICENSE) — Third-party dependencies and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
