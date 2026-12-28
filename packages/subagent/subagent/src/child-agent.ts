/**
 * Shared in-process child composition: the delegation-depth budget, the
 * durable session metadata, the resolved child `AgentOptions`, the delegated
 * policy seed, and the scoped setup a child agent needs. Both the one-shot
 * provider driver and the continuation manager compose children this way, so
 * depth accounting, lineage stamping, and delegation policy have one home.
 *
 * @module @eddym06/traceagent-subagent/child-agent
 */

import type { Context } from '@eddym06/cordis'
import type { Agent, AgentOptions, CreateAgentOptions } from '@eddym06/traceagent-agent'
import type { SandboxMode } from '@eddym06/traceagent-sandbox'
import type { Session, SessionId } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import type { ToolRestriction } from '@eddym06/traceagent-tools'
// Type-only: make `ctx.get('sandboxPolicy')` / `ctx.get('approval')` resolve
// to the policy services when composed — delegation consumes both
// opportunistically (the documented `ctx.get` pattern), never as a hard dep —
// and merge the `sandbox/mode` / `approval/policy` session-event payloads.
import type {} from '@eddym06/traceagent-sandbox-policy'
import type { ApprovalPolicy, AutonomyLevel } from '@eddym06/traceagent-user-approval'
// Type-only: `ctx.get('permissionPresets')` names the parent's access preset
// and turn limits when that service is composed, and merges the
// `permission/preset` / `guard/limits` payloads.
import type {} from '@eddym06/traceagent-permission-presets'
import type { TurnLimitsSpec } from '@eddym06/traceagent-permission-presets/types'
// Type-only: make `ctx.get('agentPresets')` resolve to the preset roster when
// composed — a child inherits its parent's composition opportunistically (the
// documented `ctx.get` pattern), never as a hard dep. A rosterless deployment
// keeps its model-facing rows on the host plane, where the child already sees
// them through the tool registry's global layer.
import type {} from '@eddym06/traceagent-agent-presets'
import { delegationDepthOf } from './depth.ts'
import { SubagentError } from './error.ts'
import type { DelegatedPolicyRequest } from './types.ts'

/** Thrown when starting a child would exceed the requested depth cap. */
export class SubagentDepthError extends Error {
  constructor(public readonly attemptedDepth: number, public readonly maxDepth: number) {
    super(`subagent depth ${attemptedDepth} exceeds maxDepth ${maxDepth}`)
    this.name = 'SubagentDepthError'
  }
}

/**
 * Resolve the child's delegation depth from its parent and enforce an optional
 * cap. The persisted parent header is the monotone floor, so a resumed parent
 * cannot delegate as if it were top-level.
 * @param parent - the delegating parent agent.
 * @param maxDepth - optional absolute cap the resolved depth must not exceed.
 * @returns the child's non-negative safe-integer depth.
 * @throws {SubagentDepthError} when the resolved depth exceeds `maxDepth`.
 * @throws {RangeError} when the resolved depth leaves the safe-integer range.
 */
export function resolveChildDepth(parent: Agent, maxDepth: number | undefined): number {
  const childDepth = delegationDepthOf(parent) + 1
  if (!Number.isSafeInteger(childDepth)) {
    throw new RangeError('subagent child depth exceeds the safe-integer range')
  }
  if (maxDepth !== undefined && childDepth > maxDepth) {
    throw new SubagentDepthError(childDepth, maxDepth)
  }
  return childDepth
}

/**
 * Resolve the parent values inherited by a child. The latest request header
 * owns provider, model, and reasoning effort after request-time selection;
 * creation options remain the fallback before the first request and retain
 * the configured output-token limit.
 * @param parent - delegating parent Agent.
 * @returns detached Agent options for child-option merging.
 */
export function parentAgentOptionsForDelegation(parent: Agent): AgentOptions {
  const requestConfig = parent.session.requestHeader()?.config
  if (requestConfig === undefined) return { ...parent.options }
  const {
    provider: _createdProvider,
    model: _createdModel,
    reasoningEffort: _createdReasoningEffort,
    ...createdOptions
  } = parent.options
  return {
    ...createdOptions,
    provider: requestConfig.provider,
    model: requestConfig.model,
    ...requestConfig.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: requestConfig.reasoningEffort },
  }
}

