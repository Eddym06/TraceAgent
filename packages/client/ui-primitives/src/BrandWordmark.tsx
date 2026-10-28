import { TraceGlyph } from './brand/TraceGlyph.tsx'
import type { IconProps } from './icons/props.ts'

/** Display options for the official brand wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading glyph; defaults to true. */
  includeMark?: boolean | undefined
}

/** Wordmark text; kept in one place so a rename is a one-line change. */
export const BRAND_WORDMARK_TEXT = 'TraceAgent'

/**
 * Geometry of the wordmark in its own units (the frame is `height` tall): the glyph
 * at the left, then the lettering. Exported so the asset generator draws the same
 * wordmark as a standalone file.
 */
export const BRAND_WORDMARK_LAYOUT = {
  height: 24,
  mark: { x: 0, width: 36 },
  text: { x: 44, width: 106, fontSize: 19 },
} as const

const HEIGHT = BRAND_WORDMARK_LAYOUT.height
const MARK = BRAND_WORDMARK_LAYOUT.mark
const TEXT = BRAND_WORDMARK_LAYOUT.text

/**
 * Render the full brand wordmark: the glyph followed by the name in the interface
 * face. The lettering is fitted to a fixed width, so the wordmark keeps its
 * proportions whichever face the page resolves.
 * @param props.size - height in px (default 24; width follows the selected artwork).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading glyph.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = HEIGHT, className, includeMark = true }: BrandWordmarkProps) {
  const left = includeMark ? MARK.x : TEXT.x
  const width = TEXT.x + TEXT.width - left
  return (
    <svg
      width={(size * width) / HEIGHT}
      height={size}
      className={className}
      viewBox={`${left} 0 ${width} ${HEIGHT}`}
      fill="none"
      aria-hidden="true"
    >
      {includeMark && (
        <g transform={`translate(${MARK.x} ${(HEIGHT - MARK.width * 0.65) / 2})`}>
          <TraceGlyph size={MARK.width} />
        </g>
      )}
      <text
        x={TEXT.x}
        y={HEIGHT / 2}
        dominantBaseline="central"
        fill="currentColor"
        fontSize={TEXT.fontSize}
        fontWeight={600}
        textLength={TEXT.width}
        lengthAdjust="spacingAndGlyphs"
        style={{ fontFamily: 'var(--dsw-font-family, system-ui, sans-serif)', letterSpacing: '-0.01em' }}
      >
        {BRAND_WORDMARK_TEXT}
      </text>
    </svg>
  )
}
