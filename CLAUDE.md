AGENTS.md
## Start TraceAgent from source

- **Development: `pnpm traceagent dev`** (run from the checkout, Node ^22.19 or >=24 first on `PATH`; the machine's default Node 22.17 silently skips `import.meta.main` scripts). One command starts the web server and every watcher:
  - it builds once if there is no build (`pnpm run build:lib` then `pnpm run build:web`); `--rebuild` forces it, `--no-build` skips it;
  - the browser plugins and libraries are rebuilt on every edit (`scripts/dev-web.ts`) and the open page reloads itself in about two seconds;
  - an edit to the server half of a package (`src/`, outside `src/client/`) rebuilds that package alone (a type emit and a bundle, a couple of seconds) and restarts the server; the browser's signed cookie outlives the restart, so the open tab keeps working;
  - other flags go to the web app (`--port`, `--no-open`); the page opens once, restarts do not open another;
  - its messages follow the system language (Spanish or English); `TRACEAGENT_LANG=es` or `en` overrides it;
  - it prints the `traceagent web: http://127.0.0.1:3080/?token=…` URL; Ctrl+C stops everything.
- **Without `dev`**, the page is served from the built `apps/web/dist`, which bundles its own copy of `ui-primitives`. After changing primitives or a client plugin run both `pnpm run build:lib` and `pnpm run build:web`, or the page fails with "Failed to load plugins … X is not a function". A server restart alone does not rebuild the frontend.
- **Run as built:** `pnpm traceagent web` uses the built artifacts without rebuilding; `node install.mjs` prepares everything on a fresh checkout.
- Data lives in `~/.ta` (`TA_HOME`). Never touch `~/.dsh` (the old npm `dsh`, port 3085).
- Windows: `python` can hang waiting on stdin (use Node scripts); GNU `tar` reads `C:` as a remote host; Developer Mode symlinks resolve relative to the traversed path.
