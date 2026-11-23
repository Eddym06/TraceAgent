/** Chat notice for the durable outcome of one approval audit pair. */
import type { ToolCallId } from '@eddym06/traceagent-llm'
import type { ApprovalOutcome } from '@eddym06/traceagent-user-approval/types'
import type {
  ConversationLocation, ConversationNodeDefinition,
} from '@eddym06/traceagent-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@eddym06/traceagent-client-ui-chat/client'

/** Outcomes that deny the action and therefore carry a chat notice. */
export type DeniedApprovalOutcome = Exclude<ApprovalOutcome, 'allowed-once'>

/** Autonomy or policy source that auto-approved a request without manual confirmation. */
export type ApprovalAutoApprovedBy = 'guided' | 'autonomous' | 'policy'

/** Final keyed Chat payload for one denied or auto-approved decision. */
export interface ApprovalDecisionChatData {
  /** Tool whose escalation was denied or auto-approved. */
  readonly toolName: string
  /** Correlated Tool call, when the asker supplied one. */
  readonly callId?: ToolCallId
  /** Closed decision outcome. */
  readonly outcome: DeniedApprovalOutcome | 'allowed-once'
  /** Present when an autonomy policy allowed the call without blocking on UI. */
  readonly autoApprovedBy?: ApprovalAutoApprovedBy
}

declare module '@eddym06/traceagent-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Denied or auto-approved outcome, kept visible outside the compact Turn process. */
    'approval-decision': ApprovalDecisionChatData
  }
}

type ApprovalDecisionState =
  | {
    readonly toolName: string
    readonly callId?: ToolCallId
    readonly outcome?: undefined
  }
  | {
    readonly toolName: string
    readonly callId?: ToolCallId
    readonly outcome: 'allowed-once'
    readonly autoApprovedBy?: undefined
  }
  | {
    readonly toolName: string
    readonly callId?: ToolCallId
    readonly outcome: DeniedApprovalOutcome | 'allowed-once'
    readonly autoApprovedBy?: ApprovalAutoApprovedBy
    readonly decidedSeq: number
    readonly decidedLocation: ConversationLocation
  }

/**
 * Fold the `approval/asked` + `approval/decided` pair into one visible notice
 * for every outcome that denied the requested action or auto-approved it via an
 * autonomy tier. Interactive allowed-once requests produce no notice because the
 * Tool row already shows the execution.
 */
export const approvalDecisionDefinition: ConversationNodeDefinition<ApprovalDecisionState> = {
  kind: 'approval-decision',
  target: 'chat',
  match: (event) => {
    if (event.type === 'approval/asked') return { id: String(event.data.id), role: 'start' }
    if (event.type === 'approval/decided') return { id: String(event.data.id), role: 'update' }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'approval/asked') {
      throw new Error('approval-decision start requires approval/asked')
    }
    return {
      toolName: match.event.data.toolName,
      ...(match.event.data.callId === undefined ? {} : { callId: match.event.data.callId }),
    }
  },
  update: (context, match): ApprovalDecisionState => {
    if (match.event.type !== 'approval/decided') return context.state
    const { outcome } = match.event.data
    const rawAuto = match.event.data.autoApprovedBy as string | undefined
    const autoApprovedBy: ApprovalAutoApprovedBy | undefined =
      rawAuto === 'guided' || rawAuto === 'autonomous' || rawAuto === 'policy'
        ? rawAuto
        : undefined
    if (outcome === 'allowed-once' && autoApprovedBy === undefined) {
      return {
        toolName: context.state.toolName,
        ...(context.state.callId === undefined ? {} : { callId: context.state.callId }),
        outcome,
      }
    }
    if (autoApprovedBy === undefined) {
      return {
        toolName: context.state.toolName,
        ...(context.state.callId === undefined ? {} : { callId: context.state.callId }),
        outcome,
        decidedSeq: match.event.seq,
        decidedLocation: match.location,
      }
    }
    return {
      toolName: context.state.toolName,
      ...(context.state.callId === undefined ? {} : { callId: context.state.callId }),
      outcome,
      autoApprovedBy,
      decidedSeq: match.event.seq,
      decidedLocation: match.location,
    }
  },
  buildViewNode: (context): ChatConversationViewNode | null => {
    const state = context.state
    if (state === undefined || state.outcome === undefined) return null
    if (state.outcome === 'allowed-once' && state.autoApprovedBy === undefined) return null
    return {
      key: context.key,
      kind: 'approval-decision',
      id: context.id,
      target: 'chat',
      anchorSeq: state.decidedSeq,
      location: state.decidedLocation,
      visibility: 'visible',
      processIndependent: true,
      data: {
        toolName: state.toolName,
        ...(state.callId === undefined ? {} : { callId: state.callId }),
        outcome: state.outcome,
        ...(state.autoApprovedBy === undefined ? {} : { autoApprovedBy: state.autoApprovedBy }),
      },
    }
  },
}
