import { useId } from 'react'
import type { IconProps } from './icons/props.ts'

/** Native viewBox of the mark (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 96, height: 96 }

/** Fallback gradient stops used when the `--ta-ink-*` brand tokens are not defined (outside the web shell). */
export const FISH_LOGO_FALLBACK_STOPS = ['#0f766e', '#0e7490', '#1d4ed8'] as const

/** Rounded-square tile that carries the gradient. */
export const FISH_LOGO_TILE_PATH = 'M26 0H70A26 26 0 0 1 96 26V70A26 26 0 0 1 70 96H26A26 26 0 0 1 0 70V26A26 26 0 0 1 26 0Z'

/**
 * The glyph path data: a prompt chevron whose apex continues into a short
 * trace line, drawn as stroked segments (rendered white on the tile).
 */
export const FISH_LOGO_PATH = 'M31 30L55 48L31 66M55 48H73'

/** Node circles of the glyph as `[cx, cy, r]`: both chevron ends, the apex, and the trace tail. */
export const FISH_LOGO_NODES = [[31, 30, 6.5], [31, 66, 6.5], [55, 48, 9], [74, 48, 5.5]] as const

/**
 * Render the TraceAgent mark: a gradient tile with a white chevron-and-trace
 * glyph. The historical `FISH_*` names are kept so every consumer keeps
 * importing them.
 * @param props.size - width and height in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the logo svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  const gradientId = useId()
  return (
    <svg
      width={size}
      height={(size * FISH_LOGO_VIEWBOX.height) / FISH_LOGO_VIEWBOX.width}
      className={className}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="8" y1="0" x2="88" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={FISH_LOGO_FALLBACK_STOPS[0]} style={{ stopColor: 'var(--ta-ink-a, #0f766e)' }} />
          <stop offset="0.55" stopColor={FISH_LOGO_FALLBACK_STOPS[1]} style={{ stopColor: 'var(--ta-ink-b, #0e7490)' }} />
          <stop offset="1" stopColor={FISH_LOGO_FALLBACK_STOPS[2]} style={{ stopColor: 'var(--ta-ink-c, #1d4ed8)' }} />
        </linearGradient>
      </defs>
      <path d={FISH_LOGO_TILE_PATH} fill={`url(#${gradientId})`} />
      <path d={FISH_LOGO_PATH} stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      {FISH_LOGO_NODES.map(([cx, cy, r]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="#fff" />)}
    </svg>
  )
}
