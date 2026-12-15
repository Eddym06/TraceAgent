/** Writes folded terminal output out again, so a test can compare it with the original. */

/** Undo `collapseCounterRuns`: a line holding `(a..b)` becomes one line per number. */
export function expandCounters(text: string): string {
  return text.split('\n').flatMap((line) => {
    const match = /\((\d+)\.\.(\d+)\)/.exec(line)
    if (match === null) return [line]
    const [marker, first = '', last = ''] = match
    const width = first.length
    return Array.from({ length: Number(last) - Number(first) + 1 }, (_, offset) =>
      line.replace(marker, String(Number(first) + offset).padStart(width, '0')))
  }).join('\n')
}

/** Undo `collapseRepeatedLines` for runs that were not blank: a line ending in `(Nx)` becomes N lines. */
export function expandRepeats(text: string): string {
  return text.split('\n').flatMap((line) => {
    const match = /^(.*) \((\d+)x\)(\r?)$/.exec(line)
    return match === null ? [line] : Array<string>(Number(match[2])).fill(`${match[1] as string}${match[3] as string}`)
  }).join('\n')
}
