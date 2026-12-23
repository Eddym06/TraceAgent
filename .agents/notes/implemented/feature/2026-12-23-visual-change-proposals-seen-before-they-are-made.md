# Agent Note: Visual change proposals, seen before they are made

Status: implemented

## Problem

A user who asks for a visual change has to imagine it, let the agent make it, and then ask for it to be undone when it looks wrong. The [design](../../../../DISENO-VISTA-DE-PROPUESTAS.md) sets the goal: choose in under a minute, and get exactly what was shown. This note records the first version, still pictures of Before and After with Apply.

## Decision

`preview_change` hands edits to `ctx.changeProposals` instead of making them. The service runs the current and the changed version in two copies of the project, captures one page of both on two screens, stops everything, and offers the comparison in a tab of the right Sidebar.

### The two risks of the design

**Two copies of a real project at the same time.** Linking the whole `node_modules` folder fails: Vite refuses to serve fonts that resolve outside its root, and Next.js with Turbopack answers 500. A real folder tree whose files are hard links, as pnpm installs packages, works for both. In a trial on Linux, a Vite and React app and a Next.js 16 app each ran twice at once and showed their own version, with the project untouched; 10,933 files were linked in about half a second. Next.js writes files into its folder when it starts, so the current version has to run in a copy as well. `tests/vite-project.spec.ts` repeats this with a real Vite project on every system the specs run on, Windows included.

**Applying exactly the shown change.** "Merge branch" merges three ways: when the project changed elsewhere in a file, the result is a text nobody has seen. Proposals therefore do not use it. The service keeps the full text of every file before and after, and writes the second only over the first.

### What holds

- The project does not change before Apply; a spec compares it after every outcome.
- Apply writes the compared text or nothing. A file that holds anything else makes the proposal `stale`; a failed write puts the others back.
- The servers stop before the proposal is offered, when it is cancelled, when the session or the app closes, and when the comparison fails. Copies left by a crashed process are removed at the next start.
- Every transition is in the session log, as an ignorable event.

### Choices a user notices

- The agent asks once per conversation whether to show changes first, because it costs tokens. It does not ask again.
- `.env` files stay out unless the user allows them each time, because the app would then work on real data.
- Apply does not wake the agent. The user decided; a notice waits for the agent's next step.
- The tab opens by itself once, when the comparison the user is waiting for is ready.
- Applying one version of a change discards the other versions of it.

## Consequences

- A comparison costs two short runs of the app and, on a large project, the time to link its packages.
- A page behind a login, a hover, or an animation cannot be judged from the pictures. The user can still read the exact changes.
- The agent browser takes pictures for two callers, so the capture lives in `tool-browser` and closes its own window.

## Alternatives considered

**Keep both servers running and show the live app.** This is the second version of the design. It needs a frame over a local address inside the Web client and the tunnel, and servers that live as long as the user thinks. Pictures answer the question "do I like it" and keep the rule that no server outlives its proposal simple.

**Capture the user's running app as Before.** It saves one copy. The user may be on another page or signed in, and the two pictures would differ in more than the change.

**Let the agent look at the pictures.** Not every model reads images, and each one costs tokens. It gets the share of the page that changed, the page's title and first words, and new errors.

**Block the agent until the user decides.** A user may come back the next day. The call ends when the comparison is ready, and the decision arrives as a notice.
