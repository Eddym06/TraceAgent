# TraceAgent

English | [中文](README.zh.md)

TraceAgent is an open-source agent harness based on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

It is built on an **everything-is-a-plugin** architecture and powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512).

Documentation: a GitHub Pages site is planned at `https://Eddym06.github.io/TraceAgent/`; until it is published, the [docs tree](docs/) is the reference.

## Developer preview

TraceAgent is in _developer preview_ and iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

Review the [safety notice](SAFETY.md) before running the project.

## Run

### Node.js version

TraceAgent needs Node.js `^22.19.0 || >=24.0.0` and refuses anything older. The launcher prints the version it found, the range it needs, and where to install a supported one, then exits with a nonzero status; the installer prints the same lines.

Windows installs Node.js 22.17 by default, which is below that floor. On 22.17 the CLI would otherwise stop before doing anything and still exit 0, so the check is what makes the failure visible. Install Node.js 24 from [nodejs.org](https://nodejs.org/en/download) or run `winget install OpenJS.NodeJS.LTS`, then open a new terminal so `PATH` finds it.

### Run from source

TraceAgent is not published to npm yet, so run it from a repository checkout. You need Git and a supported Node.js:

```sh
git clone https://github.com/Eddym06/TraceAgent.git
cd TraceAgent
node install.mjs
pnpm traceagent web
```

`node install.mjs` (or `install.cmd` on Windows, `./install.sh` elsewhere) prepares everything TraceAgent needs: it checks Node, gets `pnpm`, installs the dependencies, builds the project, and installs the optional helper tools into `~/.ta/tools` (markitdown for reading PDF and Office files, and the TypeScript language server for code navigation). Nothing is installed globally, and a helper that fails to install only produces a warning. `node install.mjs --check` reports what is present without changing anything; `--skip-tools`, `--skip-deps`, `--skip-build` and `--home <dir>` narrow it.

The command prints a `traceagent web: http://127.0.0.1:3080/?token=…` address and opens it in the default browser; pass `--no-open` to skip that. Add your model API key in the app settings, or set `DEEPSEEK_API_KEY` before starting. See the [Web UI guide](docs/user/guide/index.md).

To do the steps by hand instead: `pnpm install`, `pnpm run build`, then `pnpm traceagent web`. `pnpm traceagent web` uses the built artifacts without rebuilding.

To work on TraceAgent itself, run `pnpm traceagent dev` instead: one command starts the server and keeps everything rebuilt. Edits to the browser side reload the open page by themselves, and edits to the server side rebuild that package and restart the server. It builds once first if there is no build (`--rebuild` forces it, `--no-build` skips it), passes other flags to the web app, and prints in Spanish or English according to your system language (`TRACEAGENT_LANG=es` or `en` overrides it).

TraceAgent keeps its data (sessions, settings, tools) in `~/.ta`. Set `TA_HOME` to use another folder.

### Windows desktop app

Build an unsigned Windows x64 installer from the checkout (needs Python and the Visual C++ build tools):

```powershell
$env:TRACEAGENT_DESKTOP_APP_ID = 'io.github.eddym06.traceagent'
pnpm run package:desktop:win:x64:unsigned
```

The installer is written to `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`. It has no automatic updates, and Windows SmartScreen warns about an unknown publisher. See the [desktop package](apps/desktop/README.md).

## Community and support

- Submit feedback or bug reports through [GitHub Discussions](https://github.com/Eddym06/TraceAgent/discussions).
- Add the [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic to your plugin repository for discoverability.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

For agents, follow [AGENTS.md](AGENTS.md).

## Citation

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

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
