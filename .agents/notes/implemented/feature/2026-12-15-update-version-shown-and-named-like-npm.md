# Agent Note: the updater shows the installed version and names releases like npm

Status: implemented

## Problem

The Updates row in Settings said nothing about which version an installation runs, so a user and a maintainer could not tell whether a machine had received a release. The release notes file carried its own numbering (`UPDATEv1.10.md`) while npm and the Desktop release used the package version (`0.1.9`), and the two were easy to confuse when a release was checked.

## Decision

Every update check reports `currentVersion`: the checkout's root `package.json`, else the app-boot package's own manifest, which has the same version because the whole release moves together; the packaged Desktop already reported `app.getVersion()` under the same field. Settings → General → Updates shows `Version v0.1.9` and, when a release is on offer, its version next to the commit. The root release notes file is named after the package version, so `0.1.9` ships as `UPDATEv0.1.9.md`, and `release:ta` ends by printing that the rename comes last, after the exe and the npm packages are published.

## Alternatives considered

A gate that fails when the file name and the package version differ was rejected: between the version bump and the final rename they differ on purpose, because clients read the portal as soon as the rename reaches `main`. Comparing versions numerically to decide availability was rejected: availability stays a change of the file name, which the new naming does not disturb.

## Consequences

Moving from `UPDATEv1.10.md` to `UPDATEv0.1.9.md` lowers the number but still triggers an update, since only the name change counts. The Desktop manifest on the portal keeps its version fields; they now read the same number as npm.
