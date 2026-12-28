/**
 * User-facing permission presets over the independent sandbox-mode and
 * approval-policy knobs. A switch records the selected preset, then writes
 * changed knobs through their canonical setters. Execution, prompt narration,
 * and replay keep reading their knob folds. The preset event preserves user
 * intent when two presets share a bundle. The read side ships as the
 * `permissions` session projection; the write side ships as the
 * `/permission` command.
 *
 * @module ta-permission-presets
 */

import { Context, Service } from '@eddym06/cordis'
import { CommandDefinitionId } from '@eddym06/traceagent-commands/brand'
import z from '@eddym06/schemastery'
import { z as zod } from 'zod'
import type { Session, SessionEvent } from '@eddym06/traceagent-session'
import type { SandboxMode } from '@eddym06/traceagent-sandbox'
import { SANDBOX_MODES, setSandboxMode } from '@eddym06/traceagent-sandbox-policy'
// Side-effect type import: declaration-merges `ctx.shell` (the capability fact
// `sandboxMode` this service reads), without a value dependency on the seam.
import type {} from '@eddym06/traceagent-shell'
import type { ApprovalPolicy, AutonomyLevel } from '@eddym06/traceagent-user-approval'
import { APPROVAL_POLICIES, AUTONOMY_LEVELS, classifyApprovalRequest, setApprovalPolicy } from '@eddym06/traceagent-user-approval'
import type {} from '@eddym06/traceagent-settings'
// Type-only: resolves the optional projection, tool pre-execute, and command children.
import type {} from '@eddym06/traceagent-session-projection'
import type {} from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-commands'
import { DEFAULT_MANUAL_FREE_TOOLS, manualAsk, manualKeys } from './manual.ts'
import type { AutonomyDialLevel, PermissionSelect, PresetOption, TurnLimitsSpec } from './types.ts'

export type * from './types.ts'

declare module '@eddym06/cordis' {
  interface Context {
    permissionPresets: PermissionPresetService
  }
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Latest logged permission overrides and constructor-seed provenance. */
    permissions: PermissionProjectionState
  }
}

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /**
     * Records the selected preset as durable, log-only user intent. The knob
     * events follow in the same turn and control execution; this event stays
     * out of the model transcript and lets the permission projection unit
     * preserve a selection when bundles match.
     */
    'permission/preset': { preset: string }
    /**
     * Records per-turn resource limits and warning threshold (`ignorable: true`).
     */
    'guard/limits': TurnLimitsSpec
  }
}

/** One preset's sandbox/approval bundle and optional client presentation. */
export interface PresetSpec {
  /** The `sandbox/mode` value the preset writes through. */
  sandbox: SandboxMode
  /** The `approval/policy` value the preset writes through. */
  approval: ApprovalPolicy
  /** The display label a client shows for this preset; the raw table key when omitted. */
  name?: string
  /** One user-facing sentence on what the preset means; omitted when not configured. */
  description?: string
  /**
   * Which tool calls still ask while this preset is selected and the approval
   * policy is `ask`. `all` (the default) leaves every ask in place. `risky`
   * asks before high-risk calls (as `classifyApprovalRequest` grades them) and
   * before the user's confirm-before rules. `rules` asks only before the
   * confirm-before rules and lets every other call run.
   */
  asks?: PresetAsks
}

/** The ask scopes a preset may declare; see {@link PresetSpec.asks}. */
export type PresetAsks = 'all' | 'risky' | 'rules'

/** Every {@link PresetAsks} value, for config validation. */
export const PRESET_ASKS: readonly PresetAsks[] = ['all', 'risky', 'rules']

/**
 * Returned when effective knob values match no table entry. Clients may show
 * it as the current value, but it is never a switch target or event payload.
 */
export const CUSTOM_PRESET = 'custom'

/** Settings namespace carrying the default for future sessions. */
export const PERMISSION_SETTINGS_NAMESPACE = 'permission'

/**
 * The projection unit's knob state: the last seen value of each knob event,
 * null before an override (composition defaults apply at view time).
 */
export interface KnobState {
  /** Last `permission/preset` payload, or null. */
  preset: string | null
  /** Last `sandbox/mode` payload, or null. */
  sandbox: SandboxMode | null
  /** Last `approval/policy` payload, or null. */
  approval: ApprovalPolicy | null
  /** Last `approval/autonomy` payload, or null. */
  autonomy?: AutonomyDialLevel | null
  /** Last `guard/limits` payload, or null. */
  limits?: TurnLimitsSpec | null
}

/** Projection state for permission overrides and constructor-seed provenance. */
interface PermissionProjectionState extends KnobState {
  autonomy: AutonomyDialLevel | null
  limits: TurnLimitsSpec | null
  /** Whether the log contains a constructor-seed boundary. */
  seeded: boolean
  /** Manual questions still unanswered, by approval request id. */
  manualPending: Record<string, string[]>
  /** Tools and sites the user allowed in Manual mode in this conversation. */
  manualGranted: string[]
}

