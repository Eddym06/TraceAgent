# Agent Note: Desktop unloads the page of a minimized window

Status: implemented

## Problem

With a 74-turn Session open and its older turns loaded, Desktop 0.2.1 uses about 1.5 GB of working set on Windows, of which the renderer holds 640–750 MB. Minimizing the window lowers the total to about 1.15 GB within 25 seconds: Chromium drops its caches and collects garbage by itself, but the document stays.

## Decision

After one minute minimized, the main window navigates to a local page that shows a picture of the application. Restoring the window lays the same picture over it in a `WebContentsView`, loads the application under it, and fades the picture out. The measured total while minimized falls from about 1150 MB to about 810 MB with that Session.

The page is unloaded only when a reload shows the same thing. The shell runs one check in the page, which reads `data-ta-working` (`ui-jobs`), `data-sidebar-changed` (`ui-layout`), and `data-composer-attachments` (`ui-conversation`), plus the composer text, open dialogs, the right panel, and the transcript position. The shell also asks the Host whether an Agent is running, before unloading and every 30 seconds afterwards.

## Alternatives considered

**Force a garbage collection or simulate memory pressure on minimize.** Measured and rejected: after 25 seconds both end within 15 MB of an untouched window.

**Disable GPU acceleration.** Rejected: it saves about 200 MB of private memory, but moves drawing to the CPU.

**Close the renderer process.** Rejected: the window would need another document to show on restore, and a page with one picture already costs only about 25 MB of private memory.

## Consequences

A restored window takes about a second before it accepts typing. A turn that starts and ends within one 30-second interval while the page is unloaded plays no sound. Closing the older turns a user had loaded is not visible, because the page only unloads at the end of the transcript.
