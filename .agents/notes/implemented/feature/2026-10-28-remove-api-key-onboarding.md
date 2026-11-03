# Agent Note: Remove the API-key onboarding step

Status: implemented

## Problem

On first launch the app showed a modal, "Add an API key to get started", that asked for the official DeepSeek key before the workspace could be used. The owner asked for it to be removed.

## Decision

`ui-settings-models` no longer registers its `deepseek-official` step in the `settings.onboarding` slot. Its `DeepSeekOnboardingDialog` component, the module stylesheet, and its spec are deleted. The `welcome-notice` step is unchanged. The slot catalog and the settings shell tests drop the removed occupant.

Kept on purpose: `onboardingReadiness` and its locale strings in `store.ts` and `locales.ts`. Nothing renders them now; removing them is a separate cleanup once the owner confirms no other onboarding flow will need them.

## Consequences

The first launch no longer asks for an API key, so a user reaches the app and then finds the Models page through Settings when no provider is configured. The onboarding slot keeps its other occupants, and the readiness helpers stay in `store.ts` until a later cleanup decides their fate.

## Alternatives considered

**Keep the dialog and make it skippable.** Rejected: the owner asked for the step to be removed, and a dismissible first screen still blocks the workspace.

**Remove the readiness helpers in the same change.** Rejected: nothing renders them, but deleting them now would spend review effort on dead code while another onboarding flow may still need them.

## Known gaps

- The e2e specs `apps/web/tests/onboarding-deepseek-config.e2e.ts` and `onboarding-usable-provider.e2e.ts`, with their `expected/onboarding-*` files, still expect the dialog and fail until they are removed or rewritten.
- Users without a provider key reach the Models page only through Settings; nothing prompts them now.

## Verification

- `ui-settings-models`, `ui-settings-general`, and `cordis-client-runner` unit tests pass; lint is clean on the touched packages.
- Client and web bundles rebuilt; the first screen loads without the dialog in the local dev server (headless Edge screenshot).
- Not run: the e2e suite above.