/**
 * Resolve the child's `AgentOptions`: the parent's provider/model,
 * reasoning-effort, and maxTokens values unless the request overrides them,
 * stamped with the child's own delegation depth. Changing the route without
 * naming an effort clears the parent's route-owned effort so the selected
 * model resolves its own default.
 * @param parent - the delegating parent whose route the child inherits.
 * @param requested - per-child overrides, if any.
 * @param childDepth - the resolved delegation depth to stamp.
 * @returns the resolved options for `ctx.agents.create()`.
 */
export function resolveChildAgentOptions(
  parent: Agent,
  requested: AgentOptions | undefined,
  childDepth: number,
): AgentOptions {
  const parentOptions = parentAgentOptionsForDelegation(parent)
  const parentProvider = parentOptions.provider
  const parentModel = parentOptions.model
  const parentReasoningEffort = parentOptions.reasoningEffort
  const parentMaxTokens = parentOptions.maxTokens
  const resolved: AgentOptions = {
    ...parentProvider !== undefined ? { provider: parentProvider } : {},
    ...parentModel !== undefined ? { model: parentModel } : {},
    ...parentReasoningEffort !== undefined ? { reasoningEffort: parentReasoningEffort } : {},
    ...parentMaxTokens !== undefined ? { maxTokens: parentMaxTokens } : {},
    ...requested,
    subagentDepth: childDepth,
  }
  const routeChanged = resolved.provider !== parentProvider || resolved.model !== parentModel
  if (routeChanged && requested?.reasoningEffort === undefined) delete resolved.reasoningEffort
  return resolved
}

/**
 * Build the child session's durable creation metadata: the parent's workspace,
 * its direct lineage, coarse product origin, the recursion budget that must
 * survive persistence, the seed boundary that separates inherited parent
 * history from child work, and the composition the child runs under.
 *
 * The preset is read from the parent's LIVE scope chain rather than from its
 * header, because a parent that switched preset while blank runs on the newer
 * composition and its header still names the older one. Recording it is what
 * makes a child's history reconstructable: without it a cold read of the child
 * resolves the deployment default and rebuilds turns under a tool set the
 * child never had.
 * @param parent - the delegating parent agent.
 * @param childDepth - the resolved delegation depth to persist.
 * @param isSeeded - whether this child inherits a parent-log prefix, including an explicitly empty one.
 * @returns the `meta` for `ctx.agents.create()`.
 */
export function childSessionMeta(
  parent: Agent,
  childDepth: number,
  isSeeded: boolean,
): NonNullable<CreateAgentOptions['meta']> {
  const parentHeader = parent.session.header
  const agentPreset = parent.ctx.get('agentPresets')?.composedPreset(parent.ctx)
  return {
    ...parentHeader.cwd !== undefined ? { cwd: parentHeader.cwd } : {},
    ...agentPreset === undefined ? {} : { agentPreset },
    parentSession: parentHeader.id,
    isSeeded,
    // Navigation classification only; the descriptor remains the authority
    // for mode and continuation capability.
    origin: 'subagent',
    // Durable: the recursion budget must survive persistence and resume.
    delegationDepth: childDepth,
  }
}

/** The scoped composition a child agent's creation window applies. */
export interface ChildComposition {
  /** Per-child persona shadowing the deployment persona. */
  readonly persona?: string | undefined
  /** Per-child tool scoping. */
  readonly toolFilter?: ToolRestriction | undefined
}

/**
 * Model-facing delegation-scope statement for every in-process child. A
 * runtime-context contribution rather than a system-prompt section, so the
 * deployment's system prompt stays uniform across parents and children.
 */
export const SUBAGENT_DELEGATION_CONTEXT
  = 'You are a delegated subagent: your permission scope was fixed when you were started and cannot be '
    + 'widened from inside this session — operations that require approval are rejected automatically. '
    + 'When the task needs access beyond that scope, do not retry the denied operation; state the '
    + 'limitation in your reply so the delegating agent can handle it.'

