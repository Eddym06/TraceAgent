# Agent Note: The real-API lane starts running, and two stale expectations fall

Status: implemented

## Problem

The `E2E (real DeepSeek API)` workflow failed at its own preflight on every push until the environment carried a usable key, so `pnpm run test:e2e` had not exercised the shipped composition in CI for long enough that two of its files described a product this repository no longer builds.

`web-agent-presets.e2e.ts` expected the preset roster `['agent', 'ask', 'creator', 'plan']` and the global tool layer `['mcp_list', 'mcp_release', 'mcp_use']`. The shipped roster is `agent`, `creator`, `manual` and `plan`, and the global layer also carries `terminal_dynamics_read`, which reads the user's terminal window the way the MCP broker lists servers: host-plane by design, because a global tool reaches every agent whatever preset composed it.

`github-webhook-real.e2e.ts` expected a webhook-created session to project `agentPreset: 'minimal'`, a preset that is not in the shipped roster at all.

## Decision

The three expectations name what the shipped composition builds: `manual` in place of `ask`, `manual` in place of `minimal`, and `terminal_dynamics_read` alongside the three MCP tools. `web-agent-presets.e2e.ts` passes 31 of 31 in a Linux lane with the real key, and `github-webhook-real.e2e.ts` passes its single case.

The rest of the lane does not pass yet, and this change leaves it named rather than adjusted: `apps/cli/tests/profiles/acp/tests/acp.e2e.ts` (three cases, including `session/new` over stdio), `escalation.e2e.ts` (its `cordis.yml` is an include root, and the snapshot launcher requires a top-level array), `hooks.e2e.ts` (a PreToolUse hook case) and `profiles/headless/tests/todo-write.e2e.ts` (a todo projection that no longer matches).

## Consequences

- Two files in a lane that had never run now assert what ships, so the lane's remaining failures are about profiles rather than about presets.
- The global-layer assertion is stronger than before: it now pins the terminal-dynamics reader as host-plane, which is the same ownership rule the MCP tools follow.
- The lane still fails, so a red `E2E (real DeepSeek API)` no longer means "no key": it now means what its cases say.
- Nothing here changes runtime behavior; the two edited files are test expectations.

## Alternatives considered

- **Adding `ask` and `minimal` back as shipped presets.** Rejected: the roster is a product decision already shipped as four presets, and a test does not own it.
- **Asserting the global layer as a subset instead of an exact set.** Rejected: the exact set is the point of the case, which is that no model-facing tool leaks onto the global layer.
- **Skipping the two files until the whole lane is repaired.** Rejected: they pin the shipped composition and both pass, so they carry signal now.
- **Fixing the remaining four files in the same change.** Deferred, not rejected: each needs its own diagnosis (an include-root fixture, ACP stdio framing, a hook case, a todo projection), and folding them together would hide which decision belongs to which case.
