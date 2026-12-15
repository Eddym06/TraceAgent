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

/** Undo `collapsePathPrefixes`: a block of lines whose path starts with `…/` takes the directories the full lines around it share. */
export function expandPaths(text: string): string {
  const lines = text.split('\n')
  const pathWord = (line: string): RegExpExecArray | null => /^(.*?)(\S*[\\/]\S*)(.*)$/.exec(line.replace(/\r$/, ''))
  const out = [...lines]
  for (let index = 0; index < lines.length; index += 1) {
    if (!(pathWord(lines[index] as string)?.[2] ?? '').startsWith('…') || (pathWord(lines[index - 1] as string)?.[2] ?? '').startsWith('…')) continue
    let end = index
    while ((pathWord(lines[end + 1] as string)?.[2] ?? '').startsWith('…')) end += 1
    const before = pathWord(lines[index - 1] as string)?.[2] as string
    const after = pathWord(lines[end + 1] as string)?.[2] as string
    let length = 0
    while (before[length] === after[length]) length += 1
    const shared = before.slice(0, length)
    const prefix = shared.slice(0, Math.max(shared.lastIndexOf('/'), shared.lastIndexOf('\\')) + 1)
    for (let at = index; at <= end; at += 1) out[at] = (lines[at] as string).replace('…' + prefix.slice(-1), prefix)
    index = end
  }
  return out.join('\n')
}
