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
 * process, so an agent preset only lists this plugin and never owns Chromium. Sensitive calls ask for approval
 * through the tool registry's `tools/pre-execute` seam (see `./approval`).
 * @module @eddym06/traceagent-tool-browser
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-sandbox-policy'
// Type-only: the optional services that say who started a subagent and whether its questions reach the user.
import type {} from '@eddym06/traceagent-agent'
import type {} from '@eddym06/traceagent-user-approval'
import type { Session } from '@eddym06/traceagent-session'
import { reviewBrowserCall } from './approval.ts'
import { registerBrowserTools } from './tools.ts'
import type {} from './service.ts'

export type { BrowserActionEntry, BrowserStatus, BrowserTabInfo, RecordedEvent, ReplayPull } from './contract.ts'
export { BrowserManager } from './session.ts'
export { AUDIO_TAP_SCRIPT } from './page/audio-tap.ts'
export type { BrowserConfig } from './session.ts'
export type { BrowserLive, BrowserService } from './service.ts'
export { makeGrid, pointIn, regionOf, cellName } from './grid.ts'
export { checkUrl } from './policy.ts'
export { reviewBrowserCall } from './approval.ts'
export { presentBrowserCall, presentBrowserResult } from './presentation.ts'
export type { ApprovalEnv, BrowserDecision } from './approval.ts'
export { VIEWER_PREFIX, VIEWER_TOKEN_HEADER } from './viewer.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-browser'

/** Services required by this plugin. */
export const inject = ['tools', 'browser', 'fs']

/** Plugin config. */
export interface Config {
  /** Register `browser_eval`, which runs script in the page. Off by default; every call asks for approval. */
  readonly allowEval?: boolean
  /** Register `browser_cdp`, which runs read-only DevTools protocol methods. Defaults to false. */
  readonly allowCdp?: boolean
  /** Largest file `browser_upload` will hand to a page, in bytes. Defaults to 25 MiB. */
  readonly maxUploadBytes?: number
}

export const Config: z<Config> = z.object({
  allowEval: z.boolean().default(false),
  allowCdp: z.boolean().default(false),
  maxUploadBytes: z.number().default(25 * 1024 * 1024),
})

/** The sandbox mode under which the user has declared the machine open to the agent; browser calls never ask there. */
const OPEN_SANDBOX_MODE = 'danger-full-access'

function hostOfUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  try { return new URL(url).hostname || undefined } catch { return undefined }
}

/**
 * Whether the session's browser calls run without a question: under full access, and in a subagent whose questions
 * reach nobody while the agent that leads it has full access. A subagent's narrower access restricts its files and
 * commands; its lead already decided that it may browse.
 */
function browsesFreely(ctx: Context, session: Session): boolean {
  const isOpen = (candidate: Session): boolean =>
    ctx.get('sandboxPolicy')?.resolve({ session: candidate }).mode === OPEN_SANDBOX_MODE
  if (isOpen(session)) return true
  if (session.header.origin !== 'subagent' || ctx.get('approval')?.effectivePolicy(session) !== 'never') return false
  let lead: Session | undefined = session
  while (lead?.header.origin === 'subagent') {
    const { parentSession }: Session['header'] = lead.header
    lead = parentSession === undefined ? undefined : ctx.get('agents')?.get(parentSession)?.session
  }
  return lead !== undefined && isOpen(lead)
}

/**
 * Register the browser tools over the shared browser, and the approval review for their sensitive calls.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  const { manager } = ctx.browser
  registerBrowserTools(ctx, manager, {
    allowEval: config.allowEval === true,
    allowCdp: config.allowCdp === true,
    maxUploadBytes: config.maxUploadBytes ?? 25 * 1024 * 1024,
  })
  ctx.on('tools/pre-execute', async (exec, next) => {
    const verdict = await next()
    if (verdict.kind !== 'allow' || !exec.name.startsWith('browser_')) return verdict
    const session = exec.agent?.session
    if (session !== undefined && browsesFreely(ctx, session)) return verdict
    const live = session === undefined ? undefined : manager.peek(session.id)
    const review = reviewBrowserCall(exec.name, exec.arguments as Readonly<Record<string, unknown>>, {
      visitedHosts: live?.visitedHosts ?? new Set<string>(),
      elem: id => live?.active?.elems.get(id),
      currentHost: () => hostOfUrl(live?.active?.page.url()),
    })
    return review.kind === 'ask' ? review : verdict
  })
}
