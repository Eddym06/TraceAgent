/**
 * Service Definition for the approval capability seam, covering requests, cancellation, audit, and per-session policy. Missing
 * answerers fail closed; grants apply only to the requested action.
 * @module @eddym06/traceagent-user-approval
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { z as zod } from 'zod'
import type { Agent } from '@eddym06/traceagent-agent'
import { createUserMessage, type ToolCallId } from '@eddym06/traceagent-llm'
import { scopeTarget } from '@eddym06/traceagent-scope'
import type { Session } from '@eddym06/traceagent-session'
import { SessionSeq } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-session-projection'
import type {} from '@eddym06/traceagent-system-prompt'

declare module '@eddym06/cordis' {
  interface Context {
    approval: ApprovalService
  }
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Latest logged autonomy dial override for the session, or null when unset. */
    approvalAutonomy: AutonomyLevel | null
  }
}

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * The session's approval policy was switched — log-only, durable,
     * replayable, never in the model transcript (the model learns the policy
     * from the runtime-context snapshot and live switch notices). The LAST
     * such event is the session's override.
     * `source: 'delegation'` marks an override seeded into a child; an absent
     * source is a runtime switch.
     */
    'approval/policy': {
      policy: ApprovalPolicy
      /** Marks an override seeded into a child at delegation. */
      source?: 'delegation'
    }
  }
}

import { ApprovalRequestId } from './types.ts'
import type {
  ApprovalOutcome, ApprovalRecommendation, ApprovalRequestEvent, AutonomyLevel, RiskLevel,
} from './types.ts'

export { ApprovalRequestId } from './types.ts'
export type { ApprovalOutcome, ApprovalRecommendation, AutonomyLevel, RiskLevel } from './types.ts'

/** Every {@link ApprovalOutcome}, for runtime normalization of answerer returns. */
const OUTCOMES: readonly ApprovalOutcome[] = ['allowed-once', 'rejected', 'cancelled', 'unavailable']

/** Every {@link RiskLevel}, in ascending order of consequence. */
export const RISK_LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high']

/** Every {@link AutonomyLevel}, from most interactive to most autonomous. */
export const AUTONOMY_LEVELS: readonly AutonomyLevel[] = ['stepwise', 'guided', 'autonomous']

const HIGH_RISK_TOOLS: ReadonlySet<string> = new Set(['browser_cdp', 'browser_eval', 'browser_upload'])
const LOW_RISK_TOOLS: ReadonlySet<string> = new Set(['read', 'read_image', 'grep', 'glob', 'web_search', 'web_fetch'])
const HIGH_RISK_PATTERN = new RegExp(
  String.raw`\b(?:rm\s+(?:-\S+\s+)*(?:-[a-z]*r[a-z]*|--recursive)|rmdir|del(?=\s)|Remove-Item|git\s+(?:push|reset\s+--hard|clean)|`
  + String.raw`curl|wget|Invoke-WebRequest|ssh|scp|drop\s+table|danger-full-access)\b|outside the workspace`,
  'i',
)
const IRREVERSIBLE_PATTERN = /\b(?:git\s+push|rm\s+-rf|irreversible)\b|outside the workspace/i

/** Classified risk, reversibility, and recommendation metadata for one approval request. */
export interface ClassifiedApprovalMetadata {
  /** Classified risk level. */
  readonly risk: RiskLevel
  /** Whether the operation is reversible via workspace checkpointing. */
  readonly reversible: boolean
  /** Default recommendation when safe to suggest. */
  readonly recommendation?: ApprovalRecommendation
}

/**
 * Classify risk, reversibility, and suggested decision for an approval request when omitted by the caller.
 * @param req - request metadata carrying tool name, optional reason, and optional caller overrides.
 * @returns normalized risk, reversibility flag, and optional recommendation.
 */
export function classifyApprovalRequest(
  req: Pick<ApprovalRequestEvent, 'toolName' | 'reason' | 'risk' | 'reversible' | 'recommendation'>,
): ClassifiedApprovalMetadata {
  const reason = req.reason ?? ''
  const risk: RiskLevel = req.risk ?? (
    HIGH_RISK_TOOLS.has(req.toolName) || HIGH_RISK_PATTERN.test(reason)
      ? 'high'
      : LOW_RISK_TOOLS.has(req.toolName)
        ? 'low'
        : 'medium'
  )
  const reversible = req.reversible ?? (risk !== 'high' && !IRREVERSIBLE_PATTERN.test(reason))
  const recommendation = req.recommendation ?? (risk !== 'high' && reversible ? 'allow' : undefined)
  return {
    risk,
    reversible,
    ...(recommendation === undefined ? {} : { recommendation }),
  }
}

