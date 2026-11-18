# Agent Note: Handing the browser to the user, and a closed CDP surface

Status: implemented

## Problem

Two gaps remained after the page became diagnosable.

The user could already take the browser: clicking in the viewer forwards clicks, scrolls, typing and keys into the same page the agent drives, the agent's calls wait while a 20-second hold is live, and the interaction appears in the viewer timeline. But the agent returned blind. It knew its own action history, not that the human had navigated, filled a field or submitted a form, so its next observation could contradict a plan it had built a minute earlier. And the human's work left no trace in the tool result at all.

The remaining diagnostic questions — computed styles, the protocol's own performance counters, a response body the page already discarded — had no answer inside the three observation tools, and the alternative was a full DevTools MCP server with its own navigation path outside this package's policy.

## Decision

**The next tool result reports what the user did.** Every forwarded interaction is recorded with its kind, the described action, and the address it landed on. The first Tool call after the hold lapses drains that record and appends it to the result: the runs (consecutive interactions of one kind, merged: typing counts characters, repeated clicks count at one point, presses list keys), the page the user left behind, and the instruction to read the page again before acting on the earlier observation. The report is capped at five runs plus a count of older ones, so a long human session cannot flood the context.

**`browser_cdp` is a closed surface, not an escape hatch.** The tool exists only when the plugin config sets `allowCdp`, which defaults to false. It accepts an exact allowlist of read-only methods — `Performance.getMetrics` and its enable/disable pair, DOM reads, computed and matched styles, response-body and request-post-data reads, and `Page.getLayoutMetrics` — and refuses anything else with a message naming the method and pointing at `browser_console`, `browser_network` and `browser_perf`. Every call asks for approval through the same `tools/pre-execute` review as `browser_eval`, and the result is wrapped as untrusted page data and clipped like an evaluated expression.

## Alternatives considered

**Let the agent poll a human-activity log through its own tool.** Rejected: it adds a tool the model must remember to call, and the failure mode of forgetting is exactly the stale observation this change exists to prevent. Attaching the report to the next result makes it unavoidable.

**Report every interaction verbatim.** Rejected: typing produces one entry per keystroke, and the block would compete with the page listing for attention. Merging runs and capping them keeps the report readable while preserving what changed.

**Allow the whole protocol behind approval.** Rejected: approval is a per-call human decision, and `Page.navigate`, `Runtime.evaluate` and storage writes already have governed paths; a general protocol door would route around them. A closed list keeps "what can this tool do" answerable by reading one set.

**Register the tool always and refuse at execution.** Rejected: an advertised tool that always refuses burns a schema slot on every request and invites calls that cannot succeed. Config decides visibility, as it already does for `browser_eval`.

## Known limits

The report is a summary, not a replay: it names kinds and points, not the elements the user actually hit, so the agent still relies on reading the page. It is dropped on the error path until a call succeeds, and it says nothing about the user's intent. `browser_cdp` cannot see anything outside its list, cannot mutate the page, and returns protocol JSON the model must interpret. Approvals still pause each call, so a long series of protocol calls is slow by design.

## Consequences

The agent now resumes from the user's state with one sentence of context instead of guessing, and the user no longer has to narrate what they did. The tool view gains one definition only where `allowCdp` is set, so the default deployment is unchanged; where it is set, the prompt prefix shifts once. `browser_cdp` adds a config field to the generated configuration catalog and a row to the tool catalog, both regenerated in this change. Unit specs cover the run merging, the cap and the method allowlist; two real-Chromium cases forward a click and typing and assert the next result reports them, and run an allowlisted protocol method beside a refused one.
