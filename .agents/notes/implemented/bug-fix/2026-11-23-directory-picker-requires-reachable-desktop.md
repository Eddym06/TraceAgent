# Agent Note: The adaptive directory picker requires an operator-reachable desktop

Status: implemented

## Problem

Choosing **Add workspace** in the New Session view started a directory pick but no chooser ever appeared: the workspace surface stayed busy and every later click was ignored. The client, the `directoryPicker/pick` Remote call, and the native backend all worked; the host had been started from an agent IDE terminal whose shell runs on an isolated Windows desktop (`exebox-…`, sampled from the worker's `RTL_USER_PROCESS_PARAMETERS.DesktopInfo`). `IFileOpenDialog` is created on the desktop of the process that opens it, so the dialog existed on a desktop that receives no user input: the worker's main thread sat in `win32u` message dispatch with no enumerable window, the pick never settled, and the operator saw nothing.

The adaptive chooser resolved `native` because it sampled only the bind host, the SSH launch, the platform, and the display environment. None of those describe which Windows desktop the host process is assigned to.

## Decision

`packages/host/directory-picker-auto/src/desktop.ts` samples one more boot fact: whether a native chooser can reach the desktop that receives operator input — the host process's own desktop already being that desktop, or the input desktop opening with the rights a windowless dialog thread needs to be assigned to it. The sample compares the names returned for `GetThreadDesktop(GetCurrentThreadId())` and `OpenInputDesktop(...)` through Koffi's `user32`/`kernel32` bindings, and falls back to opening the input desktop with `DESKTOP_CREATEWINDOW`, the move [the native backend makes on every pick](2026-11-29-directory-picker-moves-dialog-to-operator-desktop.md). `resolveDirectoryPickerBackend` now requires `interactiveDesktop` for `native`; a pair that cannot be reached (no access to the input desktop), or a failed Koffi load, resolves `browse`, whose in-app browser works from any client. Platforms other than win32 report the fact as `true` without loading Koffi, because only Windows isolates a host process on a desktop of its own.

`apply` samples the fact once per boot, beside the existing probes, so the mounted capability stays stable for the service lifetime. `desktop.spec.ts` pins the pure comparison, the failure arm, and the injected loader; `loader-composition.spec.ts` mocks the sample (the real one reads the CI runner's own desktop assignment) and adds a composition case proving that an unreachable desktop mounts the browse backend and its surface.

## Alternatives considered

**Fail the pick with an explanatory error instead of switching backends.** Rejected: the operator still could not choose a directory, so the workspace flow would remain unusable on every agent-desktop launch. The seam already has an interaction that works without the host display.

**Open the dialog on the interactive desktop from the isolated one.** Rejected as the whole fix: a host on a non-interactive window station reaches no operator desktop at all, so a boot decision is still required. The narrower move — assigning a windowless thread to the input desktop of its own window station — needs no privilege beyond the session's own user and is what [the native backend does today](2026-11-29-directory-picker-moves-dialog-to-operator-desktop.md).

**Drop the native backend on Windows entirely.** Rejected: a workstation-local launch from a normal terminal produces a visible dialog and is the interaction the seam documents for an attended host; only the desktop assignment distinguishes the two cases.

**Rely on the pick's existing abort path with a timeout.** Rejected: a timeout reports failure after the operator already waited, while the desktop sample decides correctly before mounting anything.

## Consequences

Launching the web GUI host from an agent sandbox desktop now shows the native chooser on the operator's screen; a host that cannot open the operator's desktop at all (a locked session, another user's desktop, a non-interactive window station) mounts the in-app directory browser instead, so **Add workspace** completes in both cases. A loopback launch from an interactive desktop keeps the native OS chooser unchanged. The new fact is boot-time only: switching sessions onto another desktop after boot (`tscon`, a reconnected RDP session) keeps the mounted backend until restart, which the package README records. The auto package now declares `koffi`, already packaged for the native backend and the shared Win32 libraries, and imports it only on win32.
