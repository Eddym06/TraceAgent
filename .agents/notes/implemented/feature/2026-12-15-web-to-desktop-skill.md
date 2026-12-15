# Agent Note: bundled skill that turns a web app into a Windows app

Status: implemented

## Problem

A user who has built a web app with the agent has no packaged guidance for turning it into an installable Windows application, so the agent chooses a toolkit and its settings anew each time.

## Decision

A bundled skill, `web-to-desktop-ta`, tells the agent how to choose between Tauri and Electron, configure each, and verify the packaged installer.

## Alternatives considered

A dedicated tool or plugin was rejected: the work is a sequence of ordinary file edits and commands, and a tool schema would be sent with every request.

## Consequences

The skill adds one catalog line to every session. Its commands follow third-party toolkits and need updating when those change.
