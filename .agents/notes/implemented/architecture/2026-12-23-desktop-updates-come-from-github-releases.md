# Agent Note: Desktop updates come from GitHub Releases

Status: implemented

## Problem

The upstream project uploaded Desktop releases to a Tencent COS bucket and served them from its own download host. TraceAgent publishes the installer from `desktop-release.yml` to a GitHub release, and the application already reads that release: unsigned Windows builds through electron-updater's GitHub provider, signed builds through a redirect in the update portal. The `upload:mac:*` and `upload:win:*` commands still sent files to the COS endpoint. A release uploaded with them would have reached no installed application.

## Decision

The upload commands, their artifact plan, the COS environment variables, and the completion record that only the upload read are removed, with the `@aws-sdk/client-s3` dependency. The application side does not change. Packaging now compares the Desktop and ta versions before it builds; the completion record used to compare them after the build.

## Alternatives considered

**Keep the commands and point them at GitHub.** Rejected: the release workflow already attaches the same files, and a second path could publish metadata that disagrees with it.

**Move signed builds to the GitHub provider too.** Not done: no signed build is published today, and the portal's redirect lets the destination change without a new application release.

## Consequences

The update stream depends on the repository's releases being readable without an account. If the repository becomes private, installed applications stop finding updates. The latest GitHub release must be a Desktop release, because both paths ask for the latest one.
