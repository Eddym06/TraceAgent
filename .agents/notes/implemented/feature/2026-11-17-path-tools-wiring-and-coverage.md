# Agent Note: Wiring the path tools, `run_tests`, and `propose_next_actions` into the guards

Status: implemented

## Problem

`move_file`, `copy_file`, `make_dir`, `file_info`, `run_tests`, and `propose_next_actions` were registered and documented, but three consumers that enumerate tool names did not know them. The change journal's tool classification rejected the catalog (`classifies every tool the repository registers` failed), `verify-before-finish` treated a moved file as no change and `run_tests` as no check, and the Agent persona printed the path-tool and test guidance twice. The path-tool and `run_tests` sources also sat below the per-file 100% coverage gate.

## Decision

- `DEFAULT_TOOL_TRACKING` classifies `move_file`, `copy_file`, and `make_dir` as `fs-tracked`, `file_info` and `propose_next_actions` as `read-only`, and `run_tests` as `code-exec-not-tracked`, because a test suite is project code that may write outside the filesystem seam.
- `verify-before-finish` counts `move_file` and `copy_file` as changes (path read from `to`) and a successful `run_tests` call as a verification. The new `verificationTools` field defaults to `run_tests` and may be empty. A run that reports failing tests still counts, as a failing shell check does; a call that returned an error does not.
- The Agent and Creator personas state the path and test guidance once. Ask and Plan name `file_info` when it is visible.
- `run_tests` derives the package runner from the lock file in one function, `packageRunner`, used for both detected and forced frameworks; the old fallback for a missing choice could not run.
- Coverage tests inject faults into the mounted filesystem service (failed copy cleanup, partial removal, missing metadata) and replace `capture` and `node:fs/promises` calls where the state cannot be built on a real tree. Two `v8 ignore` comments in `fs-local` were removed because they did not suppress the branches they sat on.

## Alternatives considered

**Classify `run_tests` as `read-only`.** Rejected: the tool starts the project's own test command, which can write anywhere, so the journal must mark the turn partially tracked.

**Count only shell commands as verification and keep `run_tests` out.** Rejected: the model then received a reminder to run a check right after running one, and the reminder text asks for a second step that cannot add information.

**Hard-code `run_tests` in the guard.** Rejected: a deployment that renames or removes the tool needs the same override as `mutatingTools` and `shellTools`, so it is a config field.

## Consequences

- `edit-diagnostics` still watches only content-editing tools, and the legacy checkpoint tree of `multi_file_edit` does not snapshot moves: the change journal records them.
- A turn that moves a file and ends without a check now receives the one verification reminder, which costs one model step.
- Snapshots that list tool schemas and system prompts (every session and SDK case with `tool-fs` mounted) need re-recording on a POSIX host; they were not refreshed here.
- `checkpoint.ts` of `multi_file_edit` reached the per-file gate in the same change: its optional label and `auto` flag had one caller that always passed both, so `captureCheckpoint` now takes a required label and always marks the node automatic.
