/**
 * The lines of terminal output that report a failure, kept verbatim next to a summary. A summary is written
 * by a model with a small output budget, so it may leave out some of many errors; these lines are chosen by a
 * fixed rule and are never reworded.
 * @module @eddym06/traceagent-spill-policy/failures
 */

/** Words that mark a line as reporting a failure, in English and Spanish. */
export const FAILURE_WORDS = /error|fail|fatal|exception|panic|denied|fallo|falló|fallid|excepci|denegad|✗|✘/i

/** Longest part of one failure line that is kept. */
const MAX_LINE_CHARS = 300

/** The failure lines that fit a budget. */
export interface FailureLines {
  /** The block to show, or an empty string when the output has none. */
  readonly text: string
  /** Distinct entries shown, where a run of identical lines is one entry. */
  readonly shown: number
  /** Distinct entries in the output. */
  readonly total: number
}

/**
 * Pick the failure lines of an output, in order, each tagged with its line number in the full output so the
 * model can read the saved file at that place. A run of identical lines is one entry marked `(Nx)`.
 * @param output - the complete output, before any folding.
 * @param budgetBytes - most bytes of block to return; 0 returns nothing.
 * @returns the block and how many of the entries it holds.
 */
export function failureLines(output: string, budgetBytes: number): FailureLines {
  if (budgetBytes <= 0) return { text: '', shown: 0, total: 0 }
  const lines = output.split('\n')
  const entries: string[] = []
  for (let index = 0; index < lines.length;) {
    const line = (lines[index] as string).replace(/\r$/, '')
    if (!FAILURE_WORDS.test(line)) {
      index += 1
      continue
    }
    let end = index + 1
    while (end < lines.length && (lines[end] as string).replace(/\r$/, '') === line) end += 1
    const shortened = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line
    entries.push(`L${String(index + 1)}: ${shortened.trim()}${end - index > 1 ? ` (${String(end - index)}x)` : ''}`)
    index = end
  }
  const shown: string[] = []
  let size = 0
  for (const entry of entries) {
    size += Buffer.byteLength(entry, 'utf8') + 1
    if (size > budgetBytes) break
    shown.push(entry)
  }
  if (entries.length === 0) return { text: '', shown: 0, total: 0 }
  return { text: shown.join('\n'), shown: shown.length, total: entries.length }
}
