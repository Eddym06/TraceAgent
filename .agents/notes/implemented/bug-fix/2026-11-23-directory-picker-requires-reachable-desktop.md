# Agent Note: The adaptive directory picker requires an operator-reachable desktop

Status: implemented

## Problem

Choosing **Add workspace** in the New Session view started a directory pick but no chooser ever appeared: the workspace surface stayed busy and every later click was ignored. The client, the `directoryPicker/pick` Remote call, and the native backend all worked; the host had been started from an agent IDE terminal whose shell runs on an isolated Windows desktop (`exebox-…`, sampled from the worker's `RTL_USER_PROCESS_PARAMETERS.DesktopInfo`). `IFileOpenDialog` is created on the desktop of the process that opens it, so the dialog existed on a desktop that receives no user input: the worker's main thread sat in `win32u` message dispatch with no enumerable window, the pick never settled, and the operator saw nothing.

The adaptive chooser resolved `native` because it sampled only the bind host, the SSH launch, the platform, and the display environment. None of those describe which Windows desktop the host process is assigned to.

## Decision

`packages/host/directory-picker-auto/src/desktop.ts` samples one more boot fact: whether the host process's own desktop is the session's input desktop, by comparing the names returned for `GetThreadDesktop(GetCurrentThreadId())` and `OpenInputDesktop(...)` through Koffi's `user32`/`kernel32` bindings. `resolveDirectoryPickerBackend` now requires `interactiveDesktop` for `native`; a non-matching pair, an unnameable desktop (no access to the input desktop), or a failed Koffi load all resolve `browse`, whose in-app browser works from any client. Platforms other than win32 report the fact as `true` without loading Koffi, because only Windows isolates a host process on a desktop of its own.

`apply` samples the fact once per boot, beside the existing probes, so the mounted capability stays stable for the service lifetime. `desktop.spec.ts` pins the pure comparison, the failure arm, and the injected loader; `loader-composition.spec.ts` mocks the sample (the real one reads the CI runner's own desktop assignment) and adds a composition case proving that an unreachable desktop mounts the browse backend and its surface.

## Alternatives considered

**Fail the pick with an explanatory error instead of switching backends.** Rejected: the operator still could not choose a directory, so the workspace flow would remain unusable on every agent-desktop launch. The seam already has an interaction that works without the host display.

**Open the dialog on the interactive desktop from the isolated one.** Rejected: Windows isolates desktops in both directions; reaching `WinSta0\Default` from a hidden desktop requires `WTSQueryUserToken`/`CreateProcessAsUser` privileges that a user-launched web server does not hold, and adding them would turn the picker into a privilege boundary.

**Drop the native backend on Windows entirely.** Rejected: a workstation-local launch from a normal terminal produces a visible dialog and is the interaction the seam documents for an attended host; only the desktop assignment distinguishes the two cases.

**Rely on the pick's existing abort path with a timeout.** Rejected: a timeout reports failure after the operator already waited, while the desktop sample decides correctly before mounting anything.

## Consequences

Launching the web GUI host from an agent sandbox or any other isolated desktop now mounts the in-app directory browser instead of a chooser the operator cannot answer, so **Add workspace** always completes. A loopback launch from an interactive desktop keeps the native OS chooser unchanged. The new fact is boot-time only: switching sessions onto another desktop after boot (`tscon`, a reconnected RDP session) keeps the mounted backend until restart, which the package README records. The auto package now declares `koffi`, already packaged for the native backend and the shared Win32 libraries, and imports it only on win32.
