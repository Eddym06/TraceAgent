# Agent Note: installing an update shows its own page and the download progress

Status: implemented

## Problem

Pressing install stopped the backend while the window still showed the application, so the person saw `backend unavailable` for the minutes the installer ran. The 384 MB download showed nothing, so the update looked frozen.

## Decision

The window leaves the application for the startup page in its installing form (`startup.html#installing`) as soon as the person asks to install, and returns to the application if the download fails. `DesktopUpdateCoordinator` forwards the updater's download progress as `DesktopUpdateState.progress`, at most four times a second and on every whole percent. The installing page and Settings → General → Updates show the percentage and megabytes; Settings polls the host once a second while a download runs. The startup bridge gained `updates.subscribe`, nothing else.

## Alternatives considered

Keeping the application usable during the download and navigating only when the installer starts was rejected: the person pressed install, the app restarts either way, and a page that says what is happening is clearer than a half-working one. A separate progress window was rejected as a second surface for the same fact.

## Consequences

The backend, and with it any running command, still stops when the installer starts; the job journal tells the reopened session which commands that ended. Whether the next update downloads only the changed blocks depends on electron-updater finding the cached installer of the previous release, which the first update from a manually installed copy cannot provide.
