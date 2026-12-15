/**
 * Folding of consecutive identical lines in terminal output: a program that prints one line many times in a
 * row costs the model one line and a count. Nothing is lost, since a count restores the run exactly.
 * @module @eddym06/traceagent-spill-policy/collapse
 */

/**
 * Replace each run of at least `minRun` identical lines with the line followed by `(Nx)`; a run of blank lines
 * becomes one blank line. A run is left as it was when the folded form would not be shorter.
 * @param text - the output to fold.
 * @param minRun - shortest run that is folded.
 * @returns the folded text, or `text` itself when no run qualified.
 */
export function collapseRepeatedLines(text: string, minRun: number): string {
  const lines = text.split('\n')
  const folded: string[] = []
  let changed = false
  for (let start = 0; start < lines.length;) {
    const line = lines[start] as string
    let end = start + 1
    while (end < lines.length && lines[end] === line) end += 1
    const count = end - start
    const carriage = line.endsWith('\r') ? '\r' : ''
    const bare = line.slice(0, line.length - carriage.length)
    const short = bare.trim() === '' ? line : `${bare} (${String(count)}x)${carriage}`
    if (count >= minRun && short.length < count * (line.length + 1) - 1) {
      folded.push(short)
      changed = true
    } else folded.push(...lines.slice(start, end))
    start = end
  }
  return changed ? folded.join('\n') : text
}
