# Agent Note: The Files diff numbers its lines

Status: implemented

## Problem

The Files pane renders a changed file by classifying a unified patch and colouring each line (`add`, `del`, `hunk`, `meta`, `context`). It printed the patch text verbatim, so the only line numbers a reader saw were the raw `@@ -a,b +c,d @@` counters of a hunk header, and no individual line could be named — not in a review comment, not when comparing two hunks of the same file.

## Decision

`diffLines` derives both sides' line numbers from each hunk header and carries them on the classified line:

- A hunk header restarts both counters from its own `-a` and `+c` values; a header the format never writes leaves the counters where they were, and a body line outside any hunk classifies but carries no number.
- A `context` line reports both numbers and advances both; a `del` advances only the old side; an `add` advances only the new side. The `+`/`-` prefix stays in the line text, so the patch still reads as a patch.

`DiffView` renders each line as a row with a two-column gutter beside the classified text. The gutter is `aria-hidden`: a screen reader already hears the patch's own prefixes and the surrounding text, and repeating a bare number before every line would add more noise than information. The line's classification and text stay on the same `data-diff-line` element other surfaces and tests query, so the gutter is additive markup.

## Alternatives considered

**Have the Host return structured hunks instead of a patch string.** The patch string is what `git diff` produces today and what every consumer already carries; a second wire shape would have to be produced, versioned, and kept in step with the text form. The counters are already in the text.

**Recompute line numbers from file content.** The reader does not hold the pre-change file: the diff is the only artifact carrying both sides, and its headers state exactly where each side starts.

**Keep the numbers in the line text.** Prefixing the text would change the rendered patch and break the existing assertions that pin a line's text to `+new` and `-old`.

## Consequences

`packages/client/ui-sidebar-files` covers the classifier's numbering (both sides, a second hunk, a malformed header, and body lines outside a hunk) and the rendered gutter, at 100% branch coverage on `DiffView.tsx`. No expected output changed: the numbers are new `aria-hidden` nodes and the visible patch text is untouched.
