# Agent Note: Motion overshoots only to confirm a completed action

Status: implemented

## Problem

The motion guide told agents to use `cubic-bezier(0.34, 1.56, 0.64, 1)` for entrances, hovers and reveals, so the curve was copied by hand into 44 transitions across the client, and `--ta-ease-spring` resolved to the overshooting `--ta-ease-spring-bounce`. Buttons, tabs, menus, the update island, the send/stop glyph and the context gauge needle all overshot their targets. In a tool whose value is precise traces, that reads as unstable, and on the gauge it briefly shows a value the data does not have.

## Decision

- `--ta-ease-pop` (`cubic-bezier(0.34, 1.3, 0.64, 1)`) is the only overshooting curve. It is used for a completed action on a small element: the copied commit hash in `GitPanel`, a finished task in `TaskChecklist`, and the `Switch` thumb.
- `--ta-ease-spring` resolves to `--ta-ease-spring-snappy`, which does not overshoot. `--ta-ease-spring-bounce` remains as an alias of `--ta-ease-pop` for stylesheets outside this repository.
- Every other transition that overshot uses `--ta-ease-out`; the update island and the input-trigger menu enter with `--ta-ease-enter`.
- `stylelint.config.mjs` rejects, in `transition` and `animation` values, a literal `cubic-bezier` whose first y control point exceeds 1 and any use of `--ta-ease-spring-bounce`. The token sheets are outside the lint, so `--ta-ease-pop` stays the single definition.
- [UI-Motion-Design.md](../../../../docs/design/UI-Motion-Design.md) lists where overshoot is allowed and where it is not, and [UI-UX.md](../../../../docs/design/UI-UX.md) states where glass is used and that text is de-emphasised by ink step, not opacity.

## Alternatives considered

- **Keep the 1.56 curve as a token and apply it everywhere consistently.** Consistent, but overshoot on every hover and entrance is the problem being removed.
- **Remove overshoot entirely.** Confirmation of a finished action loses its distinct signal; a mild overshoot on a small element once is the case the curve communicates well.

## Consequences

- Presses, hovers, entrances and state changes settle without passing their target.
- A component that wants overshoot must match a case listed in the motion guide and use `--ta-ease-pop`; a hand-written overshooting curve fails `pnpm run lint:css`.
