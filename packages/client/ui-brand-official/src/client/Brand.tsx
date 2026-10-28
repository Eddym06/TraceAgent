import { BrandWordmark, TraceAgentMark } from '@eddym06/traceagent-client-ui-primitives'
import type { SidebarBrandMarkOwnerProps } from '@eddym06/traceagent-client-ui-sidebar/client'

/**
 * Render the official mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the TraceAgent mark, filled with the current foreground color.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <TraceAgentMark size={size} />
}

/**
 * Render the official name artwork without its independently slotted mark.
 * @returns the official name wordmark.
 */
export function OfficialBrandName() {
  return <BrandWordmark includeMark={false} size={28} />
}
