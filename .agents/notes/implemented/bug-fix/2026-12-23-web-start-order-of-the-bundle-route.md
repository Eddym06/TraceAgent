# Agent Note: the Web profile starts when its web server is ready first

Status: implemented

## Problem

`traceagent web` sometimes stopped at startup with `cannot get property "webServer" without inject`. Plugins of a profile load at the same time. When the web server finished before `client-modules` was constructed, `ClientModuleRegistry` registered its `/plugins` route on its own context, which declares only `loader`, and Cordis refused the read. When the web server finished later, the route went through `ctx.inject` and worked. The unit fixture hid the difference because it constructed the service on the root context, where Cordis allows every read.

## Decision

The route always registers inside `ctx.inject(['webServer'])`. Desktop, which composes no web server, still loads the plugin without the route.

## Alternatives considered

**Declare `webServer` in the static `inject`.** Rejected: Desktop has no web server, so the plugin would never load there.

**Order the two plugins in the profile.** Rejected: loading is concurrent by design, and the plugin supports both orders.

## Consequences

The route registers one microtask after construction. A unit case mounts the provider before and after the plugin; the first order failed on the earlier code.