/**
 * A session's approval policy — what happens to an {@link ApprovalService}
 * ask BEFORE any interactive answerer sees it:
 *
 * - `'ask'` (the default) — delegate to the composed answerers; with none
 *   composed the chain falls through to the fail-closed `'unavailable'`.
 * - `'never'` — never prompt anyone: every ask resolves `'rejected'`
 *   deterministically. The strict headless stance (CI, unattended runs) and
 *   the policy whose outcome is knowable without asking.
 */
export type ApprovalPolicy = 'ask' | 'never'

/** Every {@link ApprovalPolicy}, for option advertisement and runtime validation of untrusted policy strings. */
export const APPROVAL_POLICIES: readonly ApprovalPolicy[] = ['ask', 'never']

/** Model-facing statement for the deterministic `'never'` policy. */
const NEVER_SENTENCE = 'Approval prompts are disabled in this session: actions that require approval are rejected automatically — do not request sandbox escalation (do not set `sandbox_permissions`).'
/** Model-facing statement for an interactive policy that may still fail closed. */
const ASK_SENTENCE = 'Approval policy: ask. Operations that require approval may ask through the configured answerers; without an available answerer, the request fails closed.'

/**
 * Whether the log currently sits inside an open turn (a `turn/start` not yet
 * closed by a `turn/end`) — the {@link ApprovalService.request} precondition.
 * The audit pair must be turn-enclosed: the turn is the durable log's
 * commit/replay boundary, so a bare event appended between turns is
 * indistinguishable from a crash tail and silently dropped on reload.
 */
function hasOpenTurn(session: Session): boolean {
  for (let seq = session.seq - 1; seq >= 0; seq -= 1) {
    // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
    const type = session.eventAt(SessionSeq(seq))?.type
    if (type === 'turn/start') return true
    if (type === 'turn/end') return false
  }
  return false
}

/** Longest argument text shown for a call that is not a command; commands are never shortened. */
const DETAIL_CHARS = 2000

/**
 * What a subagent's tool call would run, for a prompt shown outside its own
 * conversation. A command is returned whole, because the user decides on it.
 * @param session - the requesting session.
 * @param callId - the correlated tool call.
 * @returns the command or the arguments, or `undefined` for other sessions and unknown calls.
 */
function subagentCallDetail(session: Session, callId: ToolCallId | undefined): string | undefined {
  if (session.header.origin !== 'subagent' || callId === undefined) return undefined
  for (let seq = session.seq - 1; seq >= 0; seq -= 1) {
    // oxlint-disable-next-line typescript/no-deprecated -- Reads back only to the call being decided.
    const event = session.eventAt(SessionSeq(seq))
    if (event?.type === 'turn/start') break
    if (event?.type !== 'tool/call' || event.data.callId !== callId) continue
    const raw = event.data.arguments
    let command: unknown
    try {
      command = (JSON.parse(raw) as { command?: unknown } | null)?.command
    } catch { /* Malformed model JSON has no command; its text is shown instead. */ }
    if (typeof command === 'string') return command
    return raw.length > DETAIL_CHARS ? `${raw.slice(0, DETAIL_CHARS)}… (${String(raw.length - DETAIL_CHARS)} more characters)` : raw
  }
  return undefined
}

const autonomyCache = new WeakMap<Session, AutonomyLevel>()

const autonomyStateSchema = zod.union([
  zod.literal('stepwise'),
  zod.literal('guided'),
  zod.literal('autonomous'),
]).nullable() as unknown as zod.ZodType<AutonomyLevel | null>

/**
 * Append the sole durable representation of a session autonomy dial override. Invalid
 * values throw before the log changes; consumers fold the new value on each read.
 * @param session - the session the autonomy override belongs to.
 * @param level - the autonomy level in effect until the next switch.
 */
export function setAutonomyLevel(session: Session, level: AutonomyLevel): void {
  if (!AUTONOMY_LEVELS.includes(level)) {
    throw new TypeError('autonomy level must be one of "stepwise", "guided", or "autonomous"')
  }
  autonomyCache.set(session, level)
  session.append('approval/autonomy', { level }, { ignorable: true })
}

