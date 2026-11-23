/**
 * Pure types of the permission domain: the ONE home of the `permissions`
 * projection-key declaration plus its payload types, free of this package's
 * host-side value imports (cordis, schemastery). Two namespace projections
 * serve it — the package root re-export for host consumers, `./client` (the
 * browser half-entry's re-export) for client aggregates — with zero content
 * duplication.
 *
 * @module @eddym06/traceagent-permission-presets/types
 */

/** Three-level autonomy dial mode projected alongside permission presets. */
export type AutonomyDialLevel = 'stepwise' | 'guided' | 'autonomous'

/** Per-turn resource limits and warning threshold projected for the session. */
export interface TurnLimitsSpec {
  /** Maximum turn duration in minutes, when configured. */
  readonly minutes?: number
  /** Maximum model steps per turn, when configured. */
  readonly steps?: number
  /** Maximum estimated turn cost in USD, when configured. */
  readonly usd?: number
  /** Fraction of any configured limit (0.5..0.95, default 0.8) that triggers a one-time warning. */
  readonly warnAt: number
}

/** The select-option shape a presentation layer advertises for one preset (or for the derived `custom` state). */
export interface PresetOption {
  /** Stable option value: the table key, or `custom`. */
  value: string
  /** The display label. */
  name: string
  /** One user-facing sentence on what the value means; omitted when not configured. */
  description?: string
}

/**
 * Whole `permissions` projection value: every switchable preset in table
 * order (plus the derived current-only `custom` when the knobs match no
 * entry) and the effective current value.
 */
export interface PermissionSelect {
  /** Switchable presets, plus `custom` appended exactly while it is current. */
  options: PresetOption[]
  /** The effective current value: a preset table key, or `custom`. */
  currentValue: string
  /** Effective autonomy dial level for this session, when explicitly configured. */
  autonomy?: AutonomyDialLevel
  /** Active per-turn limits for this session, when configured. */
  limits?: TurnLimitsSpec
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * The session's permission select, folded from the three whole-value
     * knob events (`permission/preset`, `sandbox/mode`, `approval/policy`)
     * over the composition defaults. Key absence means no permission service
     * is composed — clients hide the control.
     */
    permissions: PermissionSelect
  }
}
