import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import css from './BottomSheet.module.css'

/** Props of {@link BottomSheet}. */
export interface BottomSheetProps {
  /** Whether the sheet is showing. */
  open: boolean
  /** Escape, scrim tap, or the grabber's tap. */
  onClose: () => void
  /** Dialog name for assistive technology; also the visible heading when `heading` is set. */
  title: string
  /** Show `title` as a visible heading above the content. */
  heading?: boolean | undefined
  /** Sheet body. */
  children?: ReactNode
  /** Extra class merged onto the sheet surface. */
  className?: string | undefined
}

/**
 * A phone bottom sheet: scrim, a surface that rises from the bottom edge, safe-area padding, Escape and scrim dismissal.
 * It is portaled to the body so no ancestor clips or transforms it, and caps its height so the content scrolls inside it.
 * @param props.open - whether the sheet is showing.
 * @param props.onClose - dismissal request from Escape or the scrim.
 * @param props.title - accessible dialog name.
 * @param props.heading - render `title` as a visible heading.
 * @param props.children - the sheet body.
 * @param props.className - extra surface class.
 * @returns null when closed; otherwise the portaled sheet.
 */
export function BottomSheet({ open, onClose, title, heading = false, children, className }: BottomSheetProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, onClose])

  if (!open) return null

  return createPortal((
    <div className={css.root} role="presentation">
      <div className={css.scrim} aria-hidden="true" data-bottom-sheet-scrim onClick={onClose} />
      <div className={clsx(css.sheet, className)} role="dialog" aria-modal="true" aria-label={title} data-bottom-sheet>
        <span className={css.grab} aria-hidden="true" />
        {heading && <h2 className={css.title}>{title}</h2>}
        {children}
      </div>
    </div>
  ), document.body)
}