const turnLimitsSchema = zod.object({
  minutes: zod.number().positive().optional(),
  steps: zod.number().int().min(1).optional(),
  usd: zod.number().positive().optional(),
  warnAt: zod.number().min(0.5).max(0.95),
}).strict()

const permissionStateSchema: zod.ZodType<PermissionProjectionState> = zod.object({
  preset: zod.string().nullable(),
  sandbox: zod.union([
    zod.literal('read-only'),
    zod.literal('workspace-write'),
    zod.literal('danger-full-access'),
  ]).nullable(),
  approval: zod.union([zod.literal('ask'), zod.literal('never')]).nullable(),
  autonomy: zod.union([
    zod.literal('stepwise'),
    zod.literal('guided'),
    zod.literal('autonomous'),
  ]).nullable(),
  limits: turnLimitsSchema.nullable(),
  seeded: zod.boolean(),
  manualPending: zod.record(zod.string(), zod.array(zod.string())),
  manualGranted: zod.array(zod.string()),
}).strict() as unknown as zod.ZodType<PermissionProjectionState>

/** State for the empty log: every knob at its composition default. */
const EMPTY_KNOBS: PermissionProjectionState = {
  preset: null,
  sandbox: null,
  approval: null,
  autonomy: null,
  limits: null,
  seeded: false,
  manualPending: {},
  manualGranted: [],
}

/** Tools that always require human confirmation before execution under `stepwise` autonomy. */
const STEPWISE_GATED_TOOLS: ReadonlySet<string> = new Set([
  'write', 'edit', 'replace_lines', 'delete', 'multi_file_edit', 'patch',
  'ast_replace', 'codemod', 'move_file', 'copy_file', 'bash', 'pwsh', 'run_code', 'run_chain', 'bisect', 'ci_doctor',
  'probe', 'perf_profile', 'test_impact', 'env_doctor', 'envylock_run', 'envylock_http', 'envylock_test',
  'preview_change',
])

/** Shell tools whose command text the confirm rules read. */
const SHELL_TOOLS: ReadonlySet<string> = new Set([
  'bash', 'pwsh', 'run_chain', 'bisect', 'perf_profile', 'test_impact', 'envylock_run', 'preview_change',
])

/** Tools asked about once for the whole call; the shell calls they dispatch underneath ask nothing more. */
const ONE_APPROVAL_TOOLS: ReadonlySet<string> = new Set([
  'run_chain', 'bisect', 'ci_doctor', 'probe', 'perf_profile', 'test_impact', 'env_doctor', 'envylock_run',
])

/**
 * The command text a confirm rule reads: `command` for bash and pwsh, every
 * step's command for run_chain (one line each), so a push or a delete hidden in
 * the middle of a chain still asks before the chain starts, bisect's command
 * with its setup command, the commands perf_profile, envylock_run, and preview_change run, and the runner test_impact is given.
 */
function shellCommandText(args: unknown): string {
  const { command, steps, setup } = (args ?? {}) as { command?: unknown; steps?: unknown; setup?: unknown }
  if (typeof command === 'string') return typeof setup === 'string' ? `${setup}\n${command}` : command
  if (!Array.isArray(steps)) return ''
  return steps
    .map(step => (step as { command?: unknown } | null)?.command)
    .filter((text): text is string => typeof text === 'string')
    .join('\n')
}

const LIMITS_USAGE = 'usage: /limits [minutes=<n>] [steps=<n>] [usd=<n>] [warn=<50..95>] | clear'

function formatLimitsSummary(limits: TurnLimitsSpec): string {
  const parts: string[] = []
  if (limits.minutes !== undefined) parts.push(`${limits.minutes} min`)
  if (limits.steps !== undefined) parts.push(`${limits.steps} steps`)
  if (limits.usd !== undefined) parts.push(`$${limits.usd.toFixed(2)}`)
  parts.push(`warn ${Math.round(limits.warnAt * 100)}%`)
  return `limits ${parts.join(' · ')}`
}

