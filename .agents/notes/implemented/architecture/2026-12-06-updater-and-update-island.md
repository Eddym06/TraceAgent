# Agent Note: Actualizador de TraceAgent, UPDATE*.md release gate, and Update Island

Status: implemented

## Problem

TraceAgent lacked a self-owned update portal, source-mode startup update checking, and a release-notes surface. Triggering updates on every commit to `main` would rebuild workspaces on routine developer commits, and full-monorepo rebuilds after pulling `main` waste time when only a few packages changed. Desktop auto-update configuration also pointed to an external placeholder origin (`https://download.deepseek.com`).

## Decision

1. **Self-owned Vercel portal (`apps/updater-web`)**: Deployed `actualizador-de-traceagent` (`https://actualizador-de-traceagent.vercel.app`) serving `/api/version.json` (`schemaVersion: 2`) and `/_/harness/desktop/stable/<target>/<file>` redirects.
2. **`UPDATE*.md` rename gate**: Client update checks compare the root `UPDATE*.md` filename (`UPDATE.md`, `UPDATEv1.0.md`, etc.) rather than `commitSha`, so routine pushes to `main` update the portal metadata without triggering client updates until `UPDATE*.md` is renamed.
3. **Incremental package rebuilds (`packages/boot/app-boot/src/updater.ts`)**: When `autoUpdate` is enabled (default `true` in `~/.ta/updater.json`) and the working tree is clean, startup runs `git diff --name-only HEAD..origin/main`, fast-forwards `main`, and runs `pnpm --filter <pkg> run build` only for touched packages (plus `build:web` or desktop build only when client or desktop paths changed). Dirty worktrees, test runs, `TA_SNAPSHOT=replay`, and `TA_SKIP_AUTO_UPDATE=1` bypass automatic pulls.
4. **Update Island & `/_ta/updater` API**: `packages/host/open-in-app` exposes `GET/POST /_ta/updater`, and `packages/client/ui-settings-general` renders a liquid-glass floating `UpdateIsland` (`×` and `Salir`/`Exit` buttons, `Escape` support, GPU `transform`/`opacity` spring motion, and reduced-motion/transparency fallbacks) alongside the `UpdaterRow` controls in General Settings.

## Alternatives considered

1. **Triggering updates on every `commitSha` change on `main`**: Rejected because routine commits or doc/test updates would force every client to pull and rebuild continuously.
2. **Full monorepo `pnpm run build` on update**: Rejected because rebuilding all 300+ packages takes tens of seconds even when only one package changed.

## Consequences

- Routine pushes to `main` update `apps/updater-web` metadata without disturbing clients.
- Renaming root `UPDATE*.md` (e.g. `UPDATE.md` → `UPDATEv1.0.md`) triggers incremental package rebuilds and queues `UpdateIsland` once per release.
- `autoUpdate` defaults to `true` in `~/.ta/updater.json`, overridable via General Settings or `TA_SKIP_AUTO_UPDATE=1`.

## Verification

- `pnpm vitest run packages/boot/app-boot/tests/updater.spec.ts`
- `pnpm vitest run packages/client/ui-settings-general/tests/components.client.spec.tsx`
- `pnpm run lint:css`, `pnpm run verify-client-ui-i18n`, `pnpm run typecheck`, `pnpm run verify:workspace`, and `pnpm run build:web`
- Live `GET https://actualizador-de-traceagent.vercel.app/api/version.json` returning `schemaVersion: 2` and `updateFile: "UPDATE.md"`
