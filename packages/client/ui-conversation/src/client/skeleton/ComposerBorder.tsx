/** The composer card's gradient outline: a fine resting stroke, a brighter one
 * while the box has focus, and — while the session is processing — a soft
 * aurora that flows around the ring with a gentle glow breathing beneath it.
 * Decorative: it never takes pointer events. */

import clsx from 'clsx'
import css from './ComposerBorder.module.css'

/** Props of {@link ComposerBorder}. */
export interface ComposerBorderProps {
  /** Whether the session is processing; the aurora flows while true. */
  processing: boolean
}

/**
 * Render the outline overlay; the owner card must be `position: relative`.
 * Geometry rides CSS (inset and radius) so it follows the card as it grows.
 * @param props - see {@link ComposerBorderProps}.
 * @returns the decorative overlay: the glow layer, then the ring.
 */
export function ComposerBorder({ processing }: ComposerBorderProps) {
  return (
    <div className={clsx(css.border, processing && css.processing)} aria-hidden="true">
      <span className={css.glow} />
      <span className={css.ring} />
    </div>
  )
}
