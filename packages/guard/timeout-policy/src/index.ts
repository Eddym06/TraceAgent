/**
 * Cooperative tool-call timeout and per-turn limit guard. Preserves the
 * `tools/execute` `TOOL_TIMEOUT` deadline wrapper and adds opt-in per-turn
 * wall-clock, step-count, and USD budgets folded from `'guard/limits'`,
 * `'request/header'`, `'assistant/message'`, and turn lifecycle events.
 *
 * FIXME: settle the intended `@eddym06/traceagent-timeout-guard` rename before the
 * first tagged release — suggestion only, aligning the name with its `guard/`
 * home; decide at resolution time
 * ([regrouping Agent Note](../../../../.agents/notes/archived/architecture/2026-07-29-package-regrouping.md)).
 *
 * @module @eddym06/traceagent-tool-call-timeout-policy
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent } from '@eddym06/traceagent-agent'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-llm'
import type { Session, SessionEvent } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-settings'
import { deadline, timeoutOf } from '@eddym06/traceagent-timeout'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'

/** Per-turn metric enforced by the guard. */
export type TurnLimitMetric = 'minutes' | 'steps' | 'usd'

/** Threshold crossing stage recorded in `'guard/limit-event'`. */
export type TurnLimitStage = 'warn' | 'reached'

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * Non-blocking warning (`stage: 'warn'`) or hard limit crossing (`stage: 'reached'`)
     * recorded with `{ ignorable: true }` when an active per-turn budget crosses `warnAt` or 100%.
     */
    'guard/limit-event': {
      turn: number
      metric: TurnLimitMetric
      stage: TurnLimitStage
      current: number
      limit: number
      warnAt: number
    }
  }
}

/** USD per million tokens for one model route; omitted cache rates default to the input rate. */
export interface TurnLimitModelPrice {
  /** USD cost per million uncached input tokens. */
  inputPerMTok: number
  /** USD cost per million output tokens (inclusive of reasoning tokens). */
  outputPerMTok: number
  /** Optional USD cost per million cache-read input tokens. */
  cacheReadPerMTok?: number | undefined
  /** Optional USD cost per million cache-write input tokens. */
  cacheWritePerMTok?: number | undefined
}

/** Optional per-turn budget defaults configured for this plugin instance. */
export interface TurnLimitsConfig {
  /** Maximum elapsed wall-clock minutes for a single turn. */
  minutes?: number | undefined
  /** Maximum agent steps executed in a single turn. */
  steps?: number | undefined
  /** Maximum estimated USD spent within a single turn. */
  usd?: number | undefined
  /** Warning threshold fraction in `[0.5, 0.95]` (`0.8` by default). */
  warnAt?: number | undefined
}

/** Plugin configuration for `@eddym06/traceagent-tool-call-timeout-policy`. */
export interface Config {
  /** Default per-turn budgets applied until a session appends `'guard/limits'`. */
  defaultLimits?: TurnLimitsConfig | undefined
  /** Fallback USD pricing table (`provider/model` or `model`) when UI chat pricing is unset. */
  modelPricing?: Record<string, TurnLimitModelPrice> | undefined
}

const ModelPriceSchema = z.object({
  inputPerMTok: z.number().min(0).required(),
  outputPerMTok: z.number().min(0).required(),
  cacheReadPerMTok: z.number().min(0),
  cacheWritePerMTok: z.number().min(0),
}) as unknown as z<TurnLimitModelPrice>

const TurnLimitsConfigSchema = z.object({
  minutes: z.number().min(0.001),
  steps: z.number().min(1),
  usd: z.number().min(0.0001),
  warnAt: z.number().min(0.5).max(0.95),
}) as unknown as z<TurnLimitsConfig>

/** Validated configuration schema for `@eddym06/traceagent-tool-call-timeout-policy`. */
export const Config: z<Config> = (z.object({
  defaultLimits: TurnLimitsConfigSchema,
  modelPricing: z.dict(ModelPriceSchema),
}) as unknown as z<Config>).default({})

