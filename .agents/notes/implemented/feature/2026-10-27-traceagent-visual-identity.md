# Agent Note: TraceAgent visual identity layer and per-step trace durations

Status: implemented

## Problem

The web client inherited its palette, type stack, and component proportions from an upstream design system, so its brand color was the previous product's blue. Motion durations and curves were chosen per component, and the activity timeline showed what the agent did but not how long each step took, although the product is named for its trace.

## Decision

`ui-theme` ships `traceagent-brand.css`, mounted after every inherited sheet. It rebinds the inherited `--dsw-static-deepseek-*` slots to a deep teal "signal" ramp (the 500 step clears 4.5:1 against white), keeping the token names so no consumer changes. It also retints the neutrals: a cooler graphite for the light sidebar and fill, and a deep graphite dark scale whose only chroma is the teal signal. It adds `--ta-*` tokens: three brand inks (teal, cyan, blue), a gradient and a tileable loop of it, a motion scale (three durations, two curves) that also feeds the inherited `--ds-*` transition tokens, a glass surface for menus and dialogs, and one keyboard focus ring limited to interactive controls. An earlier violet accent was removed: with graphite surfaces it read as generic and consumer-grade, not as a code agent.

The mark is a gradient tile with a white prompt chevron whose apex continues into a short trace line, with a node at each end, at the apex, and at the tail. `FishLogo` keeps its historical export names but now owns this geometry, with a per-instance gradient id so a hidden copy cannot break another. The favicon, web manifest short name, desktop `icon.png` and `icon.ico` are regenerated from the same geometry.

Inter Variable and JetBrains Mono Variable ship through `@fontsource-variable/*` imported from the web entry, so Vite emits the woff2 files under `assets/fonts/`; the UI and code stacks name them first. The sidebar gains a faint signal glow at the top, an inset signal edge, and a selected-session row with a tinted fill and a leading signal bar. The hero headline reads "Every step, traced" and the first-run notice describes TraceAgent as a followable coding agent in place of the previous testing notice; its acknowledgement version is unchanged, so users who already accepted the old notice are not shown the new one again.

Component polish uses only those tokens: the hero headline wears the brand gradient, the user bubble gets a gradient hairline and an entrance, the composer card gains a focus glow, terminal cards get an inset hairline, and the running-command sweep tints with the brand blue. Every animation has a `prefers-reduced-motion` counterpart.

Activity items carry `durationMs` (tool result time minus tool call time, absent while running or when the call is outside the loaded window). Groups sum their known members. Each timeline row shows the seconds and a logarithmic magnitude bar, clamped at 60 s, filled with the brand gradient and red for failed groups.

Expanding a settled Turn's activity pill also shows a trace waterfall (one bar per timed group on a shared axis, click to focus the matching timeline row) and a Changes card that totals each file's net line delta from the persisted per-call `fileDeltas`, with a `new` badge for files the Turn created. The blank hero shows four localized starter-prompt chips under the composer; a pick writes the full prompt into the draft through `InputActions.setDraft` and sends nothing. The chips appear only with a chosen workspace, an empty draft, and an unblocked composer.

An edited-files bar docks above the composer once a Turn ends. It totals each file's net line delta from the persisted `fileDeltas` and offers Keep and Undo for all files or per file in a dropdown. Every Undo opens an island that lists the files one by one, each with its own Undo button and, for more than one file, an Undo-all footer, so no single click restores everything. Undo calls the new `session.revertFiles` Remote: it reads the Turn's `turn/start` checkpoint, rewrites each file from the stored blob or deletes it when the checkpoint did not have it, copies the current file to `~/.ta/undo-backups/<sessionId>/<timestamp>/` first, refuses paths outside the branch-view root (including through symlinked directories), and refuses while a Turn is running. Keep and Undo decisions persist per Session in `localStorage`.

## Alternatives considered

**Rename the `deepseek-*` tokens to `brand-*`.** Rejected for this change: tests and several packages read the names, so a rename would be a wide mechanical diff mixed with a visual change. The remap keeps one place to edit; a rename can follow separately.

**Leave the type stack on system faces.** Rejected: the look then depends on the operating system, so the identity would differ per machine. The two OFL faces cost a dev dependency of the web app and a few hundred kilobytes of lazily loaded woff2 files.

**Scale the magnitude bar against the longest step in the Turn.** Rejected because rows are rendered independently from their node keys; a logarithmic scale needs no shared state and keeps short and long steps both readable.

**Restore through the checkpoint store's `restore`.** Rejected for per-file undo: it restores the whole manifest and refuses when the current state differs from the expected one. Per-file undo reads the manifest and its blobs and writes only the requested files.

**Send the chosen starter prompt immediately.** Rejected because a starter prompt is a template the user will usually adjust; filling the draft keeps send as the user's explicit act.

**Bundle the OFL-1.1 faces only after owner authorization.** The third-party notices gate rejects non-permissive runtime licenses unless the project owner authorizes the exact package. The owner authorized `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` (recorded in `scripts/gen-third-party-notices.ts`); any other OFL package still fails the gate.

## Consequences

Light and dark palettes change color for link, selection, business state, bubble, and active navigation. The sidebar snapshot and brand-plugin tests pin the new mark geometry. Undo overwrites the current file with its pre-Turn content, including edits the user made by hand after the Turn; the backup copy is the only recovery path and is not pruned automatically. Glass menus rely on `backdrop-filter` and fall back to the opaque layer where unsupported.

## Testing

Theme specs pin the new sheet's mount order. Activity-group specs cover duration sums, unknown and negative durations, and the bar ratio; the chat view spec asserts the rendered duration chip. No model-visible output changes, so no recorded-session snapshot changes.
