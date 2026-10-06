/**
 * Route failover for an exhausted account. When a model request fails because the provider reports no balance or
 * quota left, retrying the same route cannot help, so the request moves to the next configured route and is tried
 * again straight away. The move is remembered for a while, so the rest of the work does not hit the empty account on
 * every step; once the hold lapses the original route is tried again and a topped-up account simply works.
 *
 * @module @eddym06/traceagent-llm-retry/failover
 */

import type { Context } from '@eddym06/cordis'
import type { Agent, RequestErrorAction } from '@eddym06/traceagent-agent'
import { QUOTA_EXCEEDED_CODE } from '@eddym06/traceagent-llm'

/** One provider and model the work can move to. */
export interface FallbackRoute {
  /** Provider id registered with the LLM service, such as `openrouter`. */
  readonly provider: string
  /** Model id on that provider. */
  readonly model: string
}

/** How long the work stays on a fallback route before the original is tried again. */
export const FAILOVER_HOLD_MS = 15 * 60_000

interface Held {
  /** Routes already moved onto, in order; the last one is in use. */
  readonly used: number
  readonly until: number
}

/**
 * Listen for exhausted-account failures and reroute the agent's requests.
 * @param ctx - plugin context that owns the listeners.
 * @param routes - the routes to try, in order.
 * @param now - the clock, replaceable in tests.
 * @returns a disposer for both listeners.
 */
export function installFailover(ctx: Context, routes: readonly FallbackRoute[], now: () => number = Date.now): () => void {
  const held = new WeakMap<Agent, Held>()

  const disposeError = ctx.on('agent/request-error', async ({ agent, provider, failure }, next): Promise<RequestErrorAction> => {
    if (failure.code !== QUOTA_EXCEEDED_CODE) return next()
    const current = held.get(agent)
    const active = current !== undefined && current.until > now() ? current.used : 0
    const route = routes[active]
    if (route === undefined) return next()
    held.set(agent, { used: active + 1, until: now() + FAILOVER_HOLD_MS })
    ctx.logger.warn(
      `llm-retry: "${provider}" reports no balance or quota; moving to ${route.provider}/${route.model}`,
    )
    return { kind: 'retry' }
  })

  // Outermost, so it has the last word over the route the user selected.
  const disposeRequest = ctx.on('agent/request', async ({ agent }, next) => {
    const config = await next()
    const current = held.get(agent)
    if (current === undefined || current.until <= now()) return config
    const route = routes[current.used - 1]
    if (route === undefined) return config
    const { reasoningEffort: _effort, ...rest } = config
    return { ...rest, provider: route.provider, model: route.model }
  }, { prepend: true })

  return () => {
    disposeError()
    disposeRequest()
  }
}
