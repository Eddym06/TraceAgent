# Agent Note: Code past the highlight ceilings renders plain

Status: implemented

## Problem

Opening a saved HTML file in the right Sidebar and switching from the rendered preview to its source froze the page for seconds. The document view hands each page to the code block, which tokenizes **synchronously on the main thread** with shiki; a generated page of a few hundred kilobytes blocks every frame until the whole page is tokenized. The same shape reaches any large file the document tab opens — a bundled asset, a minified script, a long JSON dump — any settled markdown fence big enough to matter, and every read card.

The cost has two shapes, and the first fix covered only one:

- **Total size.** A 1.9 MB page took 1.8 s to tokenize.
- **One long line.** shiki's cost grows with the square of a line's token count, so a minified file is a single line that hurts far more than its size suggests. One 59 000-character token took 103 s; a 10 000-character line took 0.5 s.

The document view streams page by page, so it reaches the retained-renderer arm (`StreamingHighlightSession.updateFrame`), not the settled `highlightToHtml` arm a character ceiling had guarded. That is why the first ceiling did not stop the freeze the user still saw.

Plain text alone did not make the switch smooth. A 5 000-line page mounts 5 000 `.line` blocks at once, and laying out every one of them blocked the frame for about 900 ms even with no tokens to color.

## Decision

Two ceilings in `highlight.ts`, applied by one predicate (`highlightable`) to every tokenizing entry — `highlightToHtml`, `highlightLines`, and `updateFrame`:

- 60 000 characters for the whole source.
- 1 000 characters for any one line.

Past either one the caller keeps its existing plain arm: the full text, monospaced, with line numbers and copy intact. Nothing is truncated, so the reader still sees the file; only the token colours are skipped.

The ceilings live in the highlighter, not in the document tab, because every caller of those entries has the same problem: markdown fences in chat, read cards, and the code view all go through them, so one guard covers them all, in every language.

The numbered code view additionally sets `content-visibility: auto` and `contain-intrinsic-size: auto 1lh` on each `.line`. Off-screen lines skip layout until they scroll into view, and the remembered size keeps the scrollbar and the CSS line-number counter correct. On the 5 000-line page this cut the switch from about 900 ms of blocked frame to a single 75 ms task.

## Alternatives considered

**Highlight in a Web Worker or a deferred task.** Rejected here: shiki's synchronous core, the streaming arm's line-group cache, and the grammar registry are all module state in this package; moving them to a worker would rewrite the whole highlighter for a case that plain text already serves. A first paint of plain text swapped later for highlighted text would also shift nothing visually, but it adds a second render path for every large file.

**Cap by total characters only.** Rejected by measurement: a minified source under the character ceiling still blocked the frame for seconds, because the quadratic term is the line, not the file.

**Cap by line count only.** Rejected: minified assets are one enormous line, and that is exactly the case that hurts.

**Truncate the source and say so.** Rejected: the document viewer's job is to show the file. Dropping the tail would misrepresent it.

## Consequences

Large or minified sources lose syntax colour and keep everything else. Both ceilings are single constants, so raising them is one line when a cheaper highlighter lane exists. Regression tests pin both ceilings on the settled, retained, and per-line arms; the under-ceiling branch is already covered by the existing highlighting tests.

The layout skip is CSS-only, so no unit test observes it; it was measured in the running app on a 3 MB page (98 ms to switch, one 75 ms task, line numbers and scroll position correct at the middle of the file).
