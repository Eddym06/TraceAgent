/**
 * The `auto` search provider of `ctx.web`: a search is answered by the model
 * provider the session is using, with the key already configured for its
 * models; else by the external service the person chose; else by DeepSeek. One
 * engine can also be pinned. The model keeps calling the one `web_search` tool.
 *
 * @module @eddym06/traceagent-web-search-providers
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-agent'
import { credentialRef } from '@eddym06/traceagent-credentials'
import { launchEnvironmentOf } from '@eddym06/traceagent-launch-environment'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-settings'
import { WebError } from '@eddym06/traceagent-web'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '@eddym06/traceagent-web'
import { ExaSearchProvider } from '@eddym06/traceagent-web-search-exa'
import { PerplexitySearchProvider } from '@eddym06/traceagent-web-search-perplexity'
import { ENGINES, runEngine, type EngineId } from './engines.ts'

export { ENGINES, runEngine } from './engines.ts'
export type { Engine, EngineId } from './engines.ts'

/** Cordis plugin name. */
export const name = 'web-search-providers'
export const inject = ['web']

/** Provider id registered in the web seam. */
export const AUTO_PROVIDER_ID = 'auto'
/** Settings namespace of the engine choice. */
export const WEB_SEARCH_SETTINGS_NAMESPACE = 'web-search'

/** Credential references of the external services that have their own provider package. */
const EXTERNAL_KEYS = { exa: 'EXA_API_KEY', perplexity: 'PERPLEXITY_API_KEY' } as const

/** Model-provider routes whose own search this package can use. */
const ROUTE_ENGINES: Readonly<Record<string, EngineId | 'deepseek'>> = {
  'deepseek-official': 'deepseek', deepseek: 'deepseek',
  openai: 'openai', anthropic: 'anthropic', google: 'google', openrouter: 'openrouter', groq: 'groq', xai: 'xai',
  'qwen-token-plan': 'qwen', 'qwen-token-plan-cn': 'qwen', 'qwen-token-plan-individual': 'qwen',
}

/** The person's choice of search engine. */
export interface Config {
  /** `auto`, or the id of the one engine to use. */
  engine?: string
  /** External service used when the model provider cannot search: `brave`, `exa`, `perplexity`, or empty. */
  external?: string
}

export const Config: z<Config> = z.object({
  engine: z.string().default('auto'),
  external: z.string().default(''),
})

/** The model the current session is calling. */
interface Route {
  readonly provider: string
  readonly model: string
}

/** One way to answer a search. */
type Attempt = () => Promise<WebSearchResult>

/** The configured profile of a model route, when the pi-ai adapter has one. */
function routeProfile(ctx: Context, provider: string): { apiKeyEnv?: unknown; baseURL?: unknown } {
  const section = ctx.get('settings')?.describe().find(entry => String(entry.ns) === 'llm-pi-ai')?.value as
    { providers?: Record<string, { apiKeyEnv?: unknown; baseURL?: unknown }> } | undefined
  return section?.providers?.[provider] ?? {}
}

/** A stored or environment credential, read for each search so a new key needs no restart. */
async function key(ctx: Context, ref: string): Promise<string | undefined> {
  const credentials = ctx.get('credentials')
  const value = credentials === undefined
    ? launchEnvironmentOf(ctx).get(ref)?.value
    : (await credentials.resolve(credentialRef(ref)))?.value
  return value === undefined || value === '' ? undefined : value
}

/**
 * The credential for a model provider's search, or undefined when it has none.
 * A route that points at another host holds that host's key, which must not be
 * sent to the provider's own servers.
 */
async function nativeKey(ctx: Context, id: EngineId, route: Route | undefined): Promise<string | undefined> {
  const engine = ENGINES[id]
  if (route === undefined || ROUTE_ENGINES[route.provider] !== id) return key(ctx, engine.keyEnv)
  const profile = routeProfile(ctx, route.provider)
  if (typeof profile.baseURL === 'string' && profile.baseURL !== '') {
    const host = URL.canParse(profile.baseURL) ? new URL(profile.baseURL).hostname : ''
    if (host !== engine.host) return undefined
  }
  return key(ctx, typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv !== '' ? profile.apiKeyEnv : engine.keyEnv)
}

/** The attempt one engine id makes, or undefined when it has no key. */
async function attempt(
  ctx: Context,
  id: string,
  request: WebSearchRequest,
  route: Route | undefined,
  signal: AbortSignal | undefined,
): Promise<Attempt | undefined> {
  // DeepSeek and the local engine are providers of their own, with their own settings and checks.
  if (id === 'deepseek') return () => ctx.web.searchWith('deepseek-official', request, signal)
  if (id === 'local') return () => ctx.web.searchWith('obscura', request, signal)
  if (id === 'exa' || id === 'perplexity') {
    const apiKey = await key(ctx, EXTERNAL_KEYS[id])
    if (apiKey === undefined) return undefined
    const provider = id === 'exa'
      ? new ExaSearchProvider({ apiKey, baseURL: 'https://api.exa.ai', searchType: 'auto', highlightsPerResult: 3 })
      : new PerplexitySearchProvider({ apiKey, baseURL: 'https://api.perplexity.ai', model: 'sonar', maxTokens: 1024 })
    return () => provider.search(request, signal)
  }
  if (!Object.hasOwn(ENGINES, id)) return undefined
  const engineId = id as EngineId
  const apiKey = await nativeKey(ctx, engineId, route)
  if (apiKey === undefined) return undefined
  const engine = ENGINES[engineId]
  const own = engine.usesSessionModel === true && route !== undefined && ROUTE_ENGINES[route.provider] === engineId
  return () => runEngine(engineId, request.query, own ? route.model : engine.model ?? '', apiKey, signal)
}

/** Answers each search with the engine the person chose, or the first that works. */
export class AutoSearchProvider implements WebSearchProvider {
  readonly id = AUTO_PROVIDER_ID

  constructor(private readonly ctx: Context, private readonly choice: () => Config) {}

  available(): boolean {
    return true
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const config = this.choice()
    const header = this.ctx.get('agents')?.currentInitiator()?.session.requestHeader()?.config
    const route = header === undefined ? undefined : { provider: header.provider, model: header.model }
    const pinned = config.engine ?? 'auto'
    const ids = pinned !== 'auto'
      ? [pinned]
      : [...new Set([route === undefined ? '' : ROUTE_ENGINES[route.provider] ?? '', config.external ?? '', 'deepseek'])]
        .filter(id => id !== '')
    const failures: string[] = []
    for (const id of ids) {
      const run = await attempt(this.ctx, id, request, route, signal)
      if (run === undefined) {
        failures.push(`${id}: no key configured`)
        continue
      }
      try {
        return await run()
      } catch (error) {
        if (signal?.aborted === true || (error instanceof WebError && error.code === 'WEB_ABORTED')) throw error
        failures.push(`${id}: ${error instanceof Error ? error.message.split('\n')[0] as string : String(error)}`)
      }
    }
    throw new WebError(`no search engine answered (${failures.join('; ')})`, 'WEB_PROVIDER_ERROR')
  }
}

/**
 * Register the `auto` search provider and its settings section.
 * @param ctx - plugin context.
 * @param config - composition choice, overridden by the person's settings.
 */
export function apply(ctx: Context, config: Config): void {
  let current: () => Config = () => config
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, WEB_SEARCH_SETTINGS_NAMESPACE, Config, config, {
      setSource: (source) => { current = source },
      onChange: () => {},
    })
  })
  ctx.web.registerSearchProvider(new AutoSearchProvider(ctx, () => current()))
}
