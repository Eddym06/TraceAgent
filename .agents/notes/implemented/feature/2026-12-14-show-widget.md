# Agent Note: Drawings in the chat

Status: implemented

## Problem

The model could only explain interfaces and data in text or in a code block the person had to run. Comparing design options, as `docs/design/UI-UX.md` asks before implementing, had no place in the chat.

## Decision

- `show_widget` records a title and an HTML fragment or SVG; the Host runs none of it.
- The Web card runs it in a sandboxed frame nested inside a second frame whose policy forbids network requests and frame navigation.
- `sendPrompt` fills the message box while the drawing has the focus; the person sends it.
- Every shipped mode mounts the tool, `plan` included: a drawing changes nothing outside the chat.

## Alternatives considered

- **Reusing the HTML code-block preview.** Rejected: it allows styles, scripts and images from any https address, and the person has to press run.
- **A single sandboxed frame.** Rejected: a script could send data by navigating its own frame.

## Consequences

- The tool's schema adds fixed tokens to every request of those presets.
- A drawing that fails in the browser still reports success to the model.
