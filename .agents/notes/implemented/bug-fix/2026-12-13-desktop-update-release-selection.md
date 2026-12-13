# Agent Note: Packaged desktop updates read the latest published release

Status: implemented

## Problem

The unsigned Windows build updates from GitHub Releases. Two things kept it from finding a new version. The release workflow marked a release as a prerelease whenever its tag contained `-`, which every `desktop-v` tag does. The update coordinator allowed prereleases, and in that mode electron-updater takes the first entry of the repository's release feed, which can be a tag of another release sequence that has no installer.

## Decision

- The workflow marks a prerelease only for `-rc`, `-beta`, or `-alpha` tags.
- The coordinator keeps electron-updater's default, so a stable build asks for the repository's latest release.

## Alternatives considered

- **Keeping prereleases enabled and publishing the desktop tag last.** Rejected: any later tag from the npm or native sequences would break updates again.

## Consequences

- Only the desktop workflow may publish a GitHub release that is not a prerelease; another one would become the latest release without an installer.
- Installed 0.1.5 builds keep the old behavior until they are replaced.
