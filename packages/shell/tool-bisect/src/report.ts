/**
 * Reads what a bisect script printed and writes the model-facing result.
 * @module @eddym06/traceagent-tool-bisect/report
 */

/** How a bisect ended. */
export type BisectStatus = 'found' | 'ambiguous' | 'bad-passes' | 'bad-skipped' | 'good-fails' | 'stopped' | 'error'

/** What the script printed, sorted into its parts. */
export interface BisectReport {
  /** How it ended. */
  readonly status: BisectStatus
  /** The error, when the script could not start. */
  readonly error?: string | undefined
  /** Commits after good up to and including bad. */
  readonly range?: number | undefined
  /** Commits `git bisect run` tested. */
  readonly tested?: number | undefined
  /** The first bad commit. */
  readonly commit?: string | undefined
  /** Hash, author, date, then the message of the first bad commit. */
  readonly details: readonly string[]
  /** The files the first bad commit changed, with counts. */
  readonly files: readonly string[]
  /** The first bad commit's patch, one line more than the limit when it was cut. */
  readonly diff: readonly string[]
  /** Whether the output is the setup's, not the command's. */
  readonly outputOf: 'setup' | 'command'
  /** The tail of the output at the commit the report is about. */
  readonly output: readonly string[]
  /** The candidate commits when skips left more than one, or the end of the run log when it stopped. */
  readonly lines: readonly string[]
  /** The exit code at good, for `good-fails`. */
  readonly goodExit?: number | undefined
}

const STATUSES: Readonly<Record<string, BisectStatus>> = {
  'bad passes': 'bad-passes',
  'bad skipped': 'bad-skipped',
  ambiguous: 'ambiguous',
  stopped: 'stopped',
}

/**
 * Sort the script's output into a report. Every line after `output` belongs to the command, so
 * text the command printed is never read as one of the script's own lines.
 * @param text - what the script printed.
 * @param marker - the word that starts each of the script's own lines.
 * @returns the report, or `undefined` when the script printed no result.
 */
export function parseReport(text: string, marker: string): BisectReport | undefined {
  let status: BisectStatus | undefined
  let error: string | undefined
  let range: number | undefined
  let tested: number | undefined
  let commit: string | undefined
  let goodExit: number | undefined
  let outputOf: 'setup' | 'command' = 'command'
  const parts: Record<'details' | 'files' | 'diff' | 'output' | 'lines', string[]> = { details: [], files: [], diff: [], output: [], lines: [] }
  let into: keyof typeof parts | undefined
  const prefix = `${marker} `
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (into === 'output' || !line.startsWith(prefix)) {
      if (into !== undefined) parts[into].push(line)
      continue
    }
    const word = line.slice(prefix.length)
    if (word.startsWith('error: ')) {
      status = 'error'
      error = word.slice('error: '.length)
    } else if (word.startsWith('range: ')) {
      range = Number(word.slice('range: '.length))
    } else if (word.startsWith('tested ')) {
      tested = Number(word.slice('tested '.length))
    } else if (word.startsWith('found ')) {
      status = 'found'
      commit = word.slice('found '.length)
    } else if (word.startsWith('good fails ')) {
      status = 'good-fails'
      goodExit = Number(word.slice('good fails '.length))
    } else if (word === 'commit') {
      into = 'details'
    } else if (word === 'files' || word === 'diff') {
      into = word
    } else if (word.startsWith('output ')) {
      into = 'output'
      outputOf = word === 'output setup' ? 'setup' : 'command'
    } else if (word in STATUSES) {
      status = STATUSES[word]
      into = 'lines'
    }
  }
  if (status === undefined) return undefined
  const trim = (lines: string[]): string[] => {
    while (lines.length > 0 && (lines.at(-1) as string).trim() === '') lines.pop()
    return lines
  }
  return {
    status,
    error,
    range,
    tested,
    commit,
    goodExit,
    outputOf,
    details: trim(parts.details),
    files: trim(parts.files),
    diff: trim(parts.diff),
    output: trim(parts.output),
    lines: trim(parts.lines),
  }
}

/** The ends of the range, as the model named them. */
export interface BisectEnds {
  readonly good: string
  readonly bad: string
  readonly diffLines: number
}

function outputBlock(report: BisectReport, where: string): string[] {
  if (report.output.length === 0) {
    return [`The ${report.outputOf === 'setup' ? 'setup' : 'command'} printed nothing at ${where}.`]
  }
  const heading = report.outputOf === 'setup' ? `Setup output at ${where} (end):` : `Command output at ${where} (end):`
  return [heading, '~~~text', ...report.output, '~~~']
}

/**
 * The model-facing text of a report.
 * @param report - the report.
 * @param ends - the range and the diff limit.
 * @returns the text.
 */
export function formatReport(report: BisectReport, ends: BisectEnds): string {
  const span = report.range === undefined ? '' : ` (${String(report.range)} commits after ${ends.good} up to ${ends.bad})`
  switch (report.status) {
    case 'error':
      return `bisect did not start: ${String(report.error)}.`
    case 'bad-passes':
      return [
        `The command passes at ${ends.bad}, so there is nothing to bisect: make the command fail the way the bug does, then try again.`,
        ...outputBlock(report, ends.bad),
      ].join('\n')
    case 'bad-skipped':
      return [
        `The commit at ${ends.bad} was skipped: ${report.outputOf === 'setup' ? 'the setup failed' : 'the command exited 125'} there, so it cannot be the bad end.`,
        ...outputBlock(report, ends.bad),
      ].join('\n')
    case 'good-fails':
      return [
        `The command fails at ${ends.good} too (exit ${String(report.goodExit)}): pick an older good commit, or a command that passes there.`,
        ...outputBlock(report, ends.good),
      ].join('\n')
    case 'stopped':
      return ['git bisect run stopped before it found a commit. The end of its log:', '~~~text', ...report.lines, '~~~'].join('\n')
    case 'ambiguous':
      return [
        `The first bad commit is one of these; the others between them were skipped because the setup failed or the command exited 125${span}:`,
        ...report.lines.map(line => `- ${line}`),
        'Bisect again with a setup or command that works at those commits, or read their diffs.',
      ].join('\n')
    case 'found': {
      const [hash, author, date, ...message] = report.details
      const cut = report.diff.length > ends.diffLines
      const diff = cut ? report.diff.slice(0, ends.diffLines) : report.diff
      const lines = [
        `First bad commit: ${String(hash)}${span}${report.tested === undefined ? '' : `, found by running the command at ${String(report.tested + 2)} commits`}.`,
        `Author: ${String(author)}`,
        `Date: ${String(date)}`,
        '',
        ...message.map(line => (line.length === 0 ? '' : `    ${line}`)),
        '',
        'Files:',
        ...report.files,
      ]
      if (diff.length > 0) {
        lines.push('', cut ? `Diff (first ${String(ends.diffLines)} lines; read the rest with git show ${String(hash).slice(0, 12)}):` : 'Diff:')
        lines.push('~~~diff', ...diff, '~~~')
      }
      lines.push('', ...outputBlock(report, 'that commit'))
      return lines.join('\n')
    }
  }
}
