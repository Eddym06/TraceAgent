# Actualizador de TraceAgent (`updater`)

TraceAgent checks `https://actualizador-de-traceagent.vercel.app/api/version.json` on startup across CLI profiles, `dev`, `dev:desktop`/`start:desktop`, and packaged Desktop builds ([`updater.ts`](../packages/boot/app-boot/src/updater.ts), [`apps/updater-web`](../apps/updater-web/vercel.json)).

## Release gate (`UPDATE*.md`)

Updates trigger only when the root `UPDATE*.md` filename changes relative to the local checkout (for example `UPDATE.md` renamed to `UPDATEv1.0.md`). Name the file after the version npm and the Desktop release carry: version `0.1.9` ships as `UPDATEv0.1.9.md`, so the Updates row in Settings, the updater, and npm all show the same `v0.1.9`. Rename it last, after the Desktop exe is attached to its GitHub Release and the npm packages are published, because clients read the portal as soon as the rename reaches `main`. Pushes to `main` that keep the same `UPDATE*.md` filename update the Vercel web portal metadata without triggering client updates.

[`apps/updater-web/scripts/build.mjs`](../apps/updater-web/scripts/build.mjs) reads the root `UPDATE*.md` filename, extracted version suffix, and Markdown body at build time into `dist/version-meta.json`, and [`api/version.js`](../apps/updater-web/api/version.js) serves them at `/api/version.json` (`schemaVersion: 2`, falling back to the GitHub Contents API if build metadata is absent).

## Incremental source updates and Desktop releases

When running from a clean git checkout on `main` with `autoUpdate` enabled (the default in `~/.ta/updater.json`), [`applyIncrementalUpdate`](../packages/boot/app-boot/src/updater.ts) runs `git fetch origin main`, inspects `git diff --name-only HEAD..origin/main` via `resolveChangedWorkspaces`, fast-forwards with `git pull --ff-only origin main`, and rebuilds only modified workspace packages (`pnpm --filter <pkg> run build`), rebuilding `apps/web` or `apps/desktop` only when client or desktop files changed. Dirty working trees, test runners (`NODE_ENV=test`, `VITEST`), `TA_SNAPSHOT=replay`, and `TA_SKIP_AUTO_UPDATE=1` skip automatic pulls.

The released Windows Desktop build is unsigned and reads this repository's GitHub Releases. Signed builds read `https://actualizador-de-traceagent.vercel.app/_/harness/desktop/stable/<target>/` ([`desktop-auto-update-environment.mjs`](../apps/desktop/scripts/desktop-auto-update-environment.mjs)), which redirects to the latest release. Both use [`DesktopUpdateCoordinator`](../apps/desktop/src/update-coordinator.ts), which reads `~/.ta/updater.json` (`autoUpdate`, defaulting to `true`). With it on, a found release downloads in the background, is offered once downloaded, and installs silently on **Restart to Update** or on quit.

Settings → General → Updates shows the version this installation runs (`Version v0.1.9`): the checkout's root `package.json`, or the app's own manifest outside a checkout, and `app.getVersion()` in the packaged Desktop. When a release is on offer it also shows the offered `v<version>` next to the commit.

While the Desktop downloads a release, the same row shows the percentage and megabytes received. Pressing install moves the window to the installing page, which shows the same progress and then "Installing the update…" until the application restarts; if the download fails the window returns to the application. The jobs a restart ended are reported to their session when it is opened again ([note](../.agents/notes/implemented/feature/2026-12-15-jobs-interrupted-by-restart-are-reported.md)).

## Update Island UI and `/_ta/updater`

After a successful update, `applyIncrementalUpdate` stores `pendingReleaseNotes` (`{ file, version, markdown, updatedAt }`) in `~/.ta/updater.json`. [`packages/host/open-in-app/src/index.ts`](../packages/host/open-in-app/src/index.ts) exposes `GET/POST /_ta/updater` (`check`, `apply`, `setAutoUpdate`, and `dismissNotes`).

[`UpdateIsland.tsx`](../packages/client/ui-settings-general/src/client/UpdateIsland.tsx) mounts through [`SettingsRoot.tsx`](../packages/client/ui-settings-general/src/client/SettingsRoot.tsx) using the Hilo liquid-glass tokens (`--ta-glass-bg`, `--ta-glass-blur`, `--ta-modal-radius`) and spring motion (`transform`/`opacity` only, with `prefers-reduced-motion` and `prefers-reduced-transparency` guards). Dismissing via `×`, `Escape`, or the **Salir** / **Exit** button persists `dismissNotes`. **Ajustes → General → Actualizaciones** ([`UpdaterRow.tsx`](../packages/client/ui-settings-general/src/client/UpdaterRow.tsx)) exposes the `autoUpdate` toggle, manual check/update trigger, and **Ver novedades** / **Release notes** button.

## How to test locally

1. **Simulated update in the Web UI (no push needed):** Write a temporary `pendingReleaseNotes` entry in `~/.ta/updater.json` (or under a temporary `TA_HOME`) with `autoUpdate: true`, start TraceAgent (`pnpm traceagent web` or `pnpm traceagent dev`), and confirm the Update Island opens with the Markdown notes and closes cleanly via `×` or **Salir**.
2. **Simulated remote release server:** Start a local HTTP server serving `/api/version.json` with `updateFile: "UPDATEv1.0.md"`, `updateVersion: "1.0"`, and `updateMarkdown: "# v1.0\n- Test"`, then run `TA_UPDATER_URL=http://127.0.0.1:<port> pnpm traceagent web` (or `POST /_ta/updater { "action": "check" }`) to verify update detection without touching production.
3. **Real end-to-end release:** Edit the current root release-notes file ([`UPDATEv0.1.9.md`](../UPDATEv0.1.9.md)), `git mv` it to the next name (for example `UPDATEv0.1.10.md` for version `0.1.10`), commit, and `git push origin main`. Wait for Vercel (`actualizador-de-traceagent`) to finish building (`curl https://actualizador-de-traceagent.vercel.app/api/version.json`), then launch an older local checkout to observe incremental rebuild + Update Island.
