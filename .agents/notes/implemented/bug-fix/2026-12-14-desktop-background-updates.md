# Agent Note: Desktop releases download in the background

Status: implemented

## Problem

The packaged application ignored the `autoUpdate` preference and downloaded nothing until the person pressed **Restart to Update**, so the restart waited for the download and then showed the installer wizard. Turning the coordinator's automatic mode on would have restarted the application as soon as the download ended, in the middle of whatever was running.

## Decision

- Downloading and restarting are separate steps. With `autoUpdate` on, a found release downloads in the background and is offered once it is downloaded.
- The install is silent, on **Restart to Update** or when the application quits; release notes are written for either path.
- A failed background download leaves the release offered, and the restart downloads it.

## Alternatives considered

- **Installing into a second directory while the application runs, as VS Code does.** Rejected: it needs an updater of our own in place of the NSIS installer that electron-updater drives.

## Consequences

- The restart still waits for the installer to replace the application.
- Coordinator specs cover the two steps; no spec installs a packaged release.
