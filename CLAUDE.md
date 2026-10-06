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

## Working safely (read before editing)

Uncommitted edits to tracked files were wiped once (2026-09-28) and took a week to recover. Every agent or tool that touches this repo follows these rules:

- **Commit early and often** on a named branch; never leave work uncommitted overnight. Push to `main` (or the working branch) directly, no PRs, after `git fetch` and a merge of `origin/main`.
- **Never run a tree-wide discard**: `git checkout -- .`, `git restore .`, `git reset --hard`, `git clean -fd`, `git stash` without an immediate `pop`, `git worktree remove --force`. To drop one file, name it. Look at `git status` and `git diff --stat` first.
- **Do not delete or move tags `rescue/*` and `safe-before-*`, nor the branches `recovery/*` and `rebrand/*`**, without the owner saying so.
- **One checkout per task**: use a `git worktree` (this repo has more than one); check `git worktree list` and `git branch --show-current` before editing so you do not write into another task's tree.
- **Do not edit generated or frozen files by hand**: `*.zh.md` and `*.i18n.yaml` (see the docs policy), `THIRD_PARTY_NOTICES.md` (the pre-commit hook regenerates it), `lib/` and `dist/` build output.
- **Verify with the right Node** (see above): on Node 22.17 gates exit 0 without running. A green result you did not see run is not green.
- **Report what you saw, not what you assumed**: say which checks ran and which did not.
- TraceAgent's own workspaces keep a snapshot under `refs/traceagent/backup/*` every 10 minutes (`git for-each-ref refs/traceagent/backup`); list or restore them from the Files panel (Safety copies) before reaching for a reflog.
