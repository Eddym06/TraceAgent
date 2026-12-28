/**
 * The shared agent browser service (`ctx.browser`): one {@link BrowserManager} per process, the live-view surface the
 * app's Browser tab reads, and the `/_ta/browser` viewer routes. Mount it once in the host composition; the
 * per-session `tool-browser` plugin only registers tools over it, so a preset switch never restarts Chromium.
 * @module @eddym06/traceagent-tool-browser/service
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { taHomePath } from '@eddym06/traceagent-home-paths'
// Type-only: merges the `agent/*` events that say when a subagent stops working.
import type {} from '@eddym06/traceagent-agent'
import type {} from '@eddym06/traceagent-host-webserver'
import type {} from '@eddym06/traceagent-settings'
import { BrowserManager } from './session.ts'
import type { BrowserConfig } from './session.ts'
export type { CaptureRequest, CaptureScreen, ImageDifference, PageCapture } from './capture.ts'
import { VIEWER_PREFIX, createViewerHandler } from './viewer.ts'
import type { BrowserActionEntry, BrowserStatus, ReplayPull } from './contract.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'browser'

/** Plugin config; every field is optional. */
export interface Config {
  readonly headless?: boolean
  readonly executablePath?: string
  readonly viewportWidth?: number
  readonly viewportHeight?: number
  readonly idleMinutes?: number
  /**
   * Minutes a subagent's browser stays open after the subagent stops working, so its lead can send it on from the
   * same page. Default 2; its last pages stay viewable afterwards.
   */
  readonly subagentIdleMinutes?: number
  /** How many closed sessions keep their last recording so the Browser tab can still show it. Default 8. */
  readonly endedSessionsKept?: number
  readonly paceMs?: number
  readonly maskAllInputs?: boolean
  readonly allowedHosts?: string[]
  readonly blockedHosts?: string[]
  readonly allowFileUrls?: boolean
  readonly recordToDisk?: boolean
  /**
   * Keep cookies and logins between sessions in `<TA home>/browser/profile`. One agent session holds it at a time;
   * the others start from a copy of its logins and save nothing.
   */
  readonly persistentProfile?: boolean
  /** Require this secret on every live-view request; the desktop app sets a fresh one per launch. */
  readonly viewerToken?: string
}

export const Config: z<Config> = z.object({
  headless: z.boolean(),
  executablePath: z.string(),
  viewportWidth: z.number(),
  viewportHeight: z.number(),
  idleMinutes: z.number(),
  subagentIdleMinutes: z.number().default(2),
  endedSessionsKept: z.number(),
  paceMs: z.number(),
  maskAllInputs: z.boolean(),
  allowedHosts: z.array(z.string()),
  blockedHosts: z.array(z.string()),
  allowFileUrls: z.boolean(),
  recordToDisk: z.boolean(),
  persistentProfile: z.boolean(),
  viewerToken: z.string(),
})

/** Durable settings namespace the Settings page writes this plugin's user-facing choices to. */
export const SETTINGS_NAMESPACE = 'browser'

/** The choices a user makes in Settings, over the plugin config's defaults. */
export interface BrowserSettings {
  /** Keep cookies and logins between sessions. Read each time a session opens its browser. */
  persistentProfile?: boolean
}

/** Schema of the browser plugin's settings. */
export const BrowserSettingsSchema: z<BrowserSettings> = z.object({
  persistentProfile: z.boolean(),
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

/** What `ctx.browser` provides to the tool plugin and to the app. */
export interface BrowserService {
  /** Owns Chromium and one session per agent session. */
  readonly manager: BrowserManager
  /** The read-only surface the Browser tab consumes. */
  readonly live: BrowserLive
}

declare module '@eddym06/cordis' {
  interface Context {
    /** The shared agent browser service. */
    browser: BrowserService
  }
}

/**
 * Close the browser of each subagent that stopped working, so finished children hold no memory. A subagent leaves the
 * registry as soon as it has reported and comes back when its lead writes to it, so leaving it only starts the wait.
 * @param ctx - plugin context; the listeners and timers end with it.
 * @param manager - the shared browser.
 * @param idleMs - how long a browser outlives its subagent's last turn.
 */
function closeSubagentBrowsers(ctx: Context, manager: BrowserManager, idleMs: number): void {
  const timers = new Map<string, NodeJS.Timeout>()
  const disarm = (id: string): void => {
    clearTimeout(timers.get(id))
    timers.delete(id)
  }
  const arm = (id: string): void => {
    disarm(id)
    timers.set(id, setTimeout(() => {
      // The user may be driving the page from the live view.
      if (manager.peek(id)?.userControl === true) { arm(id); return }
      timers.delete(id)
      void manager.closeSession(id)
    }, idleMs).unref())
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (agent.session.header.origin !== 'subagent') return
    if (status === 'idle' && manager.peek(agent.session.id) !== undefined) arm(agent.session.id)
    else disarm(agent.session.id)
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    if (agent.session.header.origin !== 'subagent') return
    if (manager.peek(agent.session.id) !== undefined) arm(agent.session.id)
  }, { global: true })
  ctx.effect(() => () => { for (const id of [...timers.keys()]) disarm(id) }, 'tool-browser: subagent browser timers')
}

/**
 * Start the shared browser and publish it as `ctx.browser`.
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
    ...config.endedSessionsKept === undefined ? {} : { endedSessionsKept: config.endedSessionsKept },
    ...config.paceMs === undefined ? {} : { paceMs: config.paceMs },
    ...config.maskAllInputs === undefined ? {} : { maskAllInputs: config.maskAllInputs },
    ...config.allowedHosts === undefined ? {} : { allowedHosts: config.allowedHosts },
    ...config.blockedHosts === undefined ? {} : { blockedHosts: config.blockedHosts },
    ...config.allowFileUrls === undefined ? {} : { allowFileUrls: config.allowFileUrls },
    ...config.recordToDisk === false ? {} : { dataDir: taHomePath('browser') },
  }
  // Whether to keep a login profile is a choice the user can change in Settings, so it is read as each session
  // opens its browser rather than fixed at boot. The plugin config only supplies the starting answer.
  let chosen: (() => boolean | undefined) | undefined
  Object.defineProperty(settings, 'profileDir', {
    enumerable: true,
    get: () => (chosen?.() ?? config.persistentProfile === true) ? taHomePath('browser', 'profile') : undefined,
  })
  const manager = new BrowserManager(settings)
  ctx.inject(['settings'], (inner) => {
    const scope = inner.settings.register(SETTINGS_NAMESPACE, BrowserSettingsSchema, {
      base: { persistentProfile: config.persistentProfile === true },
    })
    chosen = () => scope.get().persistentProfile
    inner.effect(() => () => { chosen = undefined }, 'tool-browser: settings')
  })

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
  ctx.provide('browser', { manager, live })
  closeSubagentBrowsers(ctx, manager, (config.subagentIdleMinutes as number) * 60_000)
  ctx.inject(['webServer'], (inner) => {
    inner.effect(() => inner.webServer.register({
      kind: 'prefix',
      path: VIEWER_PREFIX,
      handler: createViewerHandler(manager, config.viewerToken === undefined ? {} : { token: config.viewerToken }),
    }), 'tool-browser: live view routes')
  })
  ctx.effect(() => async () => { await manager.dispose() }, 'tool-browser: shut down the browser')
}
