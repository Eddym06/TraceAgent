/** The composer card's gradient outline: a fine resting stroke, a brighter one
 * while the box has focus, and a light beam that travels the perimeter while
 * the session is processing. Decorative — it never takes pointer events. */

import { useId } from 'react'
import clsx from 'clsx'
import css from './ComposerBorder.module.css'

/** Props of {@link ComposerBorder}. */
export interface ComposerBorderProps {
  /** Whether the session is processing; the beam travels while true. */
  processing: boolean
}

/**
 * Render the outline overlay; the owner card must be `position: relative`.
 * Geometry rides CSS (percent-based rect) so it follows the card as it grows.
 * @param props - see {@link ComposerBorderProps}.
 * @returns the decorative svg overlay.
 */
export function ComposerBorder({ processing }: ComposerBorderProps) {
  const id = useId()
  const rest = `${id}-rest`
  const beam = `${id}-beam`
  return (
    <svg className={clsx(css.border, processing && css.processing)} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={rest} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" className={css.stopA} />
          <stop offset="55%" className={css.stopB} />
          <stop offset="100%" className={css.stopC} />
        </linearGradient>
        <linearGradient id={beam} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" className={css.stopA} />
          <stop offset="50%" className={css.stopB} />
          <stop offset="100%" className={css.stopC} />
        </linearGradient>
      </defs>
      <rect className={css.rest} pathLength="100" stroke={`url(#${rest})`} />
      <rect className={css.beam} pathLength="100" stroke={`url(#${beam})`} />
    </svg>
  )
}
