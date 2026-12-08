# Agent Note: Test fixtures own the platform markers they read

Status: implemented

## Problem

Three cases read host state the case did not control, so the same spec passed on one host and failed on another for reasons it never claimed to test.

`path-opener.spec.ts` asserted the default file manager with `nativeFileManager()` and the default handoff with `revealNativePath('/tmp/report.txt', signal())`. Both read the real kernel release, and `path-opener.ts` treats a WSL kernel as a Windows opener, so on a WSL host the default answered `explorer` where the case expected `directory`, and the handoff went through `wslpath` and rejected.

`resolver.spec.ts` asserted that the Linux file manager is absent without a desktop session. Its locator check runs through `canOpenNativePath`, which takes a platform and an environment but no kernel release, so on a WSL host it answers for the Windows Explorer handoff and the case cannot hold.

`local.spec.ts`'s pwsh bootstrap case asserted `created.motd` contains `ta> ` with `idleSilenceMs: 300`. Readiness settles on that silence, and a cold pwsh on a shared runner prints its prompt after it, so the case reported an empty `motd` on CI while passing locally.

## Decision

The two `path-opener` cases pass their platform markers explicitly: `nativeFileManager({ osRelease: '6.8.0-generic', env: {} })` and `revealNativePath('/tmp/report.txt', signal(), { platform: 'linux', osRelease: '6.8.0-generic', env: {} })`, so they assert the Linux rule wherever they run.

The resolver case skips on a WSL kernel (`process.platform === 'linux' && /microsoft/i.test(release())`), naming why: the seam it would need does not exist, and on WSL the product's answer is the correct one for that host.

The pwsh bootstrap harness raises `idleSilenceMs` to 1_200 and its own test timeout to 45 seconds, so the readiness window covers a cold shell start rather than the prompt arriving inside 300 milliseconds of silence.

## Consequences

- The Linux lane reports no failures from these files: 74 passed and 1 skipped, where it previously reported three failures.
- The three rules are asserted where they apply, and the one that cannot be is skipped with its reason instead of failing.
- The pwsh case can still fail if a runner takes longer than fifteen seconds to reach its first prompt; the asserted condition (the prompt was captured as the mode's greeting) is unchanged.
- The resolver's desktop-session rule stays unasserted on WSL hosts; the Windows and macOS lanes and the plain-Linux runners keep it.

## Alternatives considered

- **Skipping all three cases on WSL.** Rejected for the two `path-opener` cases: their seam takes a kernel release, so the case can assert the Linux rule anywhere.
- **Asserting the WSL branch in the resolver case instead.** Rejected: the Windows handoff already has its own cases, and this case is about the Linux desktop rule.
- **Raising only the test timeout for the pwsh case.** Rejected: the empty `motd` came from the readiness window closing before the prompt, not from the test running out of time.
- **Changing the product to accept a kernel override in `canOpenNativePath` for tests.** Rejected: it adds a test-only input to a public helper for one case.
