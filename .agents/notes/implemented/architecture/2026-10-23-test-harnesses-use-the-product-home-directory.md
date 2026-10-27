# Agent Note: Test harnesses hand the subprocess the product's own home directory

Status: implemented

## Problem

The product resolves its data root to `~/.ta` (`DSH_HOME_DIR_NAME` in `packages/util/home-paths`). The harnesses that spawn a child process kept naming `.dsh`:

- `packages/test-support/session-snapshot/src/harness.ts` and `launcher.ts` set `DSH_HOME=join(cwd, '.dsh')` and listed `.dsh` in `ignoredRootEntries`.
- `packages/test-support/loader-smoke/src/index.ts` set the same environment.
- `snapshots/session/headless.snapshot.ts` read persisted sessions from `<cwd>/.dsh/sessions` and ignored `.dsh` in its workspace capture.
- `snapshots/sdk/sdk.snapshot.ts` computed `dshHome` and its ignore entry itself.
- `packages/preset/agent-presets/presets/creator/skills/editing-cordis-compositions/SKILL.md` names `$HOME/.dsh` as its fallback.

Four observable failures followed from the split:

- `apps/cli/tests/profiles/acp/tests/image-offload.expected.e2e.ts` builds its expected attachment path from `join(cwd, '.ta', 'attachments', …)` and the child wrote under `.dsh`.
- `apps/cli/tests/profiles/headless/tests/headless.expected.e2e.ts` failed with `ENOENT: no such file or directory, scandir '<cwd>/.ta/sessions'`.
- `snapshots/session/read-image-attachment-path` and `ptc-read-image-attachment-path` carry the home name in their authored `replay.override.json` templates, and the first also in its prompt text ("the extension-less normalized attachment object path under .dsh").
- `snapshots/sdk` broke as soon as `linkProfilePackage` linked into a directory other than the home its spec configured, and `subagent-acp-diagnostic`'s `MOCK_PROMPT_HOLD` marker read `.dsh/…`, a directory that only existed because the home used to create it.

## Decision

Every harness passes `DSH_HOME=join(cwd, '.ta')` and ignores `.ta` where it ignores the home, and each lane that computes its own home computes `.ta`:

- `session-snapshot`'s `harness.ts` and `launcher.ts`, including `linkProfilePackage`'s `profiles/node_modules` root, which must live under the home the child reads.
- `loader-smoke`'s `runLoaderSmoke`.
- `snapshots/session/headless.snapshot.ts`: the sessions root, the workspace ignore list, and the catalog-order unit test that writes into that root.
- `snapshots/sdk/sdk.snapshot.ts`: `dshHome` and its ignore list.
- The `editing-cordis-compositions` skill prose fallback becomes `${DSH_HOME:-$HOME/.ta}`.

The two attachment scenarios name the home in authored inputs, so `replay.override.json` and the prompt move to `.ta` with the harness; their fixtures were regenerated keyless and each diff was checked mechanically to equal its predecessor with every `.dsh` replaced by `.ta`.

`packages/skill/skill-filesystem/src/index.ts` keeps `join(projectRoot, '.dsh/skills')`: it is the lower-ranked compatibility root beside `<projectRoot>/.ta/skills`, documented in `docs/subsystems/skills.md`, and `skill-load` seeds it on purpose — which is why that fixture keeps `{{cwd}}/.dsh/skills` as the skill base directory while its prose fallback moves.

`'.dsh-profile-patches'` and `'.dsh-snapshot-stream-ready'` are harness-owned marker names, not the home, and keep their names; `snapshots/acp/cancel` refers to the second one from its input and override files.

## Alternatives considered

**Teach `linkProfilePackage` to take the home as a parameter.** It would let each lane keep its own name. Rejected: every lane now uses one home, and a parameter would preserve a distinction the product does not have.

**Keep the harness on `.dsh` and update the two expected specs instead.** Rejected: the specs encode the product's default home, and the sessions the child writes would stay outside the directory the harness ignores and cleans.

**Tokenize the home name in fixtures instead of renaming it.** Rejected for this change: the fixtures record the home in model-authored arguments and prompts, and a home token would have to be honored by `llm-replay`'s `{{fromRequest:…}}` substitutions, which capture request text rather than paths the harness chooses.

## Consequences

`image-offload.expected.e2e.ts` passes without a golden change, and `headless.expected.e2e.ts` reaches its golden comparison instead of failing on a missing directory. The SDK lane, the session lane, and `subagent-acp-diagnostic` are green again.

Two goldens still carry drift that is not this rename, and refreshing them would have mixed an unrelated change into this diff:

- `apps/cli/tests/profiles/headless/tests/expected/headless-profile/session.expected.jsonl` lacks the `turn/start` and `turn/end` checkpoint facts (`rewindable: false`, `nonRewindableReasons: ["capture-failed"]`) that the current loop records.
- `snapshots/web/skill-tool-row/ui.expected.md` lacks the `No rewind` row the undo work renders.

`snapshots/acp` `image-compaction` and `apps/web/tests/minimal-preset.snapshot.ts` need `DSH_SNAPSHOT=record`, which requires `DEEPSEEK_API_KEY`; the environment provides none, so the recordings stay as they are. `image-compaction` asks for a fourth model call its script does not have, and `minimal-preset`'s recorded `bash` call lacks the `description` argument the current schema requires.
