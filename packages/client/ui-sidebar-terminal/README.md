---
description: "The Terminal and Task output tabs of the right Sidebar: the user's own full-access shell in the workspace, and a live, stoppable view of what a background task prints, for users and maintainers of the web client."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-sidebar-terminal

## Summary

Use `ui-sidebar-terminal` to work in the workspace yourself and to watch the background tasks the agent started. It registers two tab types in the right Sidebar. **Terminal** is a real terminal emulator (xterm.js) over your own shell, started in the session's workspace with full access and no sandbox, because it is your shell and not the agent's. **Task output** shows everything one background task has printed, refreshed every second while it runs, with a Stop button. Both open from the header's Overview menu: Terminal is a row of its own, and every Background Tasks row opens Task output for that task.

## Table of Contents

- [What it registers](#what-it-registers)
- [The terminal](#the-terminal)
- [Task output](#task-output)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

The client plugin injects `slots`, `locale`, `sidebarRight`, `sidebarRightTabs`, `remote`, `remote.session`, and `theme`. It registers the `terminal` and `job-output` tab types, both bodies, English and Spanish dictionaries, and the Terminal row of the Overview menu (`sidebar.right.overview.nav`). The host half is empty: the shells and the job reads live in the Session Controller's `terminal*` and `job*` Remote methods.

<a id="the-terminal"></a>
## The terminal

Opening the tab asks the Host for a shell in the session's workspace, named after the tab record, and streams its output into the emulator; keystrokes and the pane size go back. The Host keeps the shell alive after the tab, the page, or the connection goes away and replays a bounded scrollback to whoever attaches next, so a reload reconnects to the same shell. Closing the tab closes the shell and every process in it. The shell is PowerShell on Windows and your login shell elsewhere. Up to eight shells per session.

The tab is not covered by the Sandbox switch: it runs with your own permissions, like a terminal you opened yourself. Anyone who can reach the web server with its token can open one, which is why the server binds to the loopback interface by default.

<a id="task-output"></a>
## Task output

The tab reads one background task through `session.jobOutput`, which returns everything the task has printed without moving the cursor the model reads with `job_output`; watching a task never starves the agent that is also collecting it. While the task is live the tab asks again every second, then once more after it settles. Stop calls `session.jobKill`, the same request the model's `job_kill` makes. Output is kept up to a configurable bound (`outputRetentionChars` of the job registry); older output is dropped and the tab says how much.

<a id="model-experience"></a>
## Model Experience

None, as this package draws client views and registers nothing model-facing. A task stopped from the tab reaches the model the way any killed task does: through its completion notice.

#### KV Cache effect

None; the tabs call Host Remote methods and assemble no model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>
- **One shell per Terminal tab, and the tab is a page.** The Sidebar allows one page per kind in a pane, so a second shell needs a second pane or a floating panel.
- **No transcript of the shell.** The scrollback is a bounded replay, not durable; it does not survive a Host restart, and the shell itself dies with the Host.
- **Task output polls.** A live task is read once a second rather than pushed; a very chatty task shows up to a second late.
- **The emulator stylesheet is vendored** from `@xterm/xterm` (`src/client/xterm.css`) because the client bundler resolves inlined stylesheets beside their importer; re-copy it when the dependency is upgraded.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

**Runtime invariant:** No companion is published. Each body owns one emulator or one reading and the Host owns the process or the job, so there is no second observation of either to compare.
