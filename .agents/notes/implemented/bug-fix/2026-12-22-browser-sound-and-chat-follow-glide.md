# Agent Note: browser sound plays on the host, and the chat follow scroll glides

Status: implemented

## Problem

The agent browser had a sound button but never made a sound: Playwright adds `--mute-audio` to a headless browser. While a reply streamed into the chat, the pinned transcript moved up by one or two lines in a single frame each time the text wrapped.

## Decision

- `tool-browser` drops `--mute-audio` with `ignoreDefaultArgs`, so pages sound on the speakers of the machine that runs the browser.
- The audio tap routes each live context's nodes through its own output gain. The viewer's sound button closes that gain; the recording input sits before it, so the agent keeps hearing the page.
- `ui-chat` writes the follow scroll position at once, as before, and eases only the painted message column into it (`follow-glide.ts`), so follow ownership still reads final geometry. Moves above 96 px and reduced motion stay immediate.

## Alternatives considered

**Stream the browser's audio to the viewer.** Deferred: it needs live capture and transport, and is the only way a paired phone would hear a page.

**Animate the scroll position itself.** Rejected: the intermediate positions would interact with the reader-versus-program scroll ledger that decides follow ownership.

## Consequences

A page can now be heard by the person at the host without a further step. Audio inside embedded frames is not silenced by the viewer's button.