function parseLimitsInput(
  rawInput: string,
): { ok: true; value: TurnLimitsSpec | 'clear' } | { ok: false; error: string } {
  const trimmed = rawInput.trim()
  if (trimmed === 'clear' || trimmed === 'off') return { ok: true, value: 'clear' }
  const tokens = trimmed.split(/\s+/)
  let minutes: number | undefined
  let steps: number | undefined
  let usd: number | undefined
  let warnAt = 0.8
  for (const token of tokens) {
    const match = /^(minutes|steps|usd|warn)=([^\s]+)$/i.exec(token)
    if (match === null) return { ok: false, error: LIMITS_USAGE }
    const key = (match[1] as string).toLowerCase()
    const rawVal = Number(match[2])
    if (!Number.isFinite(rawVal)) return { ok: false, error: LIMITS_USAGE }
    if (key === 'minutes') {
      if (rawVal <= 0) return { ok: false, error: 'minutes must be greater than 0' }
      minutes = rawVal
    } else if (key === 'steps') {
      if (!Number.isInteger(rawVal) || rawVal < 1) return { ok: false, error: 'steps must be a positive integer' }
      steps = rawVal
    } else if (key === 'usd') {
      if (rawVal <= 0) return { ok: false, error: 'usd must be greater than 0' }
      usd = rawVal
    } else {
      const normalized = rawVal > 1 ? rawVal / 100 : rawVal
      if (normalized < 0.5 || normalized > 0.95) return { ok: false, error: 'warn must be between 50% and 95%' }
      warnAt = normalized
    }
  }
  if (minutes === undefined && steps === undefined && usd === undefined) {
    return { ok: false, error: LIMITS_USAGE }
  }
  return {
    ok: true,
    value: {
      ...(minutes === undefined ? {} : { minutes }),
      ...(steps === undefined ? {} : { steps }),
      ...(usd === undefined ? {} : { usd }),
      warnAt,
    },
  }
}

/**
 * One-event permission-state transition (the projection unit's `apply`). Unrelated
 * events return the same reference — the registry's change gate.
 * @param state - the folded knob state before `event`.
 * @param event - one committed session event.
 * @returns the next state; the same reference when the event is unrelated.
 */
function applyPermissionEvent(
  state: PermissionProjectionState,
  event: SessionEvent,
): PermissionProjectionState {
  switch (event.type) {
    case 'permission/preset':
      return { ...state, preset: event.data.preset }
    case 'sandbox/mode':
      return { ...state, sandbox: event.data.mode }
    case 'approval/policy':
      return { ...state, approval: event.data.policy }
    case 'approval/autonomy':
      return { ...state, autonomy: event.data.level }
    case 'guard/limits':
      return {
        ...state,
        limits: event.data.minutes === undefined
          && event.data.steps === undefined
          && event.data.usd === undefined
          ? null
          : event.data,
      }
    case 'approval/asked': {
      const keys = manualKeys(event.data.reason)
      return keys.length === 0 ? state : { ...state, manualPending: { ...state.manualPending, [event.data.id]: keys } }
    }
    case 'approval/decided': {
      const keys = state.manualPending[event.data.id]
      if (keys === undefined) return state
      const { [event.data.id]: _answered, ...manualPending } = state.manualPending
      const manualGranted = event.data.outcome === 'allowed-once'
        ? [...new Set([...state.manualGranted, ...keys])]
        : state.manualGranted
      return { ...state, manualPending, manualGranted }
    }
    case 'session/end-seed':
      return { ...state, seeded: true }
    default:
      return state
  }
}

/** Actions that always prompt for confirmation even in autonomous Agent mode. */
export interface ConfirmBeforeRules {
  /** Prompt before running `git push`. */
  gitPush: boolean
  /** Prompt before deleting files (`delete` tool or destructive shell delete). */
  deleteFiles: boolean
  /** Prompt before running shell commands (`bash` / `pwsh`). */
  externalCommands: boolean
}

const DEFAULT_CONFIRM_BEFORE: ConfirmBeforeRules = {
  gitPush: true,
  deleteFiles: false,
  externalCommands: false,
}

function confirmRuleReason(
  toolName: string,
  args: unknown,
  rules: Partial<ConfirmBeforeRules> | undefined,
): { readonly reason: string; readonly reasonCode: string } | undefined {
  const effective = { ...DEFAULT_CONFIRM_BEFORE, ...rules }
  const isShell = SHELL_TOOLS.has(toolName)
  const commandText = isShell ? shellCommandText(args) : ''
  if (effective.gitPush && isShell && /\bgit\s+push\b/i.test(commandText)) {
    return { reason: 'Confirmation required before running git push (Settings -> Permission)', reasonCode: 'confirm.gitPush' }
  }
  if (effective.deleteFiles && (toolName === 'delete' || (isShell && /\b(rm|rmdir|del|erase|remove-item)\b/i.test(commandText)))) {
    return { reason: 'Confirmation required before deleting files (Settings -> Permission)', reasonCode: 'confirm.deleteFiles' }
  }
  if (effective.externalCommands && isShell) {
    return { reason: 'Confirmation required before running shell commands (Settings -> Permission)', reasonCode: 'confirm.shell' }
  }
  return undefined
}

/**
 * The question Semi access asks before one tool call, or undefined when the
 * call runs without asking. A call is risky when `classifyApprovalRequest`
 * grades it high: a high-risk tool, or a shell command that pushes, deletes
 * recursively, reaches the network, or resets history.
 * @param toolName - the tool about to run.
 * @param args - the tool's arguments; a shell tool's `command` is graded.
 * @returns the approval reason, or undefined for a call that needs no question.
 */
