# Agent Note: A Cordis config root may be an include path, not only an entry array

Status: implemented

## Problem

`verify-cordis-config` asserted that every discovered `*cordis*.yml` parses to a top-level Loader entry array, and reported `root must be a Loader entry array` for anything else.

One tracked config file is not an array. `apps/cli/tests/profiles/acp/cordis.yml` holds a single scalar — a relative path to the ACP snapshot composition — and three e2e suites boot it as their `configPath`, because the Cordis `include` plugin follows a scalar root. The gate therefore failed on a valid profile, and the failure was invisible: the check is reached only from `import.meta.main`, which is `undefined` on Node below 22.18, so on the installed runtime the whole script exited 0 without inspecting anything. The first run on a supported runtime reported the file immediately.

## Decision

`resolveConfigRoot` replaces the inline parse in the discovery loop. It loads a file, and while the document is a scalar path it resolves that path relative to the file naming it and loads the target instead, so the composition behind the pointer is validated in place.

Three properties keep the follow finite and diagnosable:

- A visited set keyed by repository-relative path reports `include root chain revisits <path>` rather than looping on a cycle.
- An unreadable target reports `cannot read include root <path>` with the provider's reason, so a dangling pointer is a named failure instead of a silent skip.
- A document that is neither an array nor a string keeps the original diagnostic, reworded to `root must be a Loader entry array or an include path`.

Repository-relative paths in these diagnostics are normalized to `/`, so a Windows run reports the same text as a POSIX one.

This checks strictly more than before: the target composition is now validated, and the dangling case is caught.

## Alternatives considered

**Exempt the file from discovery.** Rejected: an exemption list would hide the composition it points at from every other check in the script, and the file is not special — a scalar root is a documented Loader form.

**Move the composition into the profile directory and delete the pointer.** Rejected: the pointer exists so the ACP profile and the `escalation-approved` snapshot record share one composition instead of two copies that drift.

**Require the array form and change the three e2e suites.** Rejected: the suites pass the file as a `configPath`, which the launcher and the include plugin already accept; changing them would be working around the gate rather than fixing it.

## Consequences

The gate now inspects 143 config files on a supported runtime and passes.

`verify-cordis-config.spec.ts` covers the resolution directly, which is what makes it regression-safe: an entry array passes through, a scalar follows to the target composition, a non-array non-string root is rejected, a dangling target names the path, and a cycle is reported instead of hanging. Every one of those cases was previously unreachable from a test, because the only caller was the `import.meta.main` block.

The related environment finding is recorded here rather than as a repository change: the gates, `scripts/build.ts`, and every other `import.meta.main` script are silent no-ops below Node 22.18. The repository's `engines` range already requires `^22.19.0 || >=24.0.0`, so this is a caller-side problem — a host that installs Node 22.17.0 gets exit 0 from checks that never ran, and a build that never emits `apps/cli/lib/bin.js`. Verify the runtime before trusting a green gate.
