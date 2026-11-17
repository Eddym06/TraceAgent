# Agent Note: Large sources are coloured progressively in the code view

Status: implemented

## Problem

Opening a saved HTML file in the right Sidebar and switching from the rendered preview to its source froze the page for seconds. The document view hands each page to the code block, which tokenizes **synchronously on the main thread** with shiki; a generated page of a few hundred kilobytes blocks every frame until the whole page is tokenized. The same shape reaches any large file the document tab opens — a bundled asset, a minified script, a long JSON dump — any settled markdown fence big enough to matter, and every read card.

The cost has two shapes:

- **Total size.** A 1.9 MB page took 1.8 s to tokenize.
- **One long line.** shiki's cost grows with the square of a line's token count, so a minified file is a single line that hurts far more than its size suggests. One 59 000-character token took 103 s; a 10 000-character line took 0.5 s.

The document view streams page by page, so it reaches the retained-renderer arm (`StreamingHighlightSession.updateFrame`), not the settled `highlightToHtml` arm a character ceiling had guarded. That is why a first ceiling did not stop the freeze.

Plain text alone did not make the switch smooth either: a 5 000-line page mounts 5 000 `.line` blocks at once, and laying out every one of them blocked the frame for about 900 ms even with no tokens to colour.

## Decision

**One-shot callers stay capped.** `highlightToHtml` and `highlightLines` tokenize synchronously and own no frame to yield to, so one predicate (`highlightable`) refuses a source past 60 000 characters or past 1 000 characters on any one line. Their callers keep the existing plain arm: full text, monospaced, line numbers and copy intact. Nothing is truncated.

**The numbered document view is coloured progressively instead.** `ProgressiveHighlightSession` tokenizes bounded slices across idle frames:

- A 60-line / 1 500-character first slice, so the frame that first paints tokens commits only what a reader can see.
- Then 200 lines or 4 000 characters per slice.
- Each step resumes from the grammar state after the previous one, so the source is tokenized once in total.
- A checkpoint per slice means an appended page keeps the coloured prefix and tokenizes only new lines.
- A line past 1 000 characters stays plain and restarts the grammar from its initial state: approximate colours after a minified line, instead of seconds of tokenizing.
- A source past 1 000 000 characters is not coloured at all — that is a generated artifact whose colours nobody reads, and the idle work would outlast the visit.

`CodeBlock` renders the result in fixed-size React groups and rebuilds only the groups whose lines just gained tokens, so a slice repaints its own range rather than the whole file. The numbered view additionally sets `content-visibility: auto` and `contain-intrinsic-size: auto 1lh` on each `.line`, so off-screen lines skip layout while the CSS line-number counter and scrollbar stay correct.

## Alternatives considered

**Keep every large source plain.** This was the first fix: it never freezes, but it drops the colour and the token-level typography from real sources — in a 7 184-file workspace, 241 files sit past the character ceiling and 157 have a line past 1 000 characters, including ordinary C files of 83 KB and 115 KB. Losing colour there is a visible quality regression.

**Raise the synchronous ceiling.** Rejected by measurement: tokenizing is synchronous, so 300 KB still blocks for about a second. Any ceiling high enough to cover real files blocks.

**Highlight in a Web Worker.** Still the better long-term lane, but it moves the grammar registry, the theme, and both sessions' caches to a worker and makes every render asynchronous. The progressive session reuses the line-based grammar state the streaming path already needs, so it was the smaller change for the same user-visible result.

**Highlight only the visible window.** Rejected: scrolling into an uncoloured region would show plain text, and the reader cannot tell a deliberately plain line from one not reached yet.

## Consequences

Large real sources keep their colours, arriving within a few hundred milliseconds and completing in the background; the page never blocks. Artifacts past 1 MB stay plain, and a single minified line stays plain inside an otherwise coloured file. Both ceilings and the slice sizes are single constants.

Measured on the running app: a 117 KB / 2 018-line C file shows colour at 333 ms with no long task at all; a 521 KB / 3 521-line HTML page shows colour at 252 ms and finishes all 3 520 complete lines in 3.8 s of idle work, its longest task 91 ms and its largest frame gap 202 ms; a 3 MB page's first 750 KB page is coloured the same way, and a further page pushes it past the ceiling, so the coloured prefix stays and the rest renders plain. A small TypeScript file still takes the synchronous arm with no idle steps.

Regression tests pin the slice bounds, the long-line skip, the prefix kept across an appended page, the generation reset on a language change, both refusal ceilings, and the component path in both the synchronous and lazy-grammar cases.
