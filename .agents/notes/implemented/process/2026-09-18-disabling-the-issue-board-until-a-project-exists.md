# Agent Note: Disable the issue board automation and adopt TraceAgent as the window title

Status: implemented

## Problem

Two things still assumed a configured repository that does not exist yet.

The issue-management workflows subscribe to every issue, pull request, and review event and then mint a GitHub App token to drive a GitHub Project. This repository has no Project and no registered App, so every one of those events produced a failing check. The failure is not the automation working incorrectly; it is the automation running at all before the account side exists.

The browser window title read `DSH Local Build` when the build supplies no title of its own. That string named the upstream project rather than this product, and it was the visible default for every local build.

## Decision

### The board automation is dispatch-only

`.github/workflows/issue-lifecycle.yml` and `.github/workflows/issue-policy.yml` declare only `workflow_dispatch`, with a comment recording why and what re-enabling requires. This is the convention the repository already uses for workflows that must not run on their own: `docs-pages.yml`, `e2e.yml`, and the release workflows are all manual-only.

Their job bodies are unchanged and stay pinned by `scripts/ci-workflow.spec.ts`. The spec's first assertion now fixes the dispatch-only event list and explains that restoring the subscription list is the only change needed to turn the automation back on; the remaining assertions still check the step-level gates, the read-only Project permissions, and the App token inputs. Disabling the trigger is a deliberate, tested state rather than a deletion.

### The window title is the product name

`brand.localBuild` reads `TraceAgent` in both locales, and the Vite default and the `index.html` placeholder match. `DSH_CLIENT_TITLE` remains the build-time override: `scripts/client-build-environment.ts` already supplies `TraceAgent` as the official value, so the changed default only affects a build that supplies nothing.

The key name `brand.localBuild` is unchanged. It still distinguishes "the title this build produced" from a title a running Session supplies, which is the distinction `DocumentTitle` and `AppFrame` use when composing `Session title — TraceAgent`.

## Alternatives considered

**Delete the two workflows and their spec.** Rejected because the automation is written, tested, and wanted once the account side exists. Deleting it would discard the token gating, the read-only permission set, and the event-to-command policy that the 34 policy tests cover.

**Leave the workflows subscribed and let the checks fail.** Rejected because a failing check on every issue and pull request is noise that hides real failures, and the repository's own convention already offers a way to express "not yet".

**Guard the jobs with an `if:` on a repository variable.** Rejected because the spec deliberately asserts the job has no job-level `if` — a skipped job renders as a gray segment rather than a passing check, which is the behavior the workflow was built to avoid once enabled. Keeping the event list intact and gating the trigger is the smaller, reversible change.

**Rename `brand.localBuild` to something else.** Rejected because the key names a role, not a product: it is the title a build produces before any Session supplies one.

## Consequences

An issue, pull request, or review no longer produces a failing check, and nothing about the automation runs until the Project and App exist. Re-enabling is one event list per workflow plus the account configuration.

The visible default title is now the product name, in both locales, and the built HTML carries it: `apps/web/dist/index.html` contains `<title>TraceAgent</title>`.

`DSH_CLIENT_TITLE` still overrides the title at build time, so a deployment that sets it is unaffected. The Cloudflare preview workflow sets it to `DSH preview pr-<number>`, which continues to work.

## Testing

`pnpm vitest run scripts/ci-workflow.spec.ts` passes 37 of 40, the three failures being the pre-existing `.gitlab-ci.yml` cases whose file is absent from this checkout. `pnpm vitest run packages/client/ui-sidebar packages/client/ui-layout --update` passes 589 of 590 and regenerated the two sidebar snapshots that carried the old string; the single failure is the pre-existing `npm_execpath` case. `pnpm run build` succeeds and the emitted HTML carries the new title. `pnpm run test:docs` passes all 16 gates. No occurrence of the previous title remains in the tree.