/**
 * The code owned by this plugin, used BOTH as the internal {@link deadline}
 * classification code AND as the structured error `code` on the replacement
 * tool result. Scoping {@link timeoutOf} to it keeps a nested outer deadline
 * (another `tools/execute` wrapper's timer that fired first) from being misread
 * as this plugin's own timeout — it reads as an ordinary upstream cancel.
 */
export const TOOL_TIMEOUT = 'TOOL_TIMEOUT'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'timeout-policy'

/** The tool registry service this plugin wraps (`tools/execute`) and reads (`get`). */
export const inject = ['tools']

interface NormalizedTurnLimits {
  readonly minutes?: number
  readonly steps?: number
  readonly usd?: number
  readonly warnAt: number
}

interface ActiveTurnTracker {
  readonly turn: number
  readonly startedAt: number
  costUsd: number
  readonly warned: Set<TurnLimitMetric>
  readonly reached: Set<TurnLimitMetric>
  warnTimer: ReturnType<typeof setTimeout> | undefined
  reachTimer: ReturnType<typeof setTimeout> | undefined
  agent: Agent | undefined
  /** Whether a delegated child was told that a limit is close. */
  told: boolean
}

interface SessionLimitState {
  limitsOverride: NormalizedTurnLimits | null | undefined
  route: { provider: string; model: string } | undefined
  active: ActiveTurnTracker | undefined
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined
}

function normalizeWarnAt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.5 && value <= 0.95
    ? value
    : 0.8
}

function normalizeLimits(raw: TurnLimitsConfig | undefined): NormalizedTurnLimits | undefined {
  if (raw === undefined) return undefined
  const minutes = positiveNumber(raw.minutes)
  const steps = positiveInteger(raw.steps)
  const usd = positiveNumber(raw.usd)
  if (minutes === undefined && steps === undefined && usd === undefined) return undefined
  return {
    ...(minutes === undefined ? {} : { minutes }),
    ...(steps === undefined ? {} : { steps }),
    ...(usd === undefined ? {} : { usd }),
    warnAt: normalizeWarnAt(raw.warnAt),
  }
}

function extractLimitsOverride(data: unknown): NormalizedTurnLimits | null | undefined {
  if (!isPlainRecord(data)) return undefined
  const parsed = normalizeLimits({
    minutes: positiveNumber(data.minutes),
    steps: positiveInteger(data.steps),
    usd: positiveNumber(data.usd),
    warnAt: typeof data.warnAt === 'number' ? data.warnAt : undefined,
  })
  return parsed ?? null
}

function extractPricingFromSettings(raw: unknown): Readonly<Record<string, TurnLimitModelPrice>> | undefined {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.modelPricing)) return undefined
  const table: Record<string, TurnLimitModelPrice> = {}
  for (const [key, entry] of Object.entries(raw.modelPricing)) {
    if (!isPlainRecord(entry)) continue
    if (typeof entry.inputPerMTok !== 'number' || typeof entry.outputPerMTok !== 'number') continue
    table[key] = {
      inputPerMTok: entry.inputPerMTok,
      outputPerMTok: entry.outputPerMTok,
      ...(typeof entry.cacheReadPerMTok === 'number' ? { cacheReadPerMTok: entry.cacheReadPerMTok } : {}),
      ...(typeof entry.cacheWritePerMTok === 'number' ? { cacheWritePerMTok: entry.cacheWritePerMTok } : {}),
    }
  }
  return Object.keys(table).length > 0 ? table : undefined
}

type TokenUsage = NonNullable<SessionEvent<'assistant/message'>['data']['usage']>

