/** Trajectory projections for auto-approved escalations and runtime turn-limit alerts. */
import type { Context } from '@eddym06/cordis'
import type {
  ContextMessageNode, ConversationNodeDefinition,
} from '@eddym06/traceagent-client-ui-conversation/client'
import { trajectoryNode } from './trajectory-definition-common.ts'
import { contextForm, contextProvenance } from './trajectory-event-projection.ts'

/** State captured for a correlated approval pair in Trajectory. */
export interface TrajectoryApprovalAutoState {
  readonly id: string
  readonly toolName: string
  readonly summary?: string
  readonly riskLevel?: 'low' | 'medium' | 'high'
  readonly decidedSeq?: number
  readonly decidedTime?: number
  readonly autoApprovedBy?: 'guided' | 'autonomous' | 'policy'
}

const APPROVAL_SOURCE = {
  kind: 'plugin',
  plugin: 'user-approval',
  form: 'notice',
} as const

const LIMIT_SOURCE = {
  kind: 'plugin',
  plugin: 'timeout-policy',
  form: 'notice',
} as const

function asDataRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function readAutoApprovedBy(value: unknown): 'guided' | 'autonomous' | 'policy' | undefined {
  return value === 'guided' || value === 'autonomous' || value === 'policy'
    ? value
    : undefined
}

function readRiskLevel(value: unknown): 'low' | 'medium' | 'high' | undefined {
  return value === 'low' || value === 'medium' || value === 'high' ? value : undefined
}

/**
 * Project auto-approved (`autoApprovedBy`) `approval/asked` + `approval/decided`
 * audit pairs into a durable notice entry inside Trajectory.
 */
export const trajectoryApprovalAutoDefinition: ConversationNodeDefinition<TrajectoryApprovalAutoState> = {
  kind: 'trajectory-approval-auto',
  target: 'trajectory',
  match: (event) => {
    const type = event.type as string
    if (type !== 'approval/asked' && type !== 'approval/decided') return null
    const data = asDataRecord((event as { data?: unknown }).data)
    const id = data?.id
    if (typeof id !== 'string' || id.length === 0) return null
    return { id, role: type === 'approval/asked' ? 'start' : 'update' }
  },
  start: (_context, match) => {
    if ((match.event.type as string) !== 'approval/asked') {
      throw new Error('trajectory-approval-auto start requires approval/asked')
    }
    const data = asDataRecord((match.event as { data?: unknown }).data) ?? {}
    const id = typeof data.id === 'string' ? data.id : ''
    const toolName = typeof data.toolName === 'string' ? data.toolName : 'tool'
    const summary = typeof data.summary === 'string' && data.summary.length > 0
      ? data.summary
      : undefined
    const riskLevel = readRiskLevel(data.risk ?? data.riskLevel)
    return {
      id,
      toolName,
      ...(summary === undefined ? {} : { summary }),
      ...(riskLevel === undefined ? {} : { riskLevel }),
    }
  },
  update: (context, match) => {
    if ((match.event.type as string) !== 'approval/decided') return context.state
    const data = asDataRecord((match.event as { data?: unknown }).data)
    if (data?.outcome !== 'allowed-once') return context.state
    const autoApprovedBy = readAutoApprovedBy(data.autoApprovedBy)
    if (autoApprovedBy === undefined) return context.state
    return {
      ...context.state,
      decidedSeq: match.event.seq,
      decidedTime: match.event.time,
      autoApprovedBy,
    }
  },
  buildViewNode: (context) => {
    const state = context.state
    if (state?.decidedSeq === undefined || state.decidedTime === undefined || state.autoApprovedBy === undefined) {
      return null
    }
    const summarySuffix = state.summary === undefined ? '' : ` — ${state.summary}`
    const riskSuffix = state.riskLevel === undefined ? '' : ` [${state.riskLevel}]`
    const node: ContextMessageNode = {
      kind: 'context',
      seq: state.decidedSeq,
      time: state.decidedTime,
      content: [{
        type: 'text',
        text: `Auto-approved (${state.autoApprovedBy}): ${state.toolName}${riskSuffix}${summarySuffix}`,
      }],
      source: APPROVAL_SOURCE,
      provenance: contextProvenance(APPROVAL_SOURCE),
      form: contextForm(APPROVAL_SOURCE),
    }
    return trajectoryNode(context, state.decidedSeq, { kind: 'node', node })
  },
}

/** Project `'guard/limit-event'` notifications into Trajectory notice entries. */
export const trajectoryLimitEventDefinition: ConversationNodeDefinition<ContextMessageNode> = {
  kind: 'trajectory-limit-event',
  target: 'trajectory',
  match: (event) => {
    if ((event.type as string) !== 'guard/limit-event') return null
    return { id: String(event.seq), role: 'start' }
  },
  start: (_context, match) => {
    if ((match.event.type as string) !== 'guard/limit-event') {
      throw new Error('trajectory-limit-event start requires guard/limit-event')
    }
    const data = asDataRecord((match.event as { data?: unknown }).data) ?? {}
    const stage = typeof data.stage === 'string' ? data.stage : 'warn'
    const metric = typeof data.metric === 'string' ? data.metric : 'steps'
    const current = typeof data.current === 'number' ? data.current : 0
    const limit = typeof data.limit === 'number' ? data.limit : 0
    const formattedCurrent = metric === 'usd' ? `$${current.toFixed(4)}` : String(current)
    const formattedLimit = metric === 'usd' ? `$${limit.toFixed(4)}` : String(limit)
    return {
      kind: 'context',
      seq: match.event.seq,
      time: match.event.time,
      content: [{
        type: 'text',
        text: `Turn limit ${stage} (${metric}): ${formattedCurrent} / ${formattedLimit}`,
      }],
      source: LIMIT_SOURCE,
      provenance: contextProvenance(LIMIT_SOURCE),
      form: contextForm(LIMIT_SOURCE),
    }
  },
  update: context => context.state,
  buildViewNode: context => context.state === undefined
    ? null
    : trajectoryNode(context, context.state.seq, { kind: 'node', node: context.state }),
}

/**
 * Register Trajectory Definitions for auto-approved escalations and runtime turn limits.
 * @param ctx - Plugin context receiving the Definitions.
 */
export function registerTrajectoryControlDefinitions(ctx: Context): void {
  ctx.uiConversation.events.register(trajectoryApprovalAutoDefinition)
  ctx.uiConversation.events.register(trajectoryLimitEventDefinition)
}
