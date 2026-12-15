# Agent Note: external coding agents as subagents, enabled from one settings card

Status: implemented

## Problem

Claude Code and Codex providers existed, but using one took a command to install a bundle, a copied preset, and an edited tool row. OpenCode, Cursor, Goose, and Antigravity had no setup at all.

## Decision

`host-external-agents` owns a settings section and a card: detect each agent, and for each enabled one mount its provider and its own delegation tool. Claude Code and Codex use their providers, OpenCode, Cursor, and Goose the Agent Client Protocol provider, and Antigravity a one-shot print provider. Installing and signing in stay with the user; the card shows the commands. Permissions default to restricted and never use a product's bypass mode.

## Alternatives considered

Letting the model edit TraceAgent's composition to add agents was rejected: a setting the user turns on is deterministic and visible.

One `external_agent` tool with an agent argument was rejected because it would duplicate the delegation tool's background, cancellation, and card behavior.

Driving an agent's graphical interface was rejected as fragile; every supported agent offers a protocol or print mode.

## Consequences

The Web distribution now depends on the Claude Code and Codex provider packages and their product runtimes. Enabling an agent changes the tool list for open sessions. External agents run outside TraceAgent's sandbox.
