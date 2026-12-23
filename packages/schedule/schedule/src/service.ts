/**
 * Host registration of the `schedule` projection alone. A composition that lists
 * Sessions mounts it so reminders appear before any preset has mounted the
 * Schedule tools; the registry counts both registrants of the one key.
 * @module
 */
import type { Context } from '@eddym06/cordis'
// Type-only: resolves ctx.sessionProjections for the optional child.
import type {} from '@eddym06/traceagent-session-projection'
import { scheduleProjectionDefinition } from './projection.ts'

/**
 * Host plugin body: keeps the `schedule` projection registered while mounted.
 * @param ctx - host context.
 */
export function apply(ctx: Context): void {
  ctx.inject(['sessionProjections'], (projectionCtx) => {
    projectionCtx.sessionProjections.register(scheduleProjectionDefinition)
  })
}