/**
 * Append the sole durable representation of a session policy override. Invalid
 * values throw before the log changes; consumers fold the new value on each read.
 * @param session - the session the override belongs to.
 * @param policy - the policy in effect until the next switch.
 */
export function setApprovalPolicy(session: Session, policy: ApprovalPolicy): void {
  if (!APPROVAL_POLICIES.includes(policy)) {
    throw new TypeError('approval policy must be one of "ask" or "never"')
  }
  session.append('approval/policy', { policy })
}

/**
 * Readonly same-process permission question. `callId` links to an already
 * presented tool call, so arguments are not duplicated here.
 */
export interface ApprovalRequest extends ApprovalRequestEvent {
  /**
   * The agent on whose behalf the question is asked. Routes the question (a
   * UI answerer only answers for agents it owns) and receives the audit
   * events on its session log.
   */
  readonly agent: Agent
  /** The tool the question is about (presentation and audit). */
  readonly toolName: string
  /**
   * The exact tool call being decided, when the asker has one — lets a UI
   * attach the prompt to the tool call it already streamed.
   */
  readonly callId?: ToolCallId
  /** The asker's human-readable explanation of WHY it is asking. */
  readonly reason?: string
  /** Stable name of a fixed reason, so a Client can show it in its own language. Not logged. */
  readonly reasonCode?: string
  /**
   * Aborting withdraws the question: the request settles `'cancelled'`
   * immediately and a late answer from a still-pending answerer is discarded.
   */
  readonly signal?: AbortSignal
}

/** Plugin config. All optional — `static Config` supplies the defaults. */
export interface Config {
  /**
   * The deployment's default {@link ApprovalPolicy} for sessions without an
   * `approval/policy` override — `'ask'` delegates to the composed answerers
   * (fail-closed with none); `'never'` auto-rejects every ask without
   * prompting (the deterministic CI/unattended stance).
   */
  readonly policy?: ApprovalPolicy
  /**
   * The deployment's default {@link AutonomyLevel} for sessions without an
   * `approval/autonomy` override — `'guided'` (default) asks on medium/high risk,
   * `'stepwise'` asks before writes/commands, and `'autonomous'` auto-approves low/medium risk.
   */
  readonly autonomy?: AutonomyLevel
}

interface DecisionOutcome {
  readonly outcome: ApprovalOutcome
  readonly autoApprovedBy?: AutonomyLevel
}

/**
 * Approval service that applies session policy before answerers and logs every
 * ask/outcome pair to the requesting session. It exposes deterministic policy
 * changes to the model through the runtime-context snapshot and switch notices.
 */
export class ApprovalService extends Service {
  static Config: z<Config> = z.object({
    policy: z.union(['ask', 'never'] as const).default('ask'),
    autonomy: z.union(['stepwise', 'guided', 'autonomous'] as const),
  })

  constructor(ctx: Context, public config: Config) {
    super(ctx, 'approval')

    const effective = (agent: Agent): ApprovalPolicy => this.effectivePolicy(agent.session)

    ctx.on('session/event', (session, event) => {
      if (event.type === 'approval/autonomy') autonomyCache.set(session, event.data.level)
    }, { global: true })

    ctx.inject(['sessionProjections'], (projectionCtx) => {
      projectionCtx.sessionProjections.register({
        key: 'approvalAutonomy',
        stateVersion: 1,
        stateSchema: autonomyStateSchema,
        init: () => null,
        apply: (state, event) => (event.type === 'approval/autonomy' ? event.data.level : state),
      })
    })

    // The complete current value travels after retained history, so switching
    // policy does not rewrite the stable system-prompt cache prefix.
    ctx.inject(['systemPrompt'], (scope: Context) => {
      scope.systemPrompt.context({
        name: 'approval:policy',
        order: scope.systemPrompt.getContextOrder('APPROVAL_POLICY'),
        text: (context) => {
          const agent = context.agent
          // A bare assemble() (tests, diagnostics) has no session to state.
          if (agent === undefined) return ''
          const policy = effective(agent)
          return policy === 'never' ? NEVER_SENTENCE : ASK_SENTENCE
        },
      })
    })
  }

