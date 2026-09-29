/**
 * Agentic browser for TraceAgent.
 *
 * What makes it cheap and reliable for a model:
 * - a distilled, indexed page view (DOM plus accessibility semantics, hidden and
 *   covered elements removed, stable numbers across re-renders);
 * - actions answer with what changed, not the whole page;
 * - Set-of-Marks screenshots and a lettered grid give vision models exact
 *   handles, with region zoom for coarse-to-fine reading;
 * - rrweb records the session as a DOM stream so the app can mirror the live page
 *   and replay it without video.
 * @module @eddym06/traceagent-tool-browser
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { dshHomePath } from '@eddym06/traceagent-home-paths'
import type {} from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-host-webserver'
import { BrowserManager } from './session.ts'
import type { BrowserConfig } from './session.ts'
import { registerBrowserTools } from './tools.ts'
import { VIEWER_PREFIX, createViewerHandler } from './viewer.ts'
import type { BrowserActionEntry, BrowserStatus, ReplayPull } from './contract.ts'

export type { BrowserActionEntry, BrowserStatus, BrowserTabInfo, RecordedEvent, ReplayPull } from './contract.ts'
export { BrowserManager } from './session.ts'
export type { BrowserConfig } from './session.ts'
export { makeGrid, pointIn, regionOf, cellName } from './grid.ts'
export { checkUrl } from './policy.ts'
export { VIEWER_PREFIX } from './viewer.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-browser'

/** Services required by this plugin. */
export const inject = ['tools']

/** Plugin config; every field is optional. */
export interface Config {
  readonly headless?: boolean
  readonly executablePath?: string
  readonly viewportWidth?: number
  readonly viewportHeight?: number
  readonly idleMinutes?: number
  readonly paceMs?: number
  readonly maskAllInputs?: boolean
  readonly allowedHosts?: string[]
  readonly blockedHosts?: string[]
  readonly allowFileUrls?: boolean
  readonly recordToDisk?: boolean
}

export const Config: z<Config> = z.object({
  headless: z.boolean(),
  executablePath: z.string(),
  viewportWidth: z.number(),
  viewportHeight: z.number(),
  idleMinutes: z.number(),
  paceMs: z.number(),
  maskAllInputs: z.boolean(),
  allowedHosts: z.array(z.string()),
  blockedHosts: z.array(z.string()),
  allowFileUrls: z.boolean(),
  recordToDisk: z.boolean(),
})

/** The live surface the app's Browser tab reads. */
export interface BrowserLive {
  /** Current tabs, viewport and recent actions of one agent session. */
  status(sessionId: string): BrowserStatus
  /** Long-poll the rrweb stream of a tab (the active one when `tabId` is omitted). */
  pull(sessionId: string, tabId: string | undefined, since: number, waitMs: number, signal?: AbortSignal): Promise<ReplayPull>
  /** Every action recorded for the session, oldest first. */
  actions(sessionId: string): readonly BrowserActionEntry[]
}

declare module '@eddym06/cordis' {
  interface Context {
    /** The shared agent browser; the app's live view reads it through {@link BrowserLive}. */
    browserLive: BrowserLive
  }
}

/**
 * Register the browser tools and the live-view surface.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  const settings: BrowserConfig = {
    ...config.headless === undefined ? {} : { headless: config.headless },
    ...config.executablePath === undefined ? {} : { executablePath: config.executablePath },
    ...config.viewportWidth !== undefined && config.viewportHeight !== undefined
      ? { viewport: { width: config.viewportWidth, height: config.viewportHeight } }
      : {},
    ...config.idleMinutes === undefined ? {} : { idleMs: config.idleMinutes * 60_000 },
    ...config.paceMs === undefined ? {} : { paceMs: config.paceMs },
    ...config.maskAllInputs === undefined ? {} : { maskAllInputs: config.maskAllInputs },
    ...config.allowedHosts === undefined ? {} : { allowedHosts: config.allowedHosts },
    ...config.blockedHosts === undefined ? {} : { blockedHosts: config.blockedHosts },
    ...config.allowFileUrls === undefined ? {} : { allowFileUrls: config.allowFileUrls },
    ...config.recordToDisk === false ? {} : { dataDir: dshHomePath('browser') },
  }
  const manager = new BrowserManager(settings)
  registerBrowserTools(ctx, manager)

  const empty: BrowserStatus = {
    open: false,
    activeTabId: undefined,
    tabs: [],
    actions: [],
    viewport: { width: settings.viewport?.width ?? 1280, height: settings.viewport?.height ?? 800 },
  }
  const live: BrowserLive = {
    status: sessionId => manager.peek(sessionId)?.status() ?? empty,
    actions: sessionId => manager.peek(sessionId)?.actions ?? [],
    async pull(sessionId, tabId, since, waitMs, signal) {
      const session = manager.peek(sessionId)
      const tab = tabId === undefined ? session?.active : session?.tabs.get(tabId)
      if (tab === undefined) return { tabId: tabId ?? '', events: [], next: 0, reset: false }
      return await tab.log.pull(since, waitMs, signal)
    },
  }
  ctx.provide('browserLive', live)
  ctx.inject(['webServer'], (inner) => {
    inner.effect(() => inner.webServer.register({
      kind: 'prefix',
      path: VIEWER_PREFIX,
      handler: createViewerHandler(manager),
    }), 'tool-browser: live view routes')
  })
  ctx.effect(() => () => { void manager.dispose() }, 'tool-browser: shut down the browser')
}
