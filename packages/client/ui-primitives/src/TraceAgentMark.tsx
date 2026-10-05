import { FishLogo } from './FishLogo.tsx'
import type { IconProps } from './icons/props.ts'

/**
 * The TraceAgent mark used by the desktop icon and product chrome. It renders
 * the one official geometry and ink that {@link FishLogo} owns.
 * @param props.size - width in px (default 24; height keeps the 130:90 ratio).
 * @param props.className - extra class for layout placement.
 * @returns the brand mark svg.
 */
export function TraceAgentMark({ size = 24, className }: IconProps) {
  return <FishLogo size={size} className={className} />
}
