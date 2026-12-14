# Agent Note: The composer's + button opens a compact card

Status: implemented

## Problem

The + button spun a quarter turn on hover and sent a ring outward on press, and its menu covered the full width of the composer with long right-aligned descriptions. Neither followed `docs/design/UI-UX.md`.

## Decision

- Hover only tints the button, a press compresses it, and it turns into a cross while the menu is open.
- A menu opened by the button is a narrow card that rises from the button's corner: one line per action, the title and `/name`, with the description as the row's tooltip.
- The menu a typed `/` or `@` opens keeps the full width and its descriptions.

## Alternatives considered

- **A full-width two-column panel**, and **large tiles for the add actions above a command list.** Both were shown to the person, who chose the card.

## Consequences

- A button-opened menu shows descriptions only on hover.