function riskyCallReason(toolName: string, args: unknown): string | undefined {
  const command = typeof (args as { command?: unknown } | undefined)?.command === 'string'
    ? (args as { command: string }).command
    : ''
  const reason = command === '' ? `Run ${toolName}` : `Run ${command}`
  return classifyApprovalRequest({ toolName, reason }).risk === 'high' ? reason : undefined
}

/** The live agent the approval service's policy writer takes. */
type LiveAgent = Parameters<Context['approval']['setPolicy']>[0]

/** Picks a fresh session's first preset, or answers undefined to defer to the saved default. */
export type InitialPresetProvider = (session: Session) => string | undefined

/** User setting resolved when a new session receives its initial permission. */
export interface PermissionSettings {
  /** Preset pinned into a newly created session. */
  defaultPreset: string
  /** Actions that always prompt for confirmation even in autonomous Agent mode. */
  confirmBefore?: ConfirmBeforeRules
}

/** The {@link PermissionPresetService} config: preset table and composition default. */
export interface Config {
  /**
   * The preset table: name → knob bundle. Defaults to `workspace-write`
   * (workspace-write + ask) and `danger-full-access` (danger-full-access +
   * never). The name `custom` is reserved for the derived not-a-preset state.
   */
  presets?: Record<string, PresetSpec>
  /**
   * Default for new sessions. When omitted, the preset matching the composed
   * sandbox and approval defaults is used.
   */
  defaultPreset?: string
  /** Tools Manual mode never asks about. Defaults to {@link DEFAULT_MANUAL_FREE_TOOLS}. */
  manualFreeTools?: string[]
}

/**
 * Owns the deployment's permission presets and their write path. Requires a
 * confining `ctx.shell` executor and `ctx.approval`; unmatched knob values are
 * reported as {@link CUSTOM_PRESET}, not an error.
 */
export class PermissionPresetService extends Service {
  // Inline schema call: the config catalog walks `static Config` statically.
  static Config: z<Config> = z.object({
    presets: z.dict(z.object({
      sandbox: z.union(SANDBOX_MODES as SandboxMode[]).required(),
      approval: z.union(APPROVAL_POLICIES as ApprovalPolicy[]).required(),
      name: z.string(),
      description: z.string(),
      asks: z.union(PRESET_ASKS as PresetAsks[]),
    })).default({
      'workspace-write': {
        sandbox: 'workspace-write', approval: 'ask', asks: 'all',
        name: 'workspace-write', description: 'Write inside the workspace and permitted temporary directories; wider retries require approval.',
      },
      'danger-full-access': {
        sandbox: 'danger-full-access', approval: 'never', asks: 'all',
        name: 'danger-full-access', description: 'Full file access without approval prompts.',
      },
    }),
    defaultPreset: z.string(),
    manualFreeTools: z.array(z.string()).default([...DEFAULT_MANUAL_FREE_TOOLS]),
  })

  static inject = ['shell', 'approval', 'sessions', 'sessionProjections']