/** Delegation-scope statement for a child whose approval questions reach the user. */
export const SUBAGENT_ASKING_CONTEXT
  = 'You are a delegated subagent. An operation that requires approval asks the user, who sees the question in '
    + 'the conversation that started you and may take a while to answer. When the user refuses, do not retry the '
    + 'operation or work around it; state the limitation in your reply so the delegating agent can handle it.'

/**
 * Compose one child inside its creation window: join its parent's preset,
 * register the fixed delegation-scope statement, then apply the child's own
 * shadowing persona section and tool restriction, all owned by the child's
 * scope and therefore invisible to its parent and siblings. Creation and cold
 * resume both pass through here.
 *
 * The join comes first and the child's own registrations second, which is the
 * order the layering already implies — the nearest scope wins a name, and a
 * per-child restriction intersects with everything its chain admits — but
 * stating it here keeps the two steps from being read as independent.
 *
 * The join and the per-child registrations live in ONE call because a child
 * composed without the join is exactly the defect this function exists to
 * prevent: with every model-facing row on the agent plane, a child that joins
 * no preset sees an empty tool registry and none of its parent's prompt
 * sections. Taking the parent as a parameter is what makes that omission
 * unrepresentable at the call sites.
 * @param childCtx - the child agent's scoped creation context.
 * @param parent - the delegating parent whose composition the child joins.
 * @param composition - the per-child persona and tool filter to install.
 */
export function applyChildComposition(
  childCtx: Context,
  parent: Agent,
  composition: ChildComposition,
): void {
  childCtx.get('agentPresets')?.composeFrom(childCtx, parent.ctx)
  childCtx.systemPrompt.context({
    name: 'subagent:delegation',
    order: childCtx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    text: ({ agent }) => agent !== undefined && childCtx.get('approval')?.overrideOf(agent.session) === 'ask'
      ? SUBAGENT_ASKING_CONTEXT
      : SUBAGENT_DELEGATION_CONTEXT,
  })
  if (composition.persona !== undefined) {
    childCtx.systemPrompt.section({
      name: 'deployment:persona-prefix',
      order: childCtx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      text: composition.persona,
    })
  }
  if (composition.toolFilter !== undefined) childCtx.tools.restrict(composition.toolFilter)
}

/** Policy seeded onto a child session's log at the delegation boundary. */
export interface DelegatedPolicyOverrides {
  /**
   * The sandbox mode the delegation names, else the parent session's explicit
   * override, else `undefined`.
   */
  readonly sandboxMode: SandboxMode | undefined
  /**
   * `undefined` without the approval capability. `'never'` rejects every ask of
   * the child; `'ask'` sends them to the user, and is used only when the
   * deployment sets `childApprovals: user`.
   */
  readonly approvalPolicy: ApprovalPolicy | undefined
  /** The parent's access preset, copied when the child asks the user under the parent's own access. */
  readonly preset?: string
  /** The parent's explicit autonomy level, copied under the same condition as {@link preset}. */
  readonly autonomy?: AutonomyLevel
  /** Per-turn limits of the child. */
  readonly limits?: TurnLimitsSpec | undefined
}

/** Sandbox modes from the narrowest to the widest. */
const ACCESS_ORDER: readonly SandboxMode[] = ['read-only', 'workspace-write', 'danger-full-access']

/** The smaller of two optional limits. */
function smaller(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Math.min(a, b)
}

/** Combine the limits a delegation names with the limits the user put on the parent; the smaller value wins. */
function combineLimits(
  requested: TurnLimitsSpec | undefined,
  parent: TurnLimitsSpec | undefined,
): TurnLimitsSpec | undefined {
  if (requested === undefined || parent === undefined) return requested ?? parent
  const minutes = smaller(requested.minutes, parent.minutes)
  const steps = smaller(requested.steps, parent.steps)
  const usd = smaller(requested.usd, parent.usd)
  return {
    ...minutes === undefined ? {} : { minutes },
    ...steps === undefined ? {} : { steps },
    ...usd === undefined ? {} : { usd },
    warnAt: requested.warnAt,
  }
}

