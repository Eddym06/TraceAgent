# Agent Note: the macOS unit run on main can pass

Status: implemented

## Problem

The `sandbox e2e (seatbelt, macos-latest)` job was red or cancelled on every one of its 52 runs on main, since the first one on 16 December 2026. Some were cancelled by the next push. Its first step runs the whole unit suite on macOS, so the Seatbelt proof after it never ran. Two causes were mixed.

Seven tests described a machine that is not a Mac. Five `gateway` tests pretend Tailscale is missing by matching the lowercase name, but on macOS the lookup also tries `/Applications/Tailscale.app/Contents/MacOS/Tailscale`, so the fake returned it and then waited for a command that never ends. `browser-bundled-externals` and `bundled-skills` compare paths under the temp folder, which is a symlink on macOS, with real paths.

The unit suite takes 13 to 19 minutes there and the job was limited to 20, so many runs were cancelled before they printed a result.

## Decision

The fake ignores case, and both fixtures use the real path of their temp folder. The job may take 45 minutes. The workflow can also be started by hand on a branch, so a macOS fix is proved before it reaches main.

## Alternatives considered

**Change the product code to accept the unresolved paths.** Rejected: the real repository and installations are not under a symlinked temp folder, and Node and Vite both report real paths on purpose.

**Drop the unit suite from the macOS job.** Rejected: it is the only place where these tests run on macOS.

## Consequences

A real macOS regression is now visible, because the job can be green. A hung macOS job holds its runner for up to 45 minutes instead of 20.
