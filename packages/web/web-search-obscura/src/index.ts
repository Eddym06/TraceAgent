/**
 * Always-on web search for `ctx.web`, backed by a managed Obscura headless engine.
 * Loading the plugin starts `obscura serve` on loopback in the background (downloading the
 * SHA-256-pinned release on first use) and keeps it alive until the plugin is disposed. No
 * API key is involved.
 * @module @eddym06/traceagent-web-search-obscura
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import type {} from '@eddym06/traceagent-web'
import { ObscuraFetchProvider, ObscuraSearchProvider, ObscuraWeb } from './provider.ts'
import type { EngineId } from './parse.ts'
import { ObscuraSupervisor } from './supervisor.ts'
import type { SupervisorStatus } from './supervisor.ts'

export { OBSCURA_RELEASE, OBSCURA_VERSION, ensureObscura } from './install.ts'
export type { ReleaseSpec } from './install.ts'
export { PARSERS, parseBing, parseDuckDuckGoHtml, parseDuckDuckGoLite, resolveResultUrl, searchUrl } from './parse.ts'
export type { EngineId, ParsedPage } from './parse.ts'
export { assertPublicPageUrl, isPublicAddress, parsePageUrl } from './policy.ts'
export { OBSCURA_PROVIDER_ID, ObscuraFetchProvider, ObscuraSearchProvider, ObscuraWeb } from './provider.ts'
export { ObscuraSupervisor, killTree } from './supervisor.ts'
export type { SupervisorState, SupervisorStatus } from './supervisor.ts'
export { visitPage } from './cdp.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-obscura'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Plugin config; every field is optional and defaulted. */
export interface Config {
  /** Use this Obscura executable instead of the pinned download under `~/.ta/bin/obscura/<version>/`. */
  executablePath?: string
  /** Download the pinned release when it is missing. Default true. */
  autoDownload?: boolean
  /** Run `obscura serve --stealth` (consistent browser fingerprint). Default false. */
  stealth?: boolean
  /** Search engines to try in order: duckduckgo, duckduckgo-lite, bing. */
  engines?: string[]
  /** How long a search waits for the engine to become ready, in milliseconds. Default 30000. */
  readyTimeoutMs?: number
  /** Time budget for one search-engine page, in milliseconds. Default 20000. */
  pageTimeoutMs?: number
  /** Also register an Obscura-backed fetch provider (JS-rendered text). Default false: web-fetch-http stays the fetcher. */
  registerFetch?: boolean
}

export const Config: z<Config> = z.object({
  executablePath: z.string(),
  autoDownload: z.boolean().default(true),
  stealth: z.boolean().default(false),
  engines: z.array(z.string()).default(['duckduckgo', 'duckduckgo-lite', 'bing']),
  readyTimeoutMs: z.number().step(1).min(1000).default(30_000),
  pageTimeoutMs: z.number().step(1).min(1000).default(20_000),
  registerFetch: z.boolean().default(false),
})

const KNOWN_ENGINES = new Set<string>(['duckduckgo', 'duckduckgo-lite', 'bing'])

let current: ObscuraSupervisor | undefined

/**
 * Status of the engine started by the most recently applied plugin, for status surfaces.
 * @returns the supervisor's current status.
 */
export function obscuraStatus(): SupervisorStatus | undefined {
  return current?.status()
}

/** Register the Obscura search provider and start the engine in the background. */
export function apply(ctx: Context, config: Config): void {
  const engines = (config.engines ?? ['duckduckgo', 'duckduckgo-lite', 'bing']).filter((id): id is EngineId => KNOWN_ENGINES.has(id))
  const supervisor = new ObscuraSupervisor({
    home: taHomePath(),
    ...config.executablePath === undefined || config.executablePath.length === 0 ? {} : { configuredPath: config.executablePath },
    autoDownload: config.autoDownload ?? true,
    ...config.stealth === true ? { extraArgs: ['--stealth'] } : {},
  })
  const web = new ObscuraWeb({
    source: supervisor,
    engines: engines.length > 0 ? engines : ['duckduckgo', 'duckduckgo-lite', 'bing'],
    readyTimeoutMs: config.readyTimeoutMs ?? 30_000,
    pageTimeoutMs: config.pageTimeoutMs ?? 20_000,
  })
  ctx.web.registerSearchProvider(new ObscuraSearchProvider(web))
  if (config.registerFetch === true) ctx.web.registerFetchProvider(new ObscuraFetchProvider(web))
  ctx.effect(function* () {
    current = supervisor
    // Deferred so plugin start-up is never held by a download or a process launch.
    setImmediate(() => { supervisor.start() })
    yield () => {
      if (current === supervisor) current = undefined
      return supervisor.dispose()
    }
  }, 'web-search-obscura.engine()')
}
