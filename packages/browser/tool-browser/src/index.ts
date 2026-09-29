/**
 * Agentic browser tools for TraceAgent.
 *
 * What makes them cheap and reliable for a model:
 * - a distilled, indexed page view (DOM plus accessibility semantics, hidden and
 *   covered elements removed, stable numbers across re-renders);
 * - actions answer with what changed, not the whole page;
 * - Set-of-Marks screenshots and a lettered grid give vision models exact
 *   handles, with region zoom for coarse-to-fine reading;
 * - rrweb records the session as a DOM stream so the app can mirror the live page
 *   and replay it without video.
 *
 * This plugin registers the `browser_*` tools over the `ctx.browser` service that `./service` mounts once per
 * process, so an agent preset only lists this plugin and never owns Chromium.
 * @module @eddym06/traceagent-tool-browser
 */

import type { Context } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-tools'
import { registerBrowserTools } from './tools.ts'
import type {} from './service.ts'

export type { BrowserActionEntry, BrowserStatus, BrowserTabInfo, RecordedEvent, ReplayPull } from './contract.ts'
export { BrowserManager } from './session.ts'
export type { BrowserConfig } from './session.ts'
export type { BrowserLive, BrowserService } from './service.ts'
export { makeGrid, pointIn, regionOf, cellName } from './grid.ts'
export { checkUrl } from './policy.ts'
export { VIEWER_PREFIX } from './viewer.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-browser'

/** Services required by this plugin. */
export const inject = ['tools', 'browser']

/**
 * Register the browser tools over the shared browser.
 * @param ctx - plugin context.
 */
export function apply(ctx: Context): void {
  registerBrowserTools(ctx, ctx.browser.manager)
}
