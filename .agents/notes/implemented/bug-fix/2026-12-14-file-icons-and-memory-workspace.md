# Agent Note: One file glyph set, and Memory on the Workspace in use

Status: implemented

## Problem

The Files tree draws Material Icon Theme glyphs, but attachment cards, queued and sent attachments, delivered files, and the preview tab title drew an older monochrome set, so the same file looked different and several types had no recognizable icon. The Memory settings section opened on the first registered Workspace whatever the person was working in, and no command opened it.

## Decision

- Those places draw `MaterialFileIcon`, the component the Files tree uses.
- Memory opens on the Workspace of the open Session, or on the most recently active one when none is open.
- `/memory` opens the section from the composer.

## Alternatives considered

- **Colouring the older glyph set.** Rejected: two sets would still differ per file type.
- **Remembering the last selection in the picker.** Rejected: it would again show a Workspace other than the one in use.

## Consequences

- `FileTypeIcon` remains for folders and for callers that only know a category.