  /**
   * Switch one live agent's policy and queue the transition for its next model
   * step. Session initialization uses {@link setApprovalPolicy} directly
   * because there is no previously visible policy to change.
   * @param agent - the live agent whose policy is changing.
   * @param policy - the new effective policy.
   */
  setPolicy(agent: Agent, policy: ApprovalPolicy): void {
    const previous = this.effectivePolicy(agent.session)
    if (previous === policy) return
    setApprovalPolicy(agent.session, policy)
    agent.inject(createUserMessage({
      content: [{
        type: 'text',
        text: `The approval policy changed from "${previous}" to "${policy}" (changed by the user).`,
      }],
      source: { kind: 'plugin', plugin: 'user-approval' },
    }))
  }

  /**
   * Switch one live agent's autonomy dial level and queue the transition for its next model step.
   * @param agent - the live agent whose autonomy level is changing.
   * @param level - the new effective autonomy level.
   */
  setAutonomy(agent: Agent, level: AutonomyLevel): void {
    const previous = this.effectiveAutonomy(agent.session)
    if (previous === level) return
    setAutonomyLevel(agent.session, level)
    agent.inject(createUserMessage({
      content: [{
        type: 'text',
        text: `The autonomy level changed from "${previous}" to "${level}" (changed by the user).`,
      }],
      source: { kind: 'plugin', plugin: 'user-approval' },
    }))
  }

  /**
   * Ask the composed answerers to decide one readonly same-process request.
   * The service borrows the request, agent, session, and live signal directly.
   * The request requires an open turn because the audit pair must be enclosed
   * by the durable log's commit/replay boundary; an idle ask rejects before
   * appending anything. The answerer phase always produces an outcome: an
   * aborted signal yields `'cancelled'`, a missing or throwing answerer yields
   * `'unavailable'` (fail closed), and a rogue non-vocabulary return value is
   * normalized to `'unavailable'`. A failure that prevents either audit append
   * from committing still rejects because returning an unlogged decision would
   * violate the pair. Session contains post-commit observer failures, so an
   * authoritative append cannot reject the request or suppress its matching
   * audit event.
   * @param req - the pending decision (agent, tool identity, reason, signal).
   * @returns the closed outcome; `'allowed-once'` is the only grant.
   * @throws when no turn is open or either audit event fails before the session
   *   append commit point.
   */
  async request(req: ApprovalRequest): Promise<ApprovalOutcome> {
    const session = req.agent.session
    if (!hasOpenTurn(session)) {
      throw new Error(
        'approval.request() outside an open turn: the approval/asked + approval/decided audit pair '
        + 'must be turn-enclosed (a bare event between turns is crash-tail garbage on reload). '
        + 'Ask from inside the turn that needs the decision.',
      )
    }
    const hasExplicitMetadata = this.overrideAutonomyOf(session) !== undefined
      || this.config.autonomy !== undefined
      || req.risk !== undefined
      || req.reversible !== undefined
      || req.recommendation !== undefined
    const classified = classifyApprovalRequest(req)
    const id = ApprovalRequestId(randomUUID())
    session.append('approval/asked', {
      id,
      toolName: req.toolName,
      ...req.callId !== undefined ? { callId: req.callId } : {},
      ...req.reason !== undefined ? { reason: req.reason } : {},
      ...hasExplicitMetadata ? {
        risk: classified.risk,
        reversible: classified.reversible,
        ...(classified.recommendation === undefined ? {} : { recommendation: classified.recommendation }),
      } : {},
    })
    const decision = await this.decide(req, session, classified, hasExplicitMetadata)
    session.append('approval/decided', {
      id,
      outcome: decision.outcome,
      ...(decision.autoApprovedBy === undefined ? {} : { autoApprovedBy: decision.autoApprovedBy }),
    })
    return decision.outcome
  }

  /**
   * The session's effective policy: its own `approval/policy` fold, else the
   * configured default (the schema already defaulted an omitted policy to
   * `'ask'`; the `??` only narrows the optional-input TYPE).
   * @param session - the exact accepted session whose policy applies.
   * @returns the policy every ask for this session resolves under right now.
   */
  effectivePolicy(session: Session): ApprovalPolicy {
    return this.overrideOf(session) ?? this.config.policy ?? 'ask'
  }

  /**
   * Resolve the session's effective autonomy dial level (`stepwise`, `guided`, or `autonomous`).
   * @param session - session whose log and deployment defaults apply.
   * @returns the active autonomy level.
   */
  effectiveAutonomy(session: Session): AutonomyLevel {
    return this.overrideAutonomyOf(session) ?? this.config.autonomy ?? 'guided'
  }

