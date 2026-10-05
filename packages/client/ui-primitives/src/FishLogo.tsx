import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link FISH_LOGO_PATH} (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 130, height: 90 }

/** Official light-scheme ink of the mark. */
export const FISH_LOGO_INK_LIGHT = '#0c1d3b'

/** Official dark-scheme ink of the mark. */
export const FISH_LOGO_INK_DARK = '#ffffff'

/**
 * Fill the mark takes from the document color scheme: the official blue on
 * light, the official white on dark. A browser without `light-dark()` drops
 * the declaration and the `currentColor` attribute stays.
 */
export const FISH_LOGO_FILL_STYLE = { fill: `light-dark(${FISH_LOGO_INK_LIGHT}, ${FISH_LOGO_INK_DARK})` }

/**
 * The TraceAgent mark path data (capsule, top bar, ring dot, lower bar),
 * exported for consumers that compose their own svg around the same geometry.
 * The historical `FISH_*` names are kept so every consumer keeps importing them.
 */
export const FISH_LOGO_PATH = 'M13 0A13 13 0 0 1 26 13V77A13 13 0 0 1 0 77V13A13 13 0 0 1 13 0Z'
  + 'M38 0H130V25H38Z'
  + 'M67 65A14.5 14.5 0 1 1 38 65A14.5 14.5 0 1 1 67 65Z'
  + 'M76 52.5H130V77.5H76Z'

/**
 * Render the brand mark.
 * @param props.size - width in px (default 24; height keeps the 130:90 ratio).
 * @param props.className - extra class for layout placement.
 * @returns the logo svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={(size * FISH_LOGO_VIEWBOX.height) / FISH_LOGO_VIEWBOX.width}
      className={className}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <path d={FISH_LOGO_PATH} fill="currentColor" style={FISH_LOGO_FILL_STYLE} />
    </svg>
  )
}
