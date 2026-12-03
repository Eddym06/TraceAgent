# Agent Note: Desktop forwards the agent browser viewer routes

Status: implemented

## Problem

The Browser panel of the Electron application showed no page. Its frame loads `/_ta/browser/s/<session>/viewer`, and `tool-browser` registers that prefix on the host's web server. The Desktop host answered only `/api/`, the remote stream path and `/plugins/` itself and treated every other path as a file of the Web build, falling back to `index.html`. The frame therefore loaded the application inside itself, and its module scripts failed with the `text/html` MIME type.

## Decision

The Desktop host forwards paths under `/_ta/browser` to its own loopback web server, which the Desktop composition already runs on an OS-assigned port. Method, path, query, body, abort signal and streamed response body pass through. The `Origin` header is rewritten to the loopback origin only when it is the application's own `traceagent-app://app`, so the routes' same-origin check accepts the panel and still refuses other sites. The response is requested uncompressed because `fetch` would decode a compressed body and leave its `content-encoding` header in place.

## Alternatives considered

**Dispatch every unknown path to the web server.** Rejected: the Desktop host serves the Web build itself and exposes only named routes to the renderer.

**Export the viewer handler from `ctx.browser` and adapt Fetch requests to Node request objects.** Rejected: the adapter would reimplement the request and response behavior the running web server already has.

## Consequences

Another web server route that the Desktop renderer needs must be added to the forwarding list. `apps/desktop/tests/host-browser-routes.spec.ts` covers the path match, the response pass-through and the origin rewrite.