  /**
   * Read the session autonomy override without applying the configured default.
   * @param session - session whose log supplies the override.
   * @returns the last logged autonomy level, or `undefined` without one.
   */
  overrideAutonomyOf(session: Session): AutonomyLevel | undefined {
    const projected = this.ctx.get('sessionProjections')?.stateOf(session, 'approvalAutonomy')
    if (projected !== undefined && projected !== null) return projected
    return autonomyCache.get(session)
  }

  /**
   * Read the session override without applying the configured default.
   * @param session - session whose log supplies the override.
   * @returns the last logged policy, or `undefined` without one.
   */
  overrideOf(session: Session): ApprovalPolicy | undefined {
    for (let seq = session.seq - 1; seq >= 0; seq -= 1) {
      // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
      const event = session.eventAt(SessionSeq(seq))
      if (event?.type === 'approval/policy') return event.data.policy
    }
    return undefined
  }

  /**
   * Dispatch the waterfall, contained and raced against the request signal.
   * @param req - the borrowed public request.
   * @param session - the request agent's session used for policy lookup.
   * @param classified - resolved risk, reversibility, and recommendation metadata.
   * @param enrichDispatch - whether to attach classified metadata when forwarding.
   * @returns the normalized closed decision outcome.
   */
  private async decide(
    req: ApprovalRequest,
    session: Session,
    classified: ClassifiedApprovalMetadata,
    enrichDispatch: boolean,
  ): Promise<DecisionOutcome> {
    const signal = req.signal
    if (signal?.aborted) return { outcome: 'cancelled' }
    // The 'never' policy is decided HERE, before any dispatch: a listener
    // registered with `prepend: true` after this service mounts would sit
    // ahead of any gate LISTENER, so a listener-shaped gate cannot keep the
    // documented promise that 'never' rejects deterministically regardless
    // of registration order — only the service's own request path can.
    if (this.effectivePolicy(session) === 'never') return { outcome: 'rejected' }
    // A Manual mode question is what the user chose that mode for, and only the user can open another project's
    // conversations or another session to an agent, so no autonomy level answers either.
    const autonomy = req.reasonCode?.startsWith('manual.') === true || req.reasonCode?.startsWith('sessions.') === true ? 'stepwise' : this.effectiveAutonomy(session)
    if (
      (autonomy === 'guided' && classified.risk === 'low')
      || (autonomy === 'autonomous' && classified.risk !== 'high')
    ) {
      return { outcome: 'allowed-once', autoApprovedBy: autonomy }
    }
    const detail = req.detail ?? subagentCallDetail(session, req.callId)
    const described = detail === undefined ? req : { ...req, detail }
    const dispatched: ApprovalRequest = enrichDispatch
      ? {
        ...described,
        risk: classified.risk,
        reversible: classified.reversible,
        ...(classified.recommendation === undefined ? {} : { recommendation: classified.recommendation }),
      }
      : described
    // Enter the promise chain BEFORE dispatching: a listener that throws
    // SYNCHRONOUSLY (before its first await) must land in the same rejection
    // path as an async one — `Promise.resolve(call())` would let it escape
    // the containment into the caller.
    const answer: Promise<ApprovalOutcome> = Promise.resolve().then(
      () => this.ctx.waterfall(
        scopeTarget(req.agent, req.agent), 'approval/request', dispatched,
        () => Promise.resolve<ApprovalOutcome>('unavailable'),
      ),
    ).then(
      // Normalize a rogue (non-vocabulary) answerer return to the fail-closed
      // outcome instead of leaking it into callers' closed-union switches.
      outcome => OUTCOMES.includes(outcome) ? outcome : 'unavailable',
      // A throwing answerer must fail the QUESTION closed, not the caller's
      // tool call open — the seam contains its callbacks.
      () => 'unavailable',
    )
    if (signal === undefined) return { outcome: await answer }
    const outcome = await new Promise<ApprovalOutcome>((resolve) => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort)
        resolve('cancelled')
      }
      signal.addEventListener('abort', onAbort, { once: true })
      void answer.then((resolved) => {
        signal.removeEventListener('abort', onAbort)
        // After an abort won the race this resolve is a settled-promise no-op:
        // the late answer is discarded by construction.
        resolve(resolved)
      })
    })
    return { outcome }
  }
}

export default ApprovalService
