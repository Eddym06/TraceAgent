# Agent Note: Desktop opened while an update installs

Status: implemented

## Problem

The first update to 0.2.0 showed three defects. A silent Windows install replaces the files for over a minute without a window; the person opened the application meanwhile and it reported a missing `desktop-runtime.json`. The first launch then showed the notes of 0.1.9, because the Desktop release is published before the updater portal. The notes card let its grid row grow to the length of the notes, so the picture was cropped off centre and the text could not scroll to the close button.

## Decision

At launch, a packaged Windows application checks whether the updater's `pending` installer is running. Windows refuses to open a running executable for writing, which needs no process listing. While it runs, the window shows the installing page; afterwards the application starts again, because its own code was loaded from files being replaced. The installer opens the finished application with `--updated`, which skips the check.

Notes are stored only when the portal's version equals the installed one. The card limits its row to the card height.

## Alternatives considered

**Show the installer window.** Rejected: it asks for the installation directory and steals focus on every update.

**Compare every runtime file with the manifest at launch.** Rejected: it reads thousands of files on each launch to detect a rare state.

**Publish the notes before the Desktop release.** Rejected: source checkouts would be offered a release that npm and GitHub do not have yet.

## Consequences

An installer downloaded and run by hand is not detected. The check gives up after ten minutes and continues the launch.
