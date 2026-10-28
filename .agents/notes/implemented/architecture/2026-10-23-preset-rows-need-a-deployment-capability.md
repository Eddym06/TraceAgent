# Agent Note: A preset row that needs a deployment capability is disabled, not left waiting

Status: implemented

## Problem

Every session creation in the web lane failed with:

```
agent-preset/invalid: preset "agent" failed to mount: 1 row(s) did not activate:
tool-lsp (@eddym06/traceagent-tool-lsp): waiting for lsp
```

The composer therefore stayed on "Choose a workspace to start" and the whole browser suite skipped after its setup hook timed out. The same failure reaches any deployment whose profile does not mount a language-server provider.

Three pieces combined to produce it:

1. `tool-lsp` declares `inject = ['tools', 'lsp', 'systemPrompt']`, and this Cordis has no optional dependency: every key in `inject` is awaited (`Fiber._refresh`).
2. All four shipped presets (`agent`, `ask`, `creator`, `plan`) list the `tool-lsp` row unconditionally.
3. `mountPreset` rejects the whole agent when any enabled row is still waiting for a service (`inactiveRows`), which is deliberate and tested.

The provider is mounted by `install.mjs`, which writes a `# >>> traceagent-lsp` block into the user profile and tells the operator to delete that block to unmount it. Deleting it therefore used to break every session, and any harness home without that block — including the web lane's isolated scaffold home — could not create a session at all.

## Decision

The `tool-lsp` row is disabled when the composition offers no provider:

```yaml
- id: tool-lsp
  name: '@eddym06/traceagent-tool-lsp'
  disabled: !!js ctx.get('lsp') === undefined
```

- **`!!js` on `disabled` is the loader's own conditional-row form** (the presets already use it for platform rows), so no loader or mount change is needed and `inactiveRows` keeps its strict contract.
- **Behaviour with a provider is unchanged.** A deployment that mounts `lsp-stdio` (the installer's block, or a profile that mounts it directly) sees the row enabled and gets `lsp` and `impact` exactly as before.
- **Behaviour without a provider is the one the preset and the tool catalog already documented.** The row contributes nothing, no tool is registered, and the agent mounts.
- **The shipped web catalogue is unchanged.** `apps/web/tests/shipped-composition.e2e.ts` expects no `lsp`/`impact`, which is what an unconfigured deployment now gets.

## Alternatives considered

**Drop the `tool-lsp` row from the presets.** Rejected: a deployment that mounts the provider would lose the tool, and the installer's whole purpose is to enable it.

**Make `lsp` an optional inject in `tool-lsp`.** Rejected: this Cordis has no optional inject, and removing it from `inject` while reading `ctx.get('lsp')` would register `lsp`/`impact` in every deployment, changing the model-visible tool set that the shipped-composition test pins.

**Teach `inactiveRows` to tolerate rows waiting on absent services.** Rejected: it would hide genuinely missing rows, and the existing suite pins that failure.

**Mount a provider in the web scaffold instead.** Rejected: the scaffold boots the shipped composition; giving it a capability the shipped composition does not have would make the lane test a deployment that does not exist, and would add two tools to every web golden.

## Consequences

The four presets carry the conditional row. `apps/web/tests/lifecycle-chrome.e2e.ts` now runs all eleven cases (11 passed) instead of skipping them, and the session it creates records the current defaults (`danger-full-access`, approval `never`, `agentPreset: agent`).

Two web-lane details surfaced once the lane could boot:

- The hero headline assertions still named the pre-design-token copy ("Building on the Unexplored"); they now assert "See every step your agent takes", which commit `b01a4f2` shipped.
- The new `time-context` section puts a wall clock and the browser zone in model-visible text. `normalizeWebSessionVolatiles` now tokenizes that message's sampled time, zone, and elapsed line, so the recorded session fixture is a fixed point between refresh and replay.