/**
 * Capture the policy to seed into one delegation. Call synchronously before
 * the child start's first await: a later parent switch belongs to the
 * parent's future, not to this child. Deployment defaults and one-shot grants
 * are never captured.
 *
 * With `childApprovals: reject` (the default) every ask of the child is
 * rejected. With `childApprovals: user` the child keeps the parent's access
 * preset, autonomy level, and approval policy, so its questions reach the user
 * exactly where the parent's would. The exception is a parent that acts without
 * asking (Agent mode on Full access) and starts a child with narrower access:
 * that parent decides about its child, so the child's asks are rejected and the
 * parent widens the access itself.
 * @param parent - the delegating parent agent.
 * @param request - access and limits the delegation names.
 * @returns the policy to append to the child's log.
 * @throws {SubagentError} `ACCESS_WIDER_THAN_PARENT` when the requested access exceeds the parent's own.
 */
export function captureDelegatedPolicyOverrides(
  parent: Agent,
  request: DelegatedPolicyRequest = {},
): DelegatedPolicyOverrides {
  const { session } = parent
  const sandboxPolicy = parent.ctx.get('sandboxPolicy')
  const approval = parent.ctx.get('approval')
  const presets = parent.ctx.get('permissionPresets')
  const own = sandboxPolicy?.resolve({ session }).mode
  const { access } = request
  if (access !== undefined) {
    if (own === undefined) {
      throw new SubagentError('this deployment has no sandbox policy, so a subagent\'s access cannot be chosen', 'ACCESS_UNAVAILABLE')
    }
    if (ACCESS_ORDER.indexOf(access) > ACCESS_ORDER.indexOf(own)) {
      throw new SubagentError(
        `a subagent cannot have more access than you: you have "${own}", you asked for "${access}"`,
        'ACCESS_WIDER_THAN_PARENT',
      )
    }
  }
  const narrowed = access !== undefined && access !== own
  const limits = combineLimits(request.limits, presets?.limitsOf(session))
  const base = {
    sandboxMode: access ?? sandboxPolicy?.overrideOf(session),
    ...limits === undefined ? {} : { limits },
  }
  if (approval === undefined) return { ...base, approvalPolicy: undefined }
  const asksUser = parent.ctx.get('subagents')?.childApprovals === 'user'
  if (!asksUser || (narrowed && presets?.actsWithoutAsking(session) === true)) {
    return { ...base, approvalPolicy: 'never' }
  }
  const approvalPolicy = approval.effectivePolicy(session)
  const autonomy = approval.overrideAutonomyOf(session)
  const preset = narrowed ? undefined : presets?.current(session)
  return {
    ...base,
    approvalPolicy,
    ...autonomy === undefined ? {} : { autonomy },
    ...preset === undefined || presets?.names.includes(preset) !== true ? {} : { preset },
  }
}

/**
 * Append the captured delegation policy onto the child's own log as
 * `source: 'delegation'` events inside the unpublished creation window, so the
 * child's effective policy is reconstructable from its log alone. Appends land
 * after any fork seed, so fresh policy wins stale seed state; later child
 * switches still win over these events.
 * @param childSession - the unpublished child's session.
 * @param overrides - the policy captured at delegation.
 */
export function appendDelegatedPolicyOverrides(
  childSession: Session,
  overrides: DelegatedPolicyOverrides,
): void {
  if (overrides.preset !== undefined) {
    childSession.append('permission/preset', { preset: overrides.preset })
  }
  if (overrides.sandboxMode !== undefined) {
    childSession.append('sandbox/mode', { mode: overrides.sandboxMode, source: 'delegation' })
  }
  if (overrides.approvalPolicy !== undefined) {
    childSession.append('approval/policy', { policy: overrides.approvalPolicy, source: 'delegation' })
  }
  if (overrides.autonomy !== undefined) {
    childSession.append('approval/autonomy', { level: overrides.autonomy }, { ignorable: true })
  }
  if (overrides.limits !== undefined) {
    childSession.append('guard/limits', overrides.limits, { ignorable: true })
  }
}

/** Identity and lineage inputs shared by every in-process child creation. */
export interface ChildCreateInputs {
  /** The child's reserved session id. */
  readonly sessionId: SessionId
  /** The delegating parent agent. */
  readonly parent: Agent
  /** The resolved delegation depth. */
  readonly childDepth: number
  /** How many leading seed events came from the parent's log. */
  readonly lineageSeedLength: number
}
