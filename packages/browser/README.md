---
description: "The browser package group: the model-facing browser_* tools, the shared Chromium service behind them, and the live view of the agent's page."
kind: "package-group"
---

# browser/ — agent browser

## Summary

The browser group lets a model drive a real Chromium page: it opens sites, reads each page as a numbered list of actionable elements, acts on those numbers, and sees only what changed. The app mirrors the page live so the user can watch or take over. The group has one package; this page maps it, and the package README owns the details.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

| Package | Role |
|---|---|
| [`tool-browser`](tool-browser/README.md) | Provides the browser_* tools, the shared Chromium service behind them, and the rrweb live view the app mirrors |

<a id="related-documentation"></a>
## Related documentation

- [Tools subsystem](../../docs/subsystems/tools.md) — how tool plugins such as browser_* register with `ctx.tools`.
- [Tool catalog](../../docs/tool-catalog.md) — the browser_* tool schemas the model receives.

<a id="dev-note"></a>
## Dev Note

None.
