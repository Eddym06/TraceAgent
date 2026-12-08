<div align="center">

<img src="apps/desktop/build/icon.png" alt="TraceAgent" width="160" height="160" />

# TraceAgent

### Your AI coding workspace — built as composable plugins.

Run an autonomous coding agent as a **native Desktop app (`.exe`)**, a **full Web workspace**, or a **terminal CLI** — with live Git Control, turn-level undo checkpoints, MCP & Skills, and one-click `terminal-dynamics` execution right from chat.

[![Based on DeepSeek Harness](https://img.shields.io/badge/Based%20on-DeepSeek%20Harness-4f46e5?style=for-the-badge)](https://github.com/deepseek-ai/deepseek-harness) [![Powered by Cordis](https://img.shields.io/badge/Powered%20by-Cordis%20Plugins-0ea5e9?style=for-the-badge)](https://github.com/cordiverse/cordis) [![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-22.19%2B%20%7C%2024%2B-339933?style=for-the-badge)](package.json)

[Quick Start](#-60-second-quick-start) · [Desktop (`.exe`)](#-1-desktop-app-exe--electron) · [Web UI](#-2-web-workspace-from-terminal) · [CLI (`tui` / `headless`)](#-3-cli-tui--headless) · [Docs](#-documentation)

English | [中文](README.zh.md)

</div>

---

## Why TraceAgent?

Most AI coding tools lock you into a single interface and a fixed set of capabilities. **TraceAgent**—based on [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness) and powered by [**Cordis**](https://github.com/cordiverse/cordis) ([_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512))—treats **everything as a plugin**.

Swap models, connect MCP servers, load custom skills, review diffs in **Git Control**, undo any turn safely, or run commands from chat inside **`terminal-dynamics`**—all from the interface you prefer.

<div align="center">
  <img src="docs/user/guide/traceagent-plugins-dark.png" alt="TraceAgent workspace preview" width="820" />
</div>

> **Developer preview:** TraceAgent evolves rapidly and may introduce breaking changes. Read the [safety notice](SAFETY.md) before running untrusted tasks or plugins.

---

## What Makes It Different

| | |
|---|---|
| **⚡ `terminal-dynamics` in Chat**<br>Terminal code blocks in chat (`bash`, `sh`, `powershell`, `cmd`, etc.) automatically get **Copy** and **Run** buttons. Click **Run** to launch a compact live terminal below Overview with clickable URLs, **Background** mode, **Stop**, and output the agent can read via `terminal_dynamics_read`. | **🌿 Built-in Git Control & Safe Undo**<br>Open **Git Control** from the Overview rail to inspect diffs, stage, commit, pull, push, browse the commit graph, and restore automatic safety copies—plus per-turn undo/redo even outside Git repos. |
| **🖥️ One Engine, Four Ways to Run**<br>Use the native **Electron Desktop app (`.exe`)**, the **Web Workspace** (`http://127.0.0.1:3080`), an interactive **Terminal UI (`tui`)**, or **Headless CLI** automation for scripts and CI. | **🧩 Everything-is-a-Plugin**<br>Tools, LLM providers (DeepSeek, OpenAI-compatible, Anthropic), MCP servers, skills, subagents, workflows, and UI panels compose cleanly through `cordis.yml` profiles. |

---

## ⚡ 60-Second Quick Start

Requires **Node.js `>=22.19` or `>=24`**.

**1. Set your API key** (or configure providers later in **Settings → Models**):

```sh
# macOS / Linux
export DEEPSEEK_API_KEY="your-api-key"
```

```powershell
# Windows PowerShell
$env:DEEPSEEK_API_KEY = "your-api-key"
```

**2. Launch your preferred interface:**

| Interface | Command |
|---|---|
| **Web Workspace** | `npx @eddym06/traceagent web` |
| **CLI Interactive (`tui`)** | `npx @eddym06/traceagent --profile tui` |
| **CLI One-Shot (`headless`)** | `npx @eddym06/traceagent --profile headless "summarize this repo"` |
| **Desktop App (`.exe`)** | Download [`TraceAgent.exe`](https://github.com/Eddym06/TraceAgent/releases/latest) *(or `pnpm run start:desktop` from repo)* |

---

<a id="run"></a>
## 🚀 Run

### 🖥️ 1. Desktop App (`.exe` / Electron)

TraceAgent ships a native Electron desktop application (`apps/desktop`) with automatic local backend management and delta auto-updates via GitHub Releases.

#### Install on Windows (`.exe`)

1. Download **`TraceAgent.exe`** from the latest [GitHub Release](https://github.com/Eddym06/TraceAgent/releases/latest).
2. Run **`TraceAgent.exe`** and follow the setup wizard (if Windows SmartScreen prompts on an unsigned build, click **More info → Run anyway**).
3. Launch **TraceAgent** from the Start Menu or Desktop shortcut. Future releases are fetched automatically in the background (or from **Settings → General**) and applied when you click **`Restart to Update`**.

#### Launch Electron from source

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm run start:desktop
```

Use `pnpm run dev:desktop` to rebuild all workspace packages before opening Electron.

<details>
<summary><b>Build the Windows <code>.exe</code> installer from source</b></summary>

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm run package:desktop:win:x64:unsigned
```

The generated `TraceAgent.exe`, `.blockmap`, and `latest*.yml` artifacts are written under `apps/desktop/` (`unsigned-artifacts/`).

</details>

---

### 🌐 2. Web Workspace from Terminal

Start the browser workspace at `http://127.0.0.1:3080`:

```sh
npx @eddym06/traceagent web
```

Pass `--port` or `--no-open` to customize the server:

```sh
npx @eddym06/traceagent web --port 4000 --no-open
```

#### Run from source

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm traceagent web
```

`node install.mjs` (or `install.cmd` on Windows, `./install.sh` on macOS/Linux) checks Node.js, sets up `pnpm`, installs dependencies, builds the project, and installs optional helpers into `~/.ta/tools`. For active development with live reload, run `pnpm traceagent dev`.

---

### ⌨️ 3. CLI (`tui` & `headless`)

Work entirely inside your terminal—no browser or desktop window required.

```sh
# Interactive terminal UI
npx @eddym06/traceagent --profile tui

# One-shot headless task
npx @eddym06/traceagent --profile headless "run the unit tests and explain any failures"
```

From a source checkout, replace `npx @eddym06/traceagent` with `pnpm traceagent`:

```sh
pnpm traceagent --profile tui
pnpm traceagent --profile headless "inspect this repository and summarize the architecture"
```

<details>
<summary><b>Custom profiles & CLI inspection</b></summary>

```sh
# Create a custom profile from the default web template and boot it
traceagent --profile my-workspace --from-default-profile web

# Inspect a composed profile without booting
traceagent --profile web --dump-config

# Show available options for a profile
traceagent --profile web --help
```

</details>

---

## ⚙️ Configuration

| Variable | Purpose | Default |
|---|---|---|
| `DEEPSEEK_API_KEY` | API key for DeepSeek models | — |
| `DEEPSEEK_BASE_URL` | Custom DeepSeek or OpenAI-compatible endpoint | Official API |
| `TA_HOME` | Local directory for sessions, settings, profiles, and tools | `~/.ta` |
| `TRACEAGENT_LANG` | UI language (`en` or `es`) | System locale |

---

## 🗂️ Project Structure

```text
apps/
  cli/            CLI launcher (web, tui, headless, dev, plugin)
  desktop/        Electron desktop app & Windows/macOS installer packagers
  desktop-host/   Backend host process managed by Electron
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

## 📚 Documentation

| Resource | What You'll Find |
|---|---|
| [Web UI Guide](docs/user/guide/index.md) | Sessions, models, MCP, memory, and workspace tools |
| [Model Providers](docs/user/guide/providers.md) | DeepSeek and custom OpenAI/Anthropic-compatible setup |
| [Architecture](docs/architecture.md) | Plugin composition, core loop, and extension points |
| [Development Guide](docs/development.md) | Contributor setup, testing, and CI gates |
| [Agent Rules](AGENTS.md) | Standing conventions for AI agents working in this repo |

---

## 🤝 Community & Upstream

TraceAgent is built on [**DeepSeek Harness**](https://github.com/deepseek-ai/deepseek-harness).

- **Questions & Ideas:** [GitHub Discussions](https://github.com/Eddym06/TraceAgent/discussions)
- **Plugin Discovery:** Tag your plugin repository with [`dsh-plugin`](https://github.com/topics/dsh-plugin)
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md)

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

[MIT](LICENSE) — Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