function estimateUsageCostUsd(
  usage: TokenUsage | undefined,
  route: { provider: string; model: string } | undefined,
  pricing: Readonly<Record<string, TurnLimitModelPrice>> | undefined,
): number {
  if (usage === undefined || route === undefined || pricing === undefined) return 0
  const price = pricing[`${route.provider}/${route.model}`] ?? pricing[route.model]
  if (price === undefined) return 0
  const cacheRead = usage.cacheReadTokens ?? 0
  const cacheWrite = usage.cacheWriteTokens ?? 0
  const micros = usage.inputTokens * price.inputPerMTok
    + cacheRead * (price.cacheReadPerMTok ?? price.inputPerMTok)
    + cacheWrite * (price.cacheWritePerMTok ?? price.inputPerMTok)
    + usage.outputTokens * price.outputPerMTok
  return micros / 1_000_000
}

function formatLimitReason(metric: TurnLimitMetric, current: number, limit: number): string {
  switch (metric) {
    case 'minutes': return `turn limit reached: ${current.toFixed(1)}/${limit} min`
    case 'steps': return `turn limit reached: ${current}/${limit} steps`
    case 'usd': return `turn limit reached: $${current.toFixed(4)}/$${limit.toFixed(2)} USD`
  }
}

/** Tell a delegated child to report before a limit stops its turn. */
function limitNotice(): UserMessage {
  return createUserMessage({
    content: [{
      type: 'text',
      text: 'You are close to the limit of this turn and will be stopped when you reach it. Finish what you are doing, '
        + 'then report now: what is done, what is left, and anything you could not check.',
    }],
    source: { kind: 'plugin', plugin: 'timeout-policy' },
  })
}

function clearTrackerTimers(active: ActiveTurnTracker, liveTrackers: Set<ActiveTurnTracker>): void {
  clearTimeout(active.warnTimer)
  clearTimeout(active.reachTimer)
  active.warnTimer = undefined
  active.reachTimer = undefined
  liveTrackers.delete(active)
}

/**
 * The structured result substituted when this plugin's deadline wins. `content`
 * is the model-facing message; `error.code` is the same {@link TOOL_TIMEOUT}
 * this plugin owns, so a retry/sandbox plugin (and replay) can route on it.
 *
 * @param timeoutMs - the elapsed budget, rendered into the model-facing message.
 * @returns the `isError` {@link ToolExecutionResult} with a `TOOL_TIMEOUT` error.
 */
function toolTimeoutResult(timeoutMs: number): ToolExecutionResult {
  const message = `tool call timed out after ${timeoutMs}ms`
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
    error: { message, info: { name: 'ToolTimeoutError', code: TOOL_TIMEOUT } },
  }
}

/**
 * Register the cooperative tool-call deadline wrapper and per-turn limit enforcer.
 * @param ctx - the Cordis context providing `tools` and optional agent/session events.
 * @param config - validated plugin defaults for turn budgets and fallback USD pricing.
 */
