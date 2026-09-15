# Agent Note: Model-facing tools live on the preset plane, and the shipped presets stay in step

Status: implemented

## Problem

`ast_search`, `ast_replace`, and `multi_file_edit` were mounted only by the base bundle. The base bundle is the HOST composition, which serves the profiles that mount no roster — `headless`, `sdk`, `acp`, and the TUI. Every Web session instead joins an agent preset, and a preset-joined agent resolves its catalog from that preset's layer alone. So the three tools existed, registered cleanly, and were invisible in all four shipped modes, including `standard`, whose whole purpose is the full coding agent.

The second problem was that nothing would have caught it. The shipped copy-paste shape makes a partial fix the normal failure: adding a row to `standard` and forgetting `ptc` and `cordis` mounts, contributes nothing for two modes, and changes no host-plane relationship that `verify-cordis-config` could see.

## Decision

A model-facing tool row belongs on the **agent plane** — the preset file — and the service it reads belongs on the **host plane**. `standard`, `ptc`, and `cordis` now declare `tool-ast-grep` and `tool-multi-file-edit`; `execution-safety` and `edit-validation` stay in `packages/bundle/base/cordis.patch.yml`, because they are process-wide configuration with no per-session state, the preset scope is a child of the host scope so injection still resolves them, and neither registers into a host singleton a preset would re-register per session.

The Web overlay disables the two base rows it just took over. Disabling rather than deleting is the existing rule for that file: the base is shared with the profiles that mount no roster, and a row merely absent from the overlay would silently reappear the day someone reorders the composition.

`validateShippedPresetParity` joins `validatePresetPlaneSeparation` in `scripts/verify-cordis-config.ts`. It asserts that every row `standard` declares also appears in `ptc` and `cordis`, which is exactly the near-copy invariant: `ptc` is `standard` plus the tool-presentation row, `cordis` is `standard` plus the plugin-authoring toolset, and `minimal` is deliberately outside the rule.

Plan mode names the new mutation tools explicitly. Its catalog is deliberately identical across modes for request-cache stability, and it now reads "do not edit or write files (`edit`, `multi_file_edit`, and `ast_replace` all count)" — a structural rewrite is the newest and least obvious way to break that rule, because the same package also offers a read.

## Alternatives considered

**Add the rows to the base bundle only, as before.** Rejected: that is what made the tools invisible. A row on the host plane reaches a preset-joined agent never, and a row on both planes mounts twice.

**Put `execution-safety` and `edit-validation` behind a preset `isolate` realm.** Rejected: neither holds session state, so a realm would create one instance per session and buy nothing. What a mode chooses is which tools its agent sees; a governed capability's provider is not a mode choice, and the base bundle already mounts both for the roster-less profiles.

**Rely on the existing `web-agent-presets` e2e as the only guard.** Rejected as insufficient: it asserts one preset's exact catalog, so it cannot see a sibling left behind, and it needs a built CLI to run.

**Split the shipped presets into shared fragments to remove the duplication.** Out of scope here. The three files differ in row order, comments, and group structure, so a fragment mechanism is a larger change than the failure it prevents; the parity check catches the failure at gate time for now.

## Consequences

A new model-facing tool now lands in three places: a row in each shipped code preset, a matching disable in the Web overlay, and the expected catalog in `apps/cli/tests/web-agent-presets.e2e.ts` and `apps/web/tests/shipped-composition.e2e.ts`. `verify-cordis-config` and those tests are what fail when one is forgotten. Both facts are documented in the `agent-presets` README, which owns how the planes divide.

`validatePresetPlaneSeparation` and `validateShippedPresetParity` take an optional repository root, so `scripts/verify-cordis-config.spec.ts` proves both directions: the shipped repository satisfies them, and a fixture with a missing sibling row or an undisabled host row is rejected with the expected diagnostic. That spec matters beyond convenience — both checks are reached only from `import.meta.main`, so a host whose Node lacks that property runs the script as a silent no-op.

## Deferred

The recorded system prompts for the `headless`, `sdk`, and `acp` snapshots predate the base bundle mounting `tool-ast-grep`, and that row registers a prompt section. Those sidecars need `pnpm run test:snapshot:refresh`, which cannot run here: `scripts/build.ts` is also reached only from `import.meta.main`, so the CLI bundle is never emitted and the harness cannot launch a profile. The environment runs Node 22.17.0 while the repository requires `^22.19.0 || >=24.0.0`, and `import.meta.main` is undefined below that.
