# Agent Note: The real-API lane starts running, and two stale expectations fall

Status: implemented

## Problem

The `E2E (real DeepSeek API)` workflow failed at its own preflight on every push until the environment carried a usable key, so `pnpm run test:e2e` had not exercised the shipped composition in CI for long enough that two of its files described a product this repository no longer builds.

`web-agent-presets.e2e.ts` expected the preset roster `['agent', 'ask', 'creator', 'plan']` and the global tool layer `['mcp_list', 'mcp_release', 'mcp_use']`. The shipped roster is `agent`, `creator`, `manual` and `plan`, and the global layer also carries `terminal_dynamics_read`, which reads the user's terminal window the way the MCP broker lists servers: host-plane by design, because a global tool reaches every agent whatever preset composed it.

`github-webhook-real.e2e.ts` expected a webhook-created session to project `agentPreset: 'minimal'`, a preset that is not in the shipped roster at all.

## Decision

The three expectations name what the shipped composition builds: `manual` in place of `ask`, `manual` in place of `minimal`, and `terminal_dynamics_read` alongside the three MCP tools.

The remaining failures had one cause. `apps/cli/tests/profiles/acp/cordis.yml` is an include root — the document is one relative path naming the file that lists the entries — and `materializeProfilePatch` required a top-level array, so the ACP, hooks and escalation cases could not materialize their patch at all. The launcher now follows an include root (`loadPatchEntries`) and rebases relative plugin names against the file that lists the entries, refuses a patch that includes itself, and keeps the "must be a top-level array" refusal for a document that is neither. `profiles/headless/tests/todo-write.e2e.ts` expected todo rows without the `id` the tool now assigns, so it compares the fields the case is about.

All seven files pass in a Linux lane with the real key: `web-agent-presets.e2e.ts` 31 of 31, `github-webhook-real.e2e.ts` its single case, and the ACP, hooks, escalation and todo files 6 of 8 with 2 skipped.

`profiles/sdk/keyless-smoke.e2e.ts` was the last red, and only in CI: its reader split the runtime's stdout on a line feed alone, so a document separated by a bare carriage return joined the next one into a line that fails to parse. Both readers now split on any line terminator, which is what the runtime writes.

## Consequences

- Two files in a lane that had never run now assert what ships, so the lane's remaining failures are about profiles rather than about presets.
- The snapshot launcher materializes a profile patch that is an include root, which is how a profile authored beside its snapshot fixture writes it; `packages/test-support/session-snapshot/tests/launcher.spec.ts` pins the entry array, the include root, a self-include refusal, and the refusal that survives.
- The global-layer assertion is stronger than before: it now pins the terminal-dynamics reader as host-plane, which is the same ownership rule the MCP tools follow.
- The lane now fails only for the reason its cases give, not because it could not start.

## Alternatives considered

- **Adding `ask` and `minimal` back as shipped presets.** Rejected: the roster is a product decision already shipped as four presets, and a test does not own it.
- **Asserting the global layer as a subset instead of an exact set.** Rejected: the exact set is the point of the case, which is that no model-facing tool leaks onto the global layer.
- **Skipping the two files until the whole lane is repaired.** Rejected: they pin the shipped composition and both pass, so they carry signal now.
- **Fixing the remaining four files in the same change.** Taken, once the failures shared one cause: the four reduced to the launcher's include-root refusal plus one todo expectation, so they belonged together after all.
