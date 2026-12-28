# Agent Note: A browser subagent with a browser of its own

Status: implemented

## Problem

Testing a page fills the lead agent's context with page listings and screenshots that stay billed until compaction. The lead could already start a subagent for it, but three things got in the way: with "Keep browser logins" on, a second session could not open a browser while another held the profile; a read-only subagent could not send a form, because its questions are rejected; and the user had to find the subagent's chat and open its Browser tab by hand.

## Decision

- `subagent_browser` is another instance of the delegation tool, like [`subagent_review`](2026-12-28-review-subagent-and-stricter-finish-gate.md): read-only until the lead widens it, continuable, with a tester persona and a report format that keeps listings out of the lead's context. The lead keeps the `browser_*` tools for a quick look and for checking a fix.
- Each subagent uses its own browser session, keyed by its session id, and the Browser tab stays bound to a chat. Changing chats therefore changes the browser on show; no view mixes several.
- A subagent's questions about browsing follow the access of the agent at the top of its chain when they would otherwise reach nobody. The sandbox mode narrows files and commands, and the lead that decided to have a page tested has already decided about its forms. A subagent whose policy is `ask` (Manual mode) asks the user.
- One session holds the persistent profile, because Chromium allows one process per profile. Any other session starts from a copy of its cookies and storage and saves nothing.
- A subagent's browser closes two minutes after it stops working. A continuable subagent leaves memory right after each report, so closing at that moment would lose the page and its login before the lead can ask for more.
- The header notice polls a list of open browsers every two seconds, only while a subagent works. A push channel would need a session event or a control frame for a state that matters only while someone looks.
- A subagent's look at the project's page also verifies what its lead changed before it. Otherwise the finish gate would make the lead repeat the look in its own context.
- Reading a closed browser's recording from disk deleted it first, because a line of the reopen path had been copied into the read. The line is gone and a test reads the recording twice.

## Alternatives considered

- **Taking the `browser_*` tools from the lead.** Rejected: the lead verifies what a subagent fixed, and one look costs less than a delegation.
- **Starting the browser subagent with the lead's access.** Rejected: the user asked that it fix only with permission, and the sandbox enforces that where a prompt does not.
- **Never asking about forms on local pages.** Rejected: it would change what a top-level agent asks in every mode.
- **Sharing the lead's browser context.** Rejected: both would move the same tabs, and the lead's tab would jump while the user watches it.

## Consequences

Each browsing subagent costs memory for its own pages, and a second Chromium process while the profile is held. A login made in a copy is lost when that browser closes. The recorded web prompts under `snapshots/web` need a refresh on a POSIX host.
