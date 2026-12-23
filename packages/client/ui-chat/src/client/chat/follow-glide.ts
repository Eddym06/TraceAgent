/** How long the column takes to settle after the follow scroll moved it. */
const GLIDE_MS = 260

/** A taller move is a jump (a session opening, a large block landing) and stays immediate. */
const MAX_RISE_PX = 96

/**
 * Ease the chat column into place after a follow scroll. The scroll position is written at once, so follow
 * ownership reads final geometry; only the painted column starts `rise` pixels low and slides up. Moves that
 * arrive while one is still running add to it.
 * @param column - the message column that the follow scroll moved.
 * @param rise - pixels the scroll position just advanced.
 */
export function glideColumn(column: HTMLElement | null, rise: number): void {
  if (column === null || rise < 1 || rise > MAX_RISE_PX || typeof column.animate !== 'function') return
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
  column.animate(
    [{ transform: `translateY(${rise}px)` }, { transform: 'translateY(0)' }],
    { duration: GLIDE_MS, easing: 'cubic-bezier(0.37, 0, 0.63, 1)', composite: 'add' },
  )
}
