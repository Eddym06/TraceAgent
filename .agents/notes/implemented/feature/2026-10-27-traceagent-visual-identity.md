# Agent Note: TraceAgent visual identity layer and per-step trace durations

Status: implemented

## Problem

The web client inherited its palette, type stack, and component proportions from an upstream design system, so its brand color was the previous product's blue. Motion durations and curves were chosen per component, and the activity timeline showed what the agent did but not how long each step took, although the product is named for its trace.

## Decision

`ui-theme` ships `traceagent-brand.css`, mounted after every inherited sheet. It rebinds the inherited `--dsw-static-deepseek-*` slots to a violet ramp for light and dark, keeping the token names so no consumer changes, and adds `--ta-*` tokens: the cyan, blue, violet brand inks already drawn by the composer ring; a gradient; a motion scale (three durations, two curves) that also feeds the inherited `--ds-*` transition tokens; a glass surface for menus and dialogs; and one keyboard focus ring. The UI type stack names a variable UI face and a code face first and falls back to system faces, so installing the faces changes the look and not installing them changes nothing.

Component polish uses only those tokens: the hero headline wears the brand gradient, the user bubble gets a gradient hairline and an entrance, the composer card gains a focus glow, terminal cards get an inset hairline, and the running-command sweep tints with the brand blue. Every animation has a `prefers-reduced-motion` counterpart.

Activity items carry `durationMs` (tool result time minus tool call time, absent while running or when the call is outside the loaded window). Groups sum their known members. Each timeline row shows the seconds and a logarithmic magnitude bar, clamped at 60 s, filled with the brand gradient and red for failed groups.

## Alternatives considered

**Rename the `deepseek-*` tokens to `brand-*`.** Rejected for this change: tests and several packages read the names, so a rename would be a wide mechanical diff mixed with a visual change. The remap keeps one place to edit; a rename can follow separately.

**Bundle a webfont.** Rejected because it adds a dependency and licensing surface to every install; the stack already prefers the faces when present.

**Scale the magnitude bar against the longest step in the Turn.** Rejected because rows are rendered independently from their node keys; a logarithmic scale needs no shared state and keeps short and long steps both readable.

## Consequences

Light and dark palettes change color for link, selection, business state, bubble, and active navigation. The brand mark is unchanged and still the inherited geometry; replacing it is a separate design decision. Glass menus rely on `backdrop-filter` and fall back to the opaque layer where unsupported.

## Testing

Theme specs pin the new sheet's mount order. Activity-group specs cover duration sums, unknown and negative durations, and the bar ratio; the chat view spec asserts the rendered duration chip. No model-visible output changes, so no recorded-session snapshot changes.