  private readonly presets: Record<string, PresetSpec>
  private defaultSettings: () => PermissionSettings
  private readonly initialProviders = new Set<InitialPresetProvider>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'permissionPresets')
    // The schema defaulted the table — the cast records that runtime fact.
    this.presets = config.presets as Record<string, PresetSpec>
    if (CUSTOM_PRESET in this.presets) {
      throw new Error(`permission: "${CUSTOM_PRESET}" is reserved for the derived not-a-preset state and cannot name a table entry`)
    }
    if (ctx.shell.sandboxMode === undefined) {
      throw new Error('permission: the mounted bash executor does not confine (no sandboxMode) — presets bundle a sandbox mode, so composing this plugin over an unconfined executor is a misconfiguration')
    }
    const inferredDefault = this.derive(EMPTY_KNOBS)
    const defaultPreset = config.defaultPreset ?? inferredDefault
    if (defaultPreset === CUSTOM_PRESET) {
      throw new Error('permission: composed sandbox and approval defaults match no preset; configure defaultPreset explicitly')
    }
    this.resolve(defaultPreset)
    const baseSettings: PermissionSettings = { defaultPreset, confirmBefore: DEFAULT_CONFIRM_BEFORE }
    this.defaultSettings = () => baseSettings
    const presetChoices = this.names.map((name) => {
      const choice = z.const(name)
      const label = this.presets[name]?.name
      return label === undefined ? choice : choice.description(label)
    })
    const settingsSchema: z<PermissionSettings> = z.object({
      defaultPreset: z.union(presetChoices).required(),
      confirmBefore: z.object({
        gitPush: z.boolean().default(true),
        deleteFiles: z.boolean().default(false),
        externalCommands: z.boolean().default(false),
      }).default(DEFAULT_CONFIRM_BEFORE),
    })
    ctx.inject(['settings'], (settingsCtx) => {
      settingsCtx.settings.installSection(ctx, PERMISSION_SETTINGS_NAMESPACE, settingsSchema, baseSettings, {
        setSource: (current) => {
          this.defaultSettings = current
        },
        // The source thunk reads the latest scope snapshot at session creation;
        // no process-level registration needs replacement on change.
        onChange: () => {},
      })
    })

    // zod `.optional()` types the key `string | undefined` while the domain
    // says `description?: string`; on the JSON wire the two serialize
    // identically (absent), so the cast records exactly that
    // exactOptionalPropertyTypes widening (the Wire<T> precedent).
    const selectSchema = zod.object({
      options: zod.array(zod.object({
        value: zod.string().min(1),
        name: zod.string().min(1),
        description: zod.string().optional(),
      })),
      currentValue: zod.string().min(1),
      autonomy: zod.union([
        zod.literal('stepwise'),
        zod.literal('guided'),
        zod.literal('autonomous'),
      ]).optional(),
      limits: turnLimitsSchema.optional(),
    }) as unknown as zod.ZodType<PermissionSelect>
    ctx.sessionProjections.register({
      key: 'permissions',
      stateVersion: 4,
      stateSchema: permissionStateSchema,
      init: () => ({ ...EMPTY_KNOBS }),
      apply: applyPermissionEvent,
      wire: { viewSchema: selectSchema, view: state => this.selectFor(state) },
    })
    // A run_chain, bisect, ci_doctor, probe, perf_profile, test_impact, env_doctor, or envylock_run call is asked about once,
    // for the whole call, before it starts; the shell calls it dispatches underneath skip the step-by-step and confirm-before asks so one
    // call is one approval. The sandbox and the approval service's own policy still apply to each.
    const runningChains = new Set<string>()
    const manualFree = new Set(config.manualFreeTools ?? DEFAULT_MANUAL_FREE_TOOLS)
    ctx.on('tools/result', (exec) => {
      if (ONE_APPROVAL_TOOLS.has(exec.name)) runningChains.delete(exec.callId)
    })
    ctx.on('tools/pre-execute', async (exec, next) => {
      if (exec.agent === undefined) return next()
      if (ONE_APPROVAL_TOOLS.has(exec.name) && exec.parent === undefined) runningChains.add(exec.callId)
      else if (exec.parent !== undefined && runningChains.has(exec.rootCallId) && (exec.name === 'bash' || exec.name === 'pwsh')) return next()
      const state = this.permissionState(exec.agent.session)
      const projected = this.ctx.sessionProjections.snapshot(exec.agent.session).values as Record<string, unknown>
      const manual = projected.agentPreset === 'manual'
      const asksUser = this.effectiveApproval(state) === 'ask'
      const child = exec.agent.session.header.origin === 'subagent'
      // A child whose asks are rejected cannot ask anyone, so under Manual it only reads; the lead agent does the rest and asks.
      if (manual && child && !asksUser && !manualFree.has(exec.name)) {
        return { kind: 'deny', reason: `Manual mode: a subagent may only read. Report back and let the lead agent run ${exec.name}.` }
      }
      const rule = confirmRuleReason(exec.name, exec.arguments, this.defaultSettings().confirmBefore)
      // The user's confirm-before rules bind a child with narrower access too, although its own asks are rejected.
      if (rule !== undefined && child && !asksUser && this.derive(state) === CUSTOM_PRESET) {
        return { kind: 'deny', reason: `${rule.reason}. A subagent cannot ask here: report back and let the lead agent run it.` }
      }
      if (!asksUser) return next()
      if (rule !== undefined) {
        const decision = await next()
        return decision.kind === 'allow' ? { kind: 'ask', ...rule } : decision
      }
      if (manual) {
        const first = manualAsk(exec.name, exec.arguments, state.manualGranted, manualFree)
        if (first !== undefined) {
          const decision = await next()
          return decision.kind === 'deny' ? decision : { kind: 'ask', ...first }
        }
      }
      const configured = this.presets[this.derive(state)]?.asks ?? 'all'
      // Manual keeps the high-risk question even on Full access.
      const asks = manual && configured === 'rules' ? 'risky' : configured
      if (asks === 'rules') {
        // Full access: the confirm-before rules above are the only questions left.
        const decision = await next()
        return decision.kind === 'ask' ? { kind: 'allow' } : decision
      }
      if (asks === 'risky') {
        const decision = await next()
        if (decision.kind === 'ask') {
          // Only Full access reads another project's conversations or writes to another session without the user.
          return decision.reasonCode?.startsWith('sessions.') === true || classifyApprovalRequest({ toolName: exec.name, reason: decision.reason ?? '' }).risk === 'high'
            ? decision
            : { kind: 'allow' }
        }
        if (decision.kind !== 'allow') return decision
        const risky = riskyCallReason(exec.name, exec.arguments)
        return risky === undefined ? decision : { kind: 'ask', reason: risky, reasonCode: 'semi.risky' }
      }
      if (!STEPWISE_GATED_TOOLS.has(exec.name) || this.effectiveAutonomy(state) !== 'stepwise') return next()
      const decision = await next()
      return decision.kind === 'allow'
        ? { kind: 'ask', reason: `step-by-step autonomy requires approval before running ${exec.name}` }
        : decision
    })
    ctx.on('session/created', (session) => {
      this.pinInitialPermission(session)
    })
    for (const session of ctx.sessions.list()) {
      this.pinInitialPermission(session)
    }

    // The /permission command: the one write path a web client uses (the
    // popup contribution submits the picked preset as this line). The child
    // activates only when a command registry is composed.
    ctx.inject(['commands'], (commandCtx) => {
      commandCtx.commands.register({
        definitionId: CommandDefinitionId('@eddym06/traceagent-permission-presets'),
        name: 'permission',
        description: 'Switch the permission preset (sandbox mode + approval policy)',
        input: { hint: '<preset>' },
        // No settlement text labels its value with this command's own name: a
        // surface that renders `name · text` (the web command row) would
        // otherwise read `permission · Permission preset: workspace-write.`
        handler: ({ agent, rawInput }) => {
          const name = rawInput.trim()
          if (name === '') {
            return { kind: 'success', text: `current preset ${this.current(agent.session)} (available: ${this.names.join(', ')})` }
          }
          if (!this.names.includes(name)) {
            return { kind: 'error', text: `unknown preset "${name}" (available: ${this.names.join(', ')})` }
          }
          this.apply(agent.session, name, (policy) => { this.ctx.approval.setPolicy(agent, policy) })
          this.rememberChoice(name)
          return { kind: 'success', text: `preset ${name}` }
        },
      })

      commandCtx.commands.register({
        definitionId: CommandDefinitionId('@eddym06/traceagent-permission-presets/autonomy'),
        name: 'autonomy',
        description: 'Switch the session autonomy dial level (stepwise, guided, or autonomous)',
        input: { hint: '<stepwise|guided|autonomous>' },
        handler: ({ agent, rawInput }) => {
          const level = rawInput.trim()
          if (level === '') {
            const current = this.effectiveAutonomy(this.permissionState(agent.session))
            return { kind: 'success', text: `current autonomy ${current} (available: ${AUTONOMY_LEVELS.join(', ')})` }
          }
          if (!AUTONOMY_LEVELS.includes(level as AutonomyLevel)) {
            return { kind: 'error', text: `unknown autonomy "${level}" (available: ${AUTONOMY_LEVELS.join(', ')})` }
          }
          const target = level as AutonomyLevel
          const knobs = this.permissionState(agent.session)
          if (this.effectiveApproval(knobs) === 'never') {
            if (this.names.includes('workspace-write')) {
              this.apply(agent.session, 'workspace-write', (policy) => { this.ctx.approval.setPolicy(agent, policy) })
            } else {
              this.ctx.approval.setPolicy(agent, 'ask')
            }
          }
          this.ctx.approval.setAutonomy(agent, target)
          return { kind: 'success', text: `autonomy ${target}` }
        },
      })

      commandCtx.commands.register({
        definitionId: CommandDefinitionId('@eddym06/traceagent-permission-presets/limits'),
        name: 'limits',
        description: 'Configure per-turn time, step, and USD cost limits with a warning threshold',
        input: { hint: '[minutes=<n>] [steps=<n>] [usd=<n>] [warn=<50..95>] | clear' },
        handler: ({ agent, rawInput }) => {
          const trimmed = rawInput.trim()
          if (trimmed === '') {
            const current = this.permissionState(agent.session).limits
            return {
              kind: 'success',
              text: current === null ? 'no turn limits configured' : formatLimitsSummary(current),
            }
          }
          const parsed = parseLimitsInput(trimmed)
          if (!parsed.ok) return { kind: 'error', text: parsed.error }
          if (parsed.value === 'clear') {
            agent.session.append('guard/limits', { warnAt: 0.8 }, { ignorable: true })
            return { kind: 'success', text: 'turn limits cleared' }
          }
          agent.session.append('guard/limits', parsed.value, { ignorable: true })
          return { kind: 'success', text: formatLimitsSummary(parsed.value) }
        },
      })
    })

    // The /sandbox command is the non-web read path for the grants the composer
    // panel lists; it exists only beside a policy owner that can revoke them.
    ctx.inject(['commands', 'sandboxPolicy'], (commandCtx) => {
      commandCtx.commands.register({
        definitionId: CommandDefinitionId('@eddym06/traceagent-permission-presets/sandbox'),
        name: 'sandbox',
        description: 'List or revoke outside-workspace read approvals for this session',
        input: { hint: '[revoke <directory>]' },
        handler: ({ agent, rawInput }) => {
          const input = rawInput.trim()
          const grants = commandCtx.sandboxPolicy.readGrants(agent.session)
          if (input === '' || input === 'list') {
            return grants.length === 0
              ? { kind: 'success', text: 'no approved folders' }
              : { kind: 'success', text: `approved folders: ${grants.join(', ')}` }
          }
          const match = /^revoke\s+(.+)$/i.exec(input)
          if (match === null) {
            return { kind: 'error', text: 'usage: /sandbox [revoke <directory>]' }
          }
          // The regex requires at least one character after `revoke`.
          const directory = (match[1] as string).trim().replace(/^"(.*)"$/, '$1')
          return commandCtx.sandboxPolicy.revokeRead(agent.session, directory)
            ? { kind: 'success', text: `revoked ${directory}` }
            : { kind: 'error', text: `not an approved folder: ${directory}` }
        },
      })
    })
  }

  /**
   * Persist an explicit user choice as the default for new sessions, so a
   * person who picks Full access keeps it until they pick something else.
   * Best effort: a missing settings service or a failed write only means the
   * choice applies to this session alone.
   */
  private rememberChoice(name: string): void {
    if (this.defaultPreset === name) return
    const settings = this.ctx.get('settings')
    if (settings === undefined) return
    settings.update(PERMISSION_SETTINGS_NAMESPACE, { defaultPreset: name }).catch((error: unknown) => {
      this.ctx.logger.warn('permission: could not remember the chosen preset as the default: %o', error)
    })
  }

  /**
   * The advertised preset names, in the preset table's declaration order.
   * @returns every switchable preset name.
   */
  get names(): readonly string[] {
    return Object.keys(this.presets)
  }

  /**
   * The preset currently selected as the default for future sessions.
   * @returns the resolved settings value, or the composition default without
   * a mounted settings provider.
   */
  get defaultPreset(): string {
    return this.defaultSettings().defaultPreset
  }

  private permissionState(session: Session): PermissionProjectionState {
    const state = this.ctx.sessionProjections.stateOf(session, 'permissions')
    if (state === undefined) throw new Error('permission: permissions session projection is not registered')
    return state
  }

  /**
   * Resolve the preset matching the effective knob values. A still-matching
   * last selection wins shared-bundle ties; otherwise the first table match
   * wins, or {@link CUSTOM_PRESET} when no entry matches.
   * @param session - the session whose knob state is read.
   * @returns the effective preset name, or `custom` when nothing matches.
   */
  current(session: Session): string {
    return this.derive(this.permissionState(session))
  }

  /**
   * Whether the session's agent runs its tools without asking the user: Full
   * access outside Manual mode. The user's confirm-before rules still ask.
   * @param session - the session whose access is read.
   * @returns true when the agent decides on its own.
   */
  actsWithoutAsking(session: Session): boolean {
    const state = this.permissionState(session)
    if (this.effectiveApproval(state) !== 'ask') return true
    const values = this.ctx.sessionProjections.snapshot(session).values as Record<string, unknown>
    return values.agentPreset !== 'manual' && this.presets[this.derive(state)]?.asks === 'rules'
  }

  /**
   * The per-turn limits the user set on a session.
   * @param session - the session whose limits are read.
   * @returns the limits, or `undefined` when none are set.
   */
  limitsOf(session: Session): TurnLimitsSpec | undefined {
    return this.permissionState(session).limits ?? undefined
  }

  private effectiveApproval(state: KnobState): ApprovalPolicy {
    return state.approval ?? this.ctx.approval.config.policy ?? 'ask'
  }

  private effectiveAutonomy(state: KnobState): AutonomyLevel {
    return state.autonomy ?? this.ctx.approval.config.autonomy ?? 'autonomous'
  }

  /** Resolve the preset for one folded knob state (the shared mathematics of `current` and the projection unit). */
  private derive(state: KnobState): string {
    const sandbox = state.sandbox ?? this.ctx.shell.sandboxMode
    const approval = this.effectiveApproval(state)
    const matches = (spec: PresetSpec): boolean => spec.sandbox === sandbox && spec.approval === approval
    if (state.preset !== null) {
      const spec = this.presets[state.preset]
      if (spec !== undefined && matches(spec)) return state.preset
    }
    for (const [name, spec] of Object.entries(this.presets)) {
      if (matches(spec)) return name
    }
    return CUSTOM_PRESET
  }

  /**
   * Build the whole select value for one folded knob state: every table
   * option in declaration order, `custom` appended exactly while derived.
   * @param state - the folded knob overrides.
   * @returns the `permissions` projection payload.
   */
  selectFor(state: KnobState): PermissionSelect {
    const currentValue = this.derive(state)
    const autonomy = state.autonomy ?? undefined
    const limits = state.limits ?? undefined
    return {
      options: [
        ...this.names.map(name => this.optionOf(name)),
        ...currentValue === CUSTOM_PRESET ? [this.optionOf(CUSTOM_PRESET)] : [],
      ],
      currentValue,
      ...(autonomy === undefined ? {} : { autonomy }),
      ...(limits === undefined ? {} : { limits }),
    }
  }

  /**
   * Resolve a preset's knob bundle.
   * @param name - the preset name to resolve.
   * @returns the configured bundle.
   * @throws when `name` is not in the table.
   */
  resolve(name: string): PresetSpec {
    const spec = this.presets[name]
    if (spec === undefined) {
      throw new Error(`permission: unknown preset "${name}" (known: ${Object.keys(this.presets).join(', ')})`)
    }
    return spec
  }

  /**
   * Build the client option for a table entry or {@link CUSTOM_PRESET}. A
   * missing label falls back to the table key.
   * @param name - a table key, or `custom`.
   * @returns the option a client renders.
   * @throws when `name` is neither a table key nor `custom`.
   */
  optionOf(name: string): PresetOption {
    if (name === CUSTOM_PRESET) {
      return { value: CUSTOM_PRESET, name: 'Custom', description: 'Current sandbox and approval settings do not match a preset.' }
    }
    const spec = this.resolve(name)
    return { value: name, name: spec.name ?? name, ...spec.description !== undefined ? { description: spec.description } : {} }
  }

  /**
   * Record a changed preset, then update each changed knob through its own
   * setter. Selecting the effective preset again appends nothing.
   * @param session - the session the switch belongs to.
   * @param name - the preset to switch to; unknown names throw.
   */
  set(session: Session, name: string): void {
    this.apply(session, name, (policy) =>{  setApprovalPolicy(session, policy) })
  }

  /**
   * Apply one preset to a live agent, the same write the `/permission`
   * command makes, without changing the saved default.
   * @param agent - the agent whose session and approval policy change.
   * @param name - a preset table key.
   * @throws when `name` is not in the table.
   */
  applyLive(agent: LiveAgent, name: string): void {
    this.apply(agent.session, name, (policy) => { this.ctx.approval.setPolicy(agent, policy) })
  }

  /**
   * Let another plugin choose a fresh session's first preset, before the
   * saved default. The agent-presets roster uses this to start each mode on
   * the access the user saved for it. An answer that is not a table key is
   * ignored.
   * @param provider - returns a preset name for the session, or undefined.
   * @returns a disposer that removes the provider.
   */
  provideInitialPreset(provider: InitialPresetProvider): () => void {
    this.initialProviders.add(provider)
    return () => { this.initialProviders.delete(provider) }
  }

  /** The first provider answer that names a table entry, else the saved default. */
  private initialPresetFor(session: Session): string {
    for (const provider of this.initialProviders) {
      const name = provider(session)
      if (name !== undefined && name in this.presets) return name
    }
    return this.defaultPreset
  }

  /** Apply one preset with the caller-selected live or initialization policy writer. */
  private apply(session: Session, name: string, setApproval: (policy: ApprovalPolicy) => void): void {
    const spec = this.resolve(name)
    if (this.current(session) !== name) {
      session.append('permission/preset', { preset: name })
    }
    const knobs = this.permissionState(session)
    if (spec.sandbox !== (knobs.sandbox ?? this.ctx.shell.sandboxMode)) {
      setSandboxMode(session, spec.sandbox)
    }
    if (spec.approval !== this.effectiveApproval(knobs)) {
      setApproval(spec.approval)
    }
  }

  /**
   * Fill every missing permission fact before a session is published. A
   * genuinely fresh session uses the current user default; seeded or partially
   * initialized sessions preserve their effective knob values and only gain
   * the missing durable facts.
   */
  private pinInitialPermission(session: Session): void {
    const state = this.permissionState(session)
    const selected = state.preset
    const sandbox = state.sandbox
    const approval = state.approval
    const seeded = state.seeded
    if (selected === null && sandbox === null && approval === null && !seeded) {
      const name = this.initialPresetFor(session)
      const spec = this.resolve(name)
      session.append('permission/preset', { preset: name })
      setSandboxMode(session, spec.sandbox)
      setApprovalPolicy(session, spec.approval)
      return
    }

    const effective = this.derive(state)
    if (selected === null && effective !== CUSTOM_PRESET) {
      session.append('permission/preset', { preset: effective })
    }
    if (sandbox === null) {
      setSandboxMode(session, this.ctx.shell.sandboxMode as SandboxMode)
    }
    if (approval === null) {
      setApprovalPolicy(session, this.ctx.approval.config.policy ?? 'ask')
    }
  }
}

export default PermissionPresetService
