/**
 * Wire-safe approval identifiers and outcome vocabulary, free of
 * cordis/service imports so browser type chains can
 * consume them without loading this package's Context augmentation.
 * @module @eddym06/traceagent-user-approval/types
 */

import type { Branded } from '@eddym06/traceagent-brand'
import type { Scoped } from '@eddym06/traceagent-scope'
import type { Agent } from '@eddym06/traceagent-agent/types'
import type { ToolCallId } from '@eddym06/traceagent-llm/brand'

/**
 * Pairs one `approval/asked` audit event with its `approval/decided`.
 * Service-issued (one fresh id per {@link ApprovalService.request} call).
 */
export type ApprovalRequestId = Branded<'ApprovalRequestId'>

/**
 * Brand a string as an {@link ApprovalRequestId}.
 * @param id - the raw id string to brand.
 * @returns the same string carrying the brand.
 */
export function ApprovalRequestId(id: string): ApprovalRequestId {
  return id as ApprovalRequestId
}

/**
 * Closed approval outcomes: a one-shot grant, explicit rejection, withdrawn
 * request, or unavailable answerer. Callers fail closed on `unavailable`.
 */
export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

/** Three-level risk classification for operations subject to approval. */
export type RiskLevel = 'low' | 'medium' | 'high'

/** Three-level autonomy dial governing which risk levels require interactive approval. */
export type AutonomyLevel = 'stepwise' | 'guided' | 'autonomous'

/** Default recommendation surfaced on an interactive approval gate when safe to suggest. */
export type ApprovalRecommendation = 'allow' | 'deny'

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * An approval question was put to the answerer chain — log-only audit
     * (like `hook/*`; NOT a surface event, carries no `surfaceOp`). `id` pairs
     * it with the `approval/decided` that always follows; `toolName` is the
     * tool the question is about, `callId` the exact tool call when the asker
     * had one, `reason` the asker's human-readable explanation (e.g. a hook's
     * permission-decision reason).
     */
    'approval/asked': {
      id: ApprovalRequestId
      toolName: string
      callId?: ToolCallId
      reason?: string
      risk?: RiskLevel
      reversible?: boolean
      recommendation?: ApprovalRecommendation
    }
    /**
     * The outcome of a prior `approval/asked` (same `id`) — log-only audit.
     * Exactly one per ask, appended when the outcome is known: a decision, a
     * cancellation, or the fail-closed `'unavailable'`.
     */
    'approval/decided': {
      id: ApprovalRequestId
      outcome: ApprovalOutcome
      /** Autonomy dial level that auto-approved this request without interactive prompting. */
      autoApprovedBy?: AutonomyLevel
    }
    /**
     * Records a session-level autonomy dial switch (`stepwise`, `guided`, or `autonomous`).
     * Written with `ignorable: true` so older readers safely skip it.
     */
    'approval/autonomy': {
      level: AutonomyLevel
    }
  }
}

/** Client-safe payload declared for the approval answerer waterfall. */
export interface ApprovalRequestEvent {
  /** Agent identity projected to the corresponding Client Context in transit. */
  readonly agent: Agent
  /** Tool whose operation requires a decision. */
  readonly toolName: string
  /** Exact tool call being decided, when available. */
  readonly callId?: ToolCallId
  /** Human-readable reason supplied by the asker. */
  readonly reason?: string
  /** Stable name of a fixed reason, so a Client can show it in its own language. */
  readonly reasonCode?: string
  /**
   * What the correlated tool call would run: its command, else its arguments.
   * Set for a subagent's request, whose conversation the user may not have open.
   */
  readonly detail?: string
  /** Cancellation lifetime of the pending request. */
  readonly signal?: AbortSignal
  /** Classified risk level of the requested operation. */
  readonly risk?: RiskLevel
  /** Whether workspace checkpointing or the operation allows reverting the effect. */
  readonly reversible?: boolean
  /** Suggested decision when risk is low or medium and reversible. */
  readonly recommendation?: ApprovalRecommendation
}

declare module '@eddym06/cordis' {
  interface Events {
    /**
     * Ask composed answerers for one decision. Return an outcome to claim the
     * request or call `next()` to delegate. Scope-filtered dispatch
     * (`@eddym06/traceagent-scope`): agent-scoped listeners receive only that agent.
     * @param req - pending approval request.
     * @mode waterfall
     */
    'approval/request'(
      this: Scoped<Agent>,
      req: ApprovalRequestEvent,
      next: () => Promise<ApprovalOutcome>,
    ): Promise<ApprovalOutcome>
  }
}
