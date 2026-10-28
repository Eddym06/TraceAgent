import { TraceGlyph, type TraceGlyphProps } from './brand/TraceGlyph.tsx'
import type { IconProps } from './icons/props.ts'

/** Props of {@link TraceAgentMark}: the icon props, plus optional glyph behaviour. */
export type TraceAgentMarkProps = IconProps
  & Pick<TraceGlyphProps, 'mode' | 'progress' | 'palette' | 'tone' | 'variant' | 'playKey' | 'paused' | 'title'>

/**
 * The TraceAgent mark used by the desktop icon and product chrome. It is the
 * {@link TraceGlyph} in a square box, so it can stand wherever a square icon did;
 * with no extra props it is the finished, static mark.
 * @param props.size - width and height in px (default 24).
 * @param props.className - extra class for layout placement.
 * @param props.mode - `logo`, `loader`, `beam` or `progress` to animate it.
 * @returns the brand mark svg.
 */
export function TraceAgentMark({ size = 24, className, ...glyph }: TraceAgentMarkProps) {
  return <TraceGlyph {...glyph} size={size} className={className} box="square" />
}
