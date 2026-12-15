# Agent Note: the Desktop installer does not carry Claude Code or Codex

Status: implemented

## Problem

Adding the Claude Code and Codex subagent providers put each product's native program in the Desktop runtime: about 209 MB for the Agent SDK's Claude Code binary and several hundred MB for Codex on Windows. The installer grew from 210 MB to 384 MB in one patch release, and every update downloaded the difference, although both products are installed and signed in by the user.

## Decision

The Desktop runtime copy leaves out the platform packages `@anthropic-ai/claude-agent-sdk-*` and `@openai/codex-*` (`runtime-file-policy.ts`). Both providers take an `executable` setting. `host-external-agents` now finds `claude.exe` and `codex` on `PATH` like every other agent, reports the agent as not installed when it is missing, and passes the program it found to the provider. Claude Code is accepted only as an `.exe`: the SDK passes text arguments to the program, which a `.cmd` shim would hand to the command interpreter. Codex runs through `cmd /d /c` when it is a shim, because its arguments are fixed. Without `executable` the providers still run the package's own program, which development checkouts and the real-product tests keep using.

## Alternatives considered

Dropping the SDK and the wrapper packages from the dependency graph was rejected: the providers need their JavaScript, which is small, and removing it would also remove the development path. Downloading the programs on first use was rejected: the user already has them or installs them with the documented command shown in the External agents card.

## Consequences

An agent that is enabled but not installed registers nothing and the card says so, as for OpenCode. A Claude Code install that exposes only `claude.cmd` is not used. The next Desktop release should be close to its previous size again.
