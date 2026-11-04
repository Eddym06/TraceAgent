/** The composer card's outline: a fine resting stroke, a brighter one
 * while the box has focus, and — while the session is processing — a slow
 * sweep that travels around the ring.
 * Decorative: it never takes pointer events. */

import clsx from 'clsx'
import css from './ComposerBorder.module.css'

/** Props of {@link ComposerBorder}. */
export interface ComposerBorderProps {
  /** Whether the session is processing; the sweep travels while true. */
  processing: boolean
}

/**
 * Render the outline overlay; the owner card must be `position: relative`.
 * Geometry rides CSS (inset and radius) so it follows the card as it grows.
 * @param props - see {@link ComposerBorderProps}.
 * @returns the decorative overlay holding the ring.
 */
export function ComposerBorder({ processing }: ComposerBorderProps) {
  return (
    <div className={clsx(css.border, processing && css.processing)} aria-hidden="true">
      <span className={css.ring} />
    </div>
  )
}
