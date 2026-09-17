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

## The POSIX refresh

Recorded-session sidecars for the profiles that mount no roster — `headless`, `sdk`, `acp` — predated the base bundle mounting `tool-ast-grep` and `tool-multi-file-edit`, and those rows register prompt sections and tool schemas. Their sidecars were therefore stale and needed `pnpm run test:snapshot:refresh` on a POSIX host. That refresh has since run, and it established four things.

**The harness needs `DSH_EXAMPLE_MODE=lib`.** `resolveExampleMode` defaults to `src`, which boots the CLI from TypeScript through tsx. On a repository this size that exceeds the harness's 30-second process deadline, and the symptom is a bare timeout with EMPTY stdout and stderr — the process is alive but has not finished loading. CI sets `lib`, so it never sees this. With `lib` set against a built tree the scenarios run in about three seconds and report real assertion failures.

**A Windows host cannot produce these fixtures.** Refreshing `snapshots/session/text-turn` there added the tools above — correct — and also replaced `bash` with `pwsh`, because the tool set is platform-dependent and the harness deliberately leaves shell-tool text regression-visible rather than normalizing it. The recorded fixtures are POSIX recordings. Committing a Windows refresh would swap the shell tool in every affected scenario and fail CI on Linux and macOS.

**The refresh needs the sandbox backend CI installs.** A scenario that requests `workspace-write` through the bash sandbox does not merely fail without a backend — it records the refusal notice as the expected transcript, which is self-consistent and therefore survives a replay check. Every scenario that legitimately expects that notice is named `missing-sandbox-runner`; the presence of the notice anywhere else means the corpus was recorded on a host that could not run the command. `scripts/prepare-ci-bubblewrap.sh` supplies the backend without root, so replicating it is enough.

**Not every sidecar the refresh rewrites should be committed.** `writer*.expected.jsonl` is the native-writer oracle, and the comparison already zeroes the stream clocks it records, so refreshing it produces diffs made only of wall-clock times and inter-chunk gaps. Refreshing rewrote nine of them with no change of substance; they are restored to their committed bytes, and a future refresh should discard them the same way.

A Windows checkout also cannot create the corpus's shared sidecar symlinks: `core.symlinks=false` writes them as regular files holding the target path, and the suite then parses a path as JSON. The index records them as symlinks again, which is what a POSIX checkout materializes.

One further finding, independent of the tool plane: replaying `text-turn` through the SDK profile fails with `JsonRpcResponseError: cannot create effect on inactive context`, raised by the Cordis fiber when an effect is registered against a disposed context. The headless profile replays the same fixture without it, so it is not sidecar drift.

It is also not this change. Disabling the `edit-validation` row — the only base-bundle row this branch added, and the only one the SDK profile would newly mount, since that profile has no roster — leaves the failure identical. The diagnosis stops there: the JSON-RPC error carries no server-side stack, and the failing scenario is one this branch never touched. It belongs to whoever owns the SDK profile.
