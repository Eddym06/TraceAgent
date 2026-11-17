/** Pure helpers for the phone's review sheet: hunk rows for the compact diff and the swipe verdict. */

import type { DiffHunk } from '@eddym06/traceagent-client-ui-primitives'

/** One drawn line of the compact diff. */
export interface ReviewRow {
  readonly kind: 'del' | 'add' | 'gap'
  /** Line text; for a gap, the number of hidden lines. */
  readonly text: string
  /** Lines hidden by the cap, for `gap` rows. */
  readonly hidden?: number
}

/** Lines of a text without the phantom empty line a trailing newline leaves. */
function contentLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/**
 * Rows of a file's compact diff: removed lines, then added lines, each side capped so a large rewrite stays a
 * glanceable card; the hidden remainder is one `gap` row naming how many lines were left out.
 * @param hunks - the file's applied hunks, in order.
 * @param limit - maximum rows drawn per side of one hunk.
 * @returns the rows in drawing order.
 */
export function reviewRows(hunks: readonly DiffHunk[], limit: number): ReviewRow[] {
  const rows: ReviewRow[] = []
  for (const hunk of hunks) {
    for (const [kind, text] of [['del', hunk.oldText ?? ''], ['add', hunk.newText]] as const) {
      const lines = contentLines(text)
      for (const line of lines.slice(0, limit)) rows.push({ kind, text: line })
      if (lines.length > limit) rows.push({ kind: 'gap', text: '', hidden: lines.length - limit })
    }
  }
  return rows
}

/** What a finished horizontal drag means. */
export type SwipeVerdict = 'keep' | 'undo' | undefined

/**
 * Decide a swipe: past a threshold of the card's width (or a fixed floor on narrow cards) a rightward drag keeps
 * the file and a leftward drag undoes it; anything shorter springs back.
 * @param dx - horizontal travel in px, positive to the right.
 * @param width - the card's width in px.
 * @returns the verdict, or undefined when the drag is too short.
 */
export function swipeVerdict(dx: number, width: number): SwipeVerdict {
  const threshold = Math.max(90, width * 0.28)
  if (dx >= threshold) return 'keep'
  if (dx <= -threshold) return 'undo'
  return undefined
}
