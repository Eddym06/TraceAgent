# Agent Note: Changed-file counts print only the side they have

Status: implemented

## Problem

The checkpoint card in the trajectory panel lists the files a turn changed and printed a line delta as `+{linesAdded ?? 0} −{linesRemoved ?? 0}`. The store reports one side only, by design: a new file has `linesAdded` and no `linesRemoved`, a deleted file the reverse, and a binary file or a file over the line-diff caps has neither. The card therefore printed `+3 −0` for an added file, `+0 −7` for a deleted one, and nothing at all for a binary one, and the pair reached assistive technology as the bare glyphs `+3 −0`.

## Decision

Each side renders only when the store reported it, and the pair carries an accessible name:

- `+N` prints when `linesAdded` is defined, `−M` when `linesRemoved` is defined, in that order and separated by one space, so a reader sees `+12 −3`, `+12`, or `−3`.
- Both keep a zero the store reported: `+0 −0` is a real count for a file that changed without line changes, and hiding it would claim the file has no measurement.
- A file with neither side renders no figures at all.
- The pair is a named `img` role whose label is composed from the parts that exist — `"12 added, 3 removed"`, `"12 added"`, `"3 removed"` — using the package's own copy (`checkpoint.lines.added` and `checkpoint.lines.removed`, English and Spanish), so a screen reader hears words instead of `+` and `−`.
- The added span uses the theme's success colour and the removed span its error colour; the container keeps `tabular-nums` so columns of counts line up.

## Alternatives considered

**Keep `?? 0` and print both sides always.** It states a measurement nobody made, and the store's absence is deliberate: the caps and the binary check exist so the numbers are never guessed.

**Put the accessible text in a `title` attribute.** A tooltip is discovery-only for a pointer; an assistive reader hears nothing unless it looks for the attribute.

**Leave the pair unnamed and rely on the visible signs.** `+` and `−` are punctuation to a screen reader; the words are what makes the count usable.

## Consequences

The card distinguishes added, deleted, binary, and zero-line changes without inventing figures, and both numbers reach assistive technology as words. The checkpoint card's rendering is covered by the trajectory client spec: an added file, a deleted file with a four-digit count, a zero-line change, and a binary file with no figures. No expected output changed — no web golden captures this card.
