# Agent Note: Client defects found by running the desktop app

Status: implemented

## Problem

The Electron app was run in development and each screen was inspected in dark and light, English and Spanish, at 880×600 and maximized. These defects were visible:

- Chat text scrolling under the composer showed through it, mirrored by the edge lens, and ran over the placeholder. `InputBar.module.css` set the composer fill to fully transparent although the theme keeps that surface near-opaque for this reason.
- Command palette shortcut rows added their padding to a `width: 100%`, so the panel scrolled sideways and cut off the key names.
- `--ta-radius-1` to `--ta-radius-4`, `--dsw-elevation-dialog`, `--dsw-font-sm-13` and `--ta-text-base` are not defined, so the browser dropped those declarations: square corners, a palette without a shadow, ignored font sizes.
- The slow directory-picker notice had English-only copy and `--ds-*` colors that do not exist, so it stayed dark with a blue button in the light theme.
- Cancel on that notice only hid it and left the native chooser open; Retry opened a second one.
- Trajectory showed "unknown reason" for `isolation-disabled`, the usual reason for an in-place turn, and also had no copy for `workspace-too-large` or `assets-excluded`.
- Spanish labels were cut off in the trajectory timeline, the Workspaces heading, the settings navigation and the message footer.
- Counts of one read "1 turns", "1 steps", "1 archivos".
- Session search called content search "temporarily" unavailable when the deployment configures it off.
- A long bare URL left its link glyph alone on a line.
- In Spanish the release-notes dismiss button read "Salir" (quit), and the plugin manager used "Actualizar" both to reload the list and to update a plugin.

## Decision

- The composer fill uses `--ta-lg-mix-strong` under the edge lens, and the floating glass fill rises from 64% to 92%.
- Undefined custom properties are replaced by the existing radius, elevation and type tokens.
- The directory-picker notice owns an `en`/`es` dictionary, uses `--ta-*` tokens, and draws Retry and Cancel as equal secondary actions. Cancel, Retry and closing the flow abort the pick request. Served over HTTP, that closes the Host chooser.
- Each listed checkpoint reason has its own copy.
- Translated labels may wrap or take the width they need instead of being clipped.
- Stats, edited-files and turn-changes copy has singular keys.
- A link whose text is its own URL breaks anywhere.

## Alternatives considered

- **Keeping the composer transparent and blurring its backdrop.** Rejected: the theme avoids blurring large surfaces because of GPU cost.
- **Defining numeric radius aliases.** Rejected: a second name for each radius would keep both vocabularies alive.
- **A generic fallback sentence for unknown checkpoint reasons only.** Rejected: the common case would still not tell the user why a turn cannot be rewound.

## Consequences

- Less of the backdrop shows through the composer, menus and dialogs; the lit rim and the edge lens remain.
- Recorded Web expectations changed from "1 turns 1 steps" to "1 turn 1 step". They were edited textually; the Web replay suites were not run for this change.
- A custom property that is used but never defined is still not rejected by any gate.
- In the Electron app the chooser stayed open after Cancel or Retry: aborting a renderer `fetch` does not abort the `Request.signal` that `protocol.handle` receives, so no cancellation reached the Host. A unary call made in the desktop app now carries an `x-ta-rpc-id` header, and aborting it posts that id to `/_ta/cancel`, which the main process turns into the cancel frame the Host process already understands. Streams are not covered.
