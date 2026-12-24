# Agent Note: Desktop launch intro

Status: implemented

## Problem

The window showed a spinner and a small wordmark for two to three seconds, then replaced that page with the application. The change of document was visible, and the TraceAgent glyph did not appear.

## Decision

Electron lays a transparent `WebContentsView` over the main window for one launch. Its page draws the client's glyph completely, reveals the name, and fades once the application underneath has painted its text input. The main window keeps its documents, navigation, and recovery page unchanged; an error removes the view.

`gen-brand-assets` renders the glyph markup and bundles its animation code from the client sources, and `verify-brand-assets` rejects a stale copy. The page therefore needs neither the Host nor React.

## Consequences

The application becomes visible about 4.5 seconds after a launch, although it is ready after about 2.5 to 3 seconds, because the intro always plays in full. A slower launch keeps the finished mark lit by its beam until the application is ready. The view leaves one pixel row of the window uncovered: Chromium stops painting a page that is entirely covered.

## Alternatives considered

Animating inside the loading page was rejected because the application could only load after the animation ended, and the change of document stayed visible. Animating inside the application was rejected because its code is served by the Host, which is not ready when the window opens. Disabling background throttling on the covered page did not keep it painting.
