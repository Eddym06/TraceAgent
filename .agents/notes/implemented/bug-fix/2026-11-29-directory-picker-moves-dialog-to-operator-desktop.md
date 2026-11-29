# Agent Note: The native directory picker moves its dialog onto the operator's desktop

Status: implemented

## Problem

**Add workspace** from a web GUI host launched in an agent IDE terminal opened the in-app directory browser and never the Windows chooser, although the operator sat at the machine. The host's `RTL_USER_PROCESS_PARAMETERS.DesktopInfo` was `exebox-…`: agent IDEs run their shells on a desktop of their own, not on `WinSta0\Default` where the operator works. The [2026-11-23 reachability sample](2026-11-23-directory-picker-requires-reachable-desktop.md) compared the process desktop with `OpenInputDesktop` at boot, saw the two differ, and mounted the browse backend.

That fallback rested on a wrong premise: that reaching the operator's desktop from an isolated one needs `WTSQueryUserToken`/`CreateProcessAsUser` privileges. A desktop is per *thread*, and `SetThreadDesktop` may assign a thread that owns no window to another desktop of its own window station, which needs only `DESKTOP_CREATEWINDOW` on the target. Measured on Windows 11: a child process created on the agent desktop opened the input desktop with `DESKTOP_READOBJECTS | DESKTOP_CREATEWINDOW`, `SetThreadDesktop` returned nonzero, and the `IFileOpenDialog` it then created was visible and foreground on `Default`, enumerable from the operator's own desktop.

## Decision

The Windows dialog thread moves itself onto the desktop that receives operator input before it creates any window, and the boot sample accepts a host that can make that move.

`Win32DialogBindings.switchToOperatorDesktop()` runs first in `runFolderDialog`, ahead of the DPI opt-in and `CoInitializeEx`. It opens the input desktop with `DESKTOP_READOBJECTS | DESKTOP_CREATEWINDOW` and calls `SetThreadDesktop`, throwing a named error with the failing call and `GetLastError` code when either step fails. The opened handle stays open: Windows refuses `CloseDesktop` for a desktop assigned to one of the process's threads, and the worker process exits with the pick.

`sampleDesktopReachability` now answers whether a native chooser can reach the desktop receiving operator input rather than whether the host already sits on it: matching desktop names are enough, and otherwise `canOpenInputDesktop()` decides by opening that desktop with the same two rights the backend requests. The boot fact, its `interactiveDesktop` field, and the resolution table keep their meaning — a host that cannot put a chooser in front of the operator still mounts `browse`.

## Alternatives considered

**Keep mounting `browse` whenever the host desktop is not the input desktop.** Rejected: it silently downgrades the interaction on the launch shape this project is developed from — an agent IDE terminal — so the native chooser would never run there, and the operator loses the OS folder picker on a machine where it works.

**Skip the move when the desktop names already match.** Rejected: `SetThreadDesktop` to the desktop the thread is already on succeeds, so the extra name comparison would only add a second desktop probe inside the pick. The boot sample owns the comparison.

**Fall back to opening the dialog in place when the move fails.** Rejected: the dialog would land where no operator sees it and the pick would hang until the flow's retry timeout. A rejection the workspace flow already presents is the honest outcome, and hosts where the move can never work keep resolving `browse` at boot.

**Spawn the worker with `CreateProcessW` and `lpDesktop: "WinSta0\\Default"`.** Rejected: `STARTUPINFO.lpDesktop` needs a window-station handle that a normal user process cannot name across desktops without `CreateProcessAsUser`-class privilege, which is exactly the privilege boundary this fix avoids.

## Consequences

A Windows host launched from an agent sandbox desktop, or from any other desktop of the interactive window station, now shows the native chooser on the operator's screen. A locked session, another user's desktop, or a non-interactive window station still cannot open the input desktop: `pick` rejects with the failing call, and the boot sample keeps `browse` for those hosts.

The pick re-opens the input desktop every time, so a session switch after boot (`tscon`, a reconnected RDP session) no longer needs a restart to keep `native` working; only gaining `native` where boot refused it still does.

`win32-dialog-logic.spec.ts` pins the new ordering (desktop, DPI, STA, options, title, show) and the fail-before-any-window path with no `CoUninitialize` pairing; `win32-dialog-bindings.spec.ts` drives the real Koffi bindings against a mocked `user32` and asserts the requested access mask and the assignment; `desktop.spec.ts` pins the three-way reachability sample and `loader-composition.spec.ts` keeps the unreachable-desktop composition case. The native Windows path still has no automated end-to-end coverage — `apps/web` pins `browse` — so the desktop hop was verified by hand: a child on the agent desktop enumerated its own dialog thread's window as visible from the operator's desktop.
