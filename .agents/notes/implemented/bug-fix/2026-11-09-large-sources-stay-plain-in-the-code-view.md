# Agent Note: Code past the highlight ceiling renders plain

Status: implemented

## Problem

Opening a saved HTML file in the right Sidebar and switching from the rendered preview to its source froze the page for seconds. The code view hands the whole document to `highlightToHtml`, which tokenizes **synchronously on the main thread** with shiki; a generated page of a few hundred kilobytes blocks every frame until the whole source is tokenized. The same shape reaches any large file the document tab opens — a bundled asset, a minified script, a long JSON dump — and any settled markdown fence big enough to matter.

The cost is not linear in a friendly way: a pathological single token of 120 000 characters took minutes in the test suite, because the grammar tries every rule at every position.

## Decision

`highlightToHtml` returns `undefined` for a source longer than 60 000 characters, and the caller keeps its existing plain arm: the full text, monospaced, with line numbers and copy intact. Nothing is truncated, so the reader still sees the file; only the token colours are skipped.

The ceiling lives in the highlighter, not in the document tab, because every caller of that function has the same problem: the markdown fences in chat and the read cards go through the same entry, so one guard covers them all.

## Alternatives considered

**Highlight in a Web Worker or a deferred task.** Rejected here: shiki's synchronous core, the streaming arm's line-group cache, and the grammar registry are all module state in this package; moving them to a worker would rewrite the whole highlighter for a case that plain text already serves. A first paint of plain text swapped later for highlighted text would also shift nothing visually, but it adds a second render path for every large file.

**Cap by line count only.** Rejected: minified assets are one enormous line, and that is exactly the case that hurts.

**Truncate the source and say so.** Rejected: the document viewer's job is to show the file. Dropping the tail would misrepresent it.

## Consequences

Large sources lose syntax colour and keep everything else. The ceiling is a single constant, so raising it is one line when a cheaper highlighter lane exists. The regression test pins the over-ceiling branch; the under-ceiling branch is already covered by the existing highlighting tests.
