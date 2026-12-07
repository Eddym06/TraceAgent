# Agent Note: The manual preset carries the acting rows Agent and Creator declare

Status: implemented

## Problem

`packages/preset/agent-presets/presets/manual/agent.cordis.yml` declares neither `tool-browser` nor `tool-next-actions`, while `agent` and `creator` declare both. `preset.yml` describes Manual as "step-by-step agent that works alongside you and asks permission before edits or commands" with `access: workspace-write`, so it is a working mode that acts, and a Manual session could neither drive the browser nor offer the model's optional next step.

The parity check could not report it: `validateShippedPresetParity` compared `agent` with `plan` and `creator` only. A missing row in a mode outside that set mounts cleanly and contributes nothing, which is precisely the partial-fix failure the check exists to catch.

## Decision

`manual` now declares `tool-browser` and `tool-next-actions`, with the same leading comments and no `config` block as `agent`, and `validateShippedPresetParity` compares `manual`, `plan` and `creator` against the `agent` baseline. The `ACTING_MODE_ROWS` exemption still applies to the read-only modes only, which today means `plan`.

## Consequences

- A Manual session gains the browser tool and the next-actions tool, matching Agent and Creator; the mode's access level and permission prompts are unchanged.
- A row added to `agent` and forgotten in `manual` now fails `verify-cordis-config` instead of mounting silently, so the three working modes stay in step.
- All four shipped modes are now either a compared sibling (`manual`, `plan`, `creator`) or the baseline (`agent`), so a new preset has to be added to the comparison when it is created.
- The fixture in `verify-cordis-config.spec.ts` had to name `manual` rather than a preset that does not exist, which is what kept the gate's own description out of sync with the tree.

## Alternatives considered

- **Leaving the two rows out and documenting the gap in the JSDoc.** Rejected: the gap was a capability difference with no stated reason, and a comment does not stop the next partial fix.
- **Treating `manual` as a read-only mode so the acting rows are exempt.** Rejected: `preset.yml` declares `workspace-write` access and the mode edits files, so it acts.
- **Comparing every preset against `agent` including future ones implicitly.** Rejected: the compared set is explicit in the loop, and inferring siblings from the directory would also pull in fixtures and retired modes.
