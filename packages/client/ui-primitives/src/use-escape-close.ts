/** Shared Escape-to-close behaviour for overlay primitives. */
import { useEffect } from 'react'

/**
 * Close an open overlay when the user presses Escape anywhere in the document.
 * @param open - Whether the overlay is showing; the listener exists only while it is.
 * @param onClose - Called on Escape.
 */
export function useEscapeClose(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, onClose])
}