export function apply(ctx: Context, config: Config): void {
  const defaultLimits = normalizeLimits(config.defaultLimits)
  const states = new WeakMap<Session, SessionLimitState>()
  const liveTrackers = new Set<ActiveTurnTracker>()

  /** Fold one event that sets the limits or the priced route; returns whether it did. */
  const recordSettings = (state: SessionLimitState, event: SessionEvent): boolean => {
    if ((event.type as string) === 'guard/limits') {
      const override = extractLimitsOverride(event.data)
      if (override !== undefined) state.limitsOverride = override
      return true
    }
    if (event.type === 'request/header') {
      state.route = { provider: event.data.header.config.provider, model: event.data.header.config.model }
      return true
    }
    return false
  }

  const stateOf = (session: Session): SessionLimitState => {
    const existing = states.get(session)
    if (existing !== undefined) return existing
    const created: SessionLimitState = { limitsOverride: undefined, route: undefined, active: undefined }
    states.set(session, created)
    // Events written before the session was published, such as a subagent's limits
    // or everything in a resumed log, never reach the live listener.
    // oxlint-disable-next-line typescript/no-deprecated -- Reads each session's log once.
    for (const event of session.snapshotEvents()) recordSettings(created, event)
    return created
  }

  const limitsFor = (state: SessionLimitState): NormalizedTurnLimits | undefined => (
    state.limitsOverride === undefined ? defaultLimits : state.limitsOverride ?? undefined
  )

  const pricingFor = (): Readonly<Record<string, TurnLimitModelPrice>> | undefined => (
    extractPricingFromSettings(ctx.get('settings')?.get('ui-chat')) ?? config.modelPricing
  )

  const emitLimitEvent = (
    session: Session,
    active: ActiveTurnTracker,
    metric: TurnLimitMetric,
    stage: TurnLimitStage,
    current: number,
    limit: number,
    warnAt: number,
  ): void => {
    const bucket = stage === 'warn' ? active.warned : active.reached
    if (bucket.has(metric)) return
    bucket.add(metric)
    session.append('guard/limit-event', {
      turn: active.turn, metric, stage, current, limit, warnAt,
    }, { ignorable: true })
  }

  const checkMetric = (
    session: Session,
    active: ActiveTurnTracker,
    metric: TurnLimitMetric,
    current: number,
    limit: number,
    warnAt: number,
  ): string | undefined => {
    if (current >= limit) {
      emitLimitEvent(session, active, metric, 'reached', current, limit, warnAt)
      return formatLimitReason(metric, current, limit)
    }
    if (current / limit >= warnAt) {
      emitLimitEvent(session, active, metric, 'warn', current, limit, warnAt)
    }
    return undefined
  }

  const syncMinutesTimer = (
    session: Session,
    active: ActiveTurnTracker,
    agent: Agent,
    limitMinutes: number,
    warnAt: number,
  ): void => {
    clearTimeout(active.warnTimer)
    clearTimeout(active.reachTimer)
    active.warnTimer = undefined
    active.reachTimer = undefined
    const elapsedMs = Date.now() - active.startedAt
    const limitMs = limitMinutes * 60_000
    const warnMs = limitMs * warnAt
    liveTrackers.add(active)
    if (!active.warned.has('minutes') && elapsedMs < warnMs) {
      active.warnTimer = setTimeout(() => {
        active.warnTimer = undefined
        emitLimitEvent(session, active, 'minutes', 'warn', (Date.now() - active.startedAt) / 60_000, limitMinutes, warnAt)
      }, Math.max(1, Math.ceil(warnMs - elapsedMs)))
      active.warnTimer.unref()
    }
    active.reachTimer = setTimeout(() => {
      active.reachTimer = undefined
      const currentMinutes = (Date.now() - active.startedAt) / 60_000
      emitLimitEvent(session, active, 'minutes', 'reached', currentMinutes, limitMinutes, warnAt)
      agent.cancel({ kind: 'hook', reason: formatLimitReason('minutes', currentMinutes, limitMinutes) }, { keepInbox: true })
    }, Math.max(1, Math.ceil(limitMs - elapsedMs)))
    active.reachTimer.unref()
  }

  const evaluateTurnLimits = (
    session: Session,
    active: ActiveTurnTracker,
    agent: Agent,
    step?: number,
  ): string | undefined => {
    const state = stateOf(session)
    const limits = limitsFor(state)
    if (limits === undefined) {
      clearTrackerTimers(active, liveTrackers)
      return undefined
    }
    if (limits.minutes !== undefined) {
      const elapsedMinutes = (Date.now() - active.startedAt) / 60_000
      const reason = checkMetric(session, active, 'minutes', elapsedMinutes, limits.minutes, limits.warnAt)
      if (reason !== undefined) {
        clearTrackerTimers(active, liveTrackers)
        return reason
      }
      syncMinutesTimer(session, active, agent, limits.minutes, limits.warnAt)
    }
    if (limits.usd !== undefined) {
      const reason = checkMetric(session, active, 'usd', active.costUsd, limits.usd, limits.warnAt)
      if (reason !== undefined) return reason
    }
    if (limits.steps !== undefined && step !== undefined) {
      if (step > limits.steps) {
        emitLimitEvent(session, active, 'steps', 'reached', step - 1, limits.steps, limits.warnAt)
        return formatLimitReason('steps', step - 1, limits.steps)
      }
      if (step / limits.steps >= limits.warnAt) {
        emitLimitEvent(session, active, 'steps', 'warn', step, limits.steps, limits.warnAt)
      }
    }
    return undefined
  }

  ctx.effect(() => () => {
    for (const active of [...liveTrackers]) {
      clearTrackerTimers(active, liveTrackers)
    }
  }, 'timeout-policy: clear active turn timers')

  ctx.on('session/event', (session, event) => {
    const state = stateOf(session)
    if (recordSettings(state, event)) return
    if (event.type === 'turn/start') {
      if (state.active !== undefined) clearTrackerTimers(state.active, liveTrackers)
      state.active = {
        turn: event.data.turn, startedAt: Date.now(), costUsd: 0, warned: new Set(), reached: new Set(),
        warnTimer: undefined, reachTimer: undefined, agent: undefined, told: false,
      }
      return
    }
    if (event.type === 'assistant/message') {
      if (state.active === undefined) return
      state.active.costUsd += estimateUsageCostUsd(event.data.usage, state.route, pricingFor())
      return
    }
    if (event.type === 'turn/end') {
      if (state.active !== undefined) {
        clearTrackerTimers(state.active, liveTrackers)
        state.active = undefined
      }
    }
  }, { global: true })

  ctx.on('agent/pre-step', ({ agent, step }, next) => {
    const active = stateOf(agent.session).active
    if (active !== undefined) {
      active.agent = agent
      const stoppedReason = evaluateTurnLimits(agent.session, active, agent, step)
      if (stoppedReason !== undefined) {
        agent.cancel({ kind: 'hook', reason: stoppedReason }, { keepInbox: true })
        return Promise.resolve({ kind: 'reject' })
      }
      // The notice enters with the step instead of waiting in the inbox: a pending
      // message would keep a finished child from settling with its parent.
      if (active.warned.size > 0 && !active.told && agent.session.header.origin === 'subagent') {
        active.told = true
        return next().then(decision => decision.kind === 'enter'
          ? { ...decision, messages: [...decision.messages, limitNotice()] }
          : decision)
      }
    }
    return next()
  })

  ctx.on('tools/post-execute', (exec, _result, next) => {
    if (exec.agent !== undefined) {
      const active = stateOf(exec.agent.session).active
      if (active !== undefined) {
        active.agent = exec.agent
        const stoppedReason = evaluateTurnLimits(exec.agent.session, active, exec.agent)
        if (stoppedReason !== undefined) {
          exec.agent.cancel({ kind: 'hook', reason: stoppedReason }, { keepInbox: true })
        }
      }
    }
    return next()
  })

  ctx.on('agent/turn-stopping', ({ agent }) => {
    const active = stateOf(agent.session).active
    if (active !== undefined) {
      active.agent = agent
      const stoppedReason = evaluateTurnLimits(agent.session, active, agent)
      if (stoppedReason !== undefined) {
        agent.cancel({ kind: 'hook', reason: stoppedReason }, { keepInbox: true })
      }
    }
  })

  ctx.on('agent/turn-ending', ({ agent }) => {
    const state = states.get(agent.session)
    if (state?.active !== undefined) clearTrackerTimers(state.active, liveTrackers)
  })

  ctx.on('tools/execute', async (exec, next): Promise<ToolExecutionResult> => {
    const timeoutMs = ctx.tools.get(exec.name, exec.agent)?.timeoutMs
    // A tool that declares no budget: no deadline, delegate unchanged.
    if (timeoutMs === undefined) return next()

    using d = deadline(exec.signal, timeoutMs, TOOL_TIMEOUT)
    const upstream = exec.signal
    exec.signal = d.signal
    try {
      const result = await next()
      if (timeoutOf(d.signal, TOOL_TIMEOUT) !== undefined) {
        return toolTimeoutResult(timeoutMs)
      }
      return result
    } finally {
      exec.signal = upstream
    }
  })
}
