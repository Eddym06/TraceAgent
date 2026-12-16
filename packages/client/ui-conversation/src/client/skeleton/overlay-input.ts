/** Shared behaviour for a floating overlay that owns one text input. */
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

/**
 * Focus the overlay's input when it opens and close the overlay on Escape. Escape is
 * caught in the capture phase so the overlay closes before anything beneath it reacts.
 * @param onClose - Called on Escape.
 * @returns The ref to attach to the overlay's input.
 */
export function useOverlayInput(onClose: () => void): RefObject<HTMLInputElement> {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', handler, { capture: true })
    return () => { window.removeEventListener('keydown', handler, { capture: true }) }
  }, [onClose])
  return inputRef
}
