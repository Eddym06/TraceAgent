# `@eddym06/traceagent`

English | [中文](README.zh.md)

The `dsh` command is the sole supported Node application launcher: profiles are ordered stacks of plugin-bundle patch layers under the user's own overrides. SDK and ACP are profiles, not separate public bins. The Python runtime wheel packages this same command; the SDK defaults to `sdk`, and the minimal example selects `sdk-minimal`. [`src/args.ts`](src/args.ts) owns the command grammar, and [`src/bin.ts`](src/bin.ts) loads only the selected runner. Invalid commands, options from another mode, configuration errors, and boot failures exit nonzero.

## Node.js requirement

The published `traceagent` bin declares `engines.node` (`^22.19.0 || >=24.0.0`) in its own manifest and checks it before dispatching. Below the floor it writes the detected version, the required range, and where to install Node.js 24 to stderr and exits nonzero; `install.mjs` prints the same lines for a checkout. The check runs in front of the `import.meta.main` dispatch guard because that property does not exist below Node.js 22.18: without it the process would exit 0 having done nothing. [`src/node-version.ts`](src/node-version.ts) owns the range parser and the message.

## Entry modes

| Command | Purpose |
|---|---|
| `traceagent --profile <name>` | Boot the named profile under `$DSH_HOME/profiles/<name>`. |
| `traceagent --profile <name> --from-default-profile <template>` | Create a new custom profile from a shipped template, then boot it. |
| `traceagent --profile acp` | Serve automation clients over ACP stdio until disconnect. |
| `traceagent --profile headless "job"` | Run one fresh persisted session, print the final answer, and exit. |
| `traceagent --profile sdk` | Serve SDK clients over JSON-RPC stdio until shutdown or disconnect. |
| `traceagent --profile sdk-minimal` | Serve SDK clients with the standalone minimal agent tree. |
| `traceagent dev [--rebuild] [--no-build] [web flags]` | Development loop from a source checkout: builds once if needed, rebuilds browser plugins on every edit (the open page reloads itself), and rebuilds and restarts the server when a server-side package changes. |
| `traceagent web` | Alias of `--profile web`. |
| `traceagent plugin --profile <name> <pnpm args>` | Manage a profile's plugins by forwarding to pnpm in the profile directory. |

The invoking directory is the default workspace root. The `web`, `headless`, `sdk`, `sdk-minimal`, and `acp` profiles auto-initialize on first use from shipped templates. Create another profile at an unused, non-shipped name with `--from-default-profile`, or initialize a base-backed profile through `traceagent plugin`. The `desktop` name is reserved for the Electron-owned profile, so the CLI rejects boot, config-dump, and plugin-management requests for it.

## App arguments

The launcher parses only its own flags and hands everything after them to the booted profile, where any injected app plugin may parse the shared immutable snapshot ([`dsh-cmdline`](../../packages/boot/cmdline/README.md)). The first token the launcher does not recognize starts the app's arguments:

```sh
traceagent --profile web --port 8080       # --port belongs to the web app
traceagent --profile tui --resume <id>     # example, assuming the tui profile is installed; --resume belongs to the terminal app
traceagent --profile headless "run the tests"
traceagent --profile web --help            # the web app's flags, not the launcher's
traceagent --help                          # the launcher's own help
```

<a id="profiles"></a>
## Profiles

A profile directory holds a `package.json` (out-of-tree plugin dependencies plus the profile manifest `dsh.profile` with its ordered `bundles` list and `patchReload` lifecycle) and a `cordis.patch.yml` (the user's own patch layer). `patchReload: live` watches the profile and home-level patch files; `startup` applies them once.

The tree composes over an empty root:
- each bundle's patch in `dsh.profile.bundles` order
- then the profile's `cordis.patch.yml`, then the home-level `$DSH_HOME/cordis.patch.yml`
- then `--patch` overlays

Bundles named in `dsh.profile.bundles` resolve from the dsh installation first (`@eddym06/traceagent-base`, `@eddym06/traceagent-web-app`, `@eddym06/traceagent-headless`, `@eddym06/traceagent-sdk-app`, `@eddym06/traceagent-sdk-minimal`, `@eddym06/traceagent-acp-app`), then from the profile's own `node_modules`, where pnpm installs out-of-tree plugins.

Use `--dump-default-config` and `--dump-config` to inspect the composed tree without booting it.

The [CLI behavior reference](reference/README.md) owns exact layer precedence, flags, shutdown behavior, deployment defaults, and source execution.

## Optional overlays

`config/examples/` ships opt-in overlays for GitHub review webhooks, session-local Schedule, memory MCP servers, and runtime Cordis tools. They are never part of a default profile; the [user guides](../../docs/user/guide/index.md) and [developer practice guides](../../docs/user/develop/practice/index.md) own setup and safety instructions.

## Development

Production runs require built package and frontend artifacts. From the repository root, run `pnpm run build` separately, then use `pnpm traceagent <args...>` to run the TypeScript entry and forward every argument; the [source-execution reference](reference/README.md#source-execution) owns the module-resolution contract.
