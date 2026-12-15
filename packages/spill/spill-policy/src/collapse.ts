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

/** Lines that carry a failure are never folded by counter, so each one stays where a reader looks for it. */
const FAILURE_WORDS = /error|fail|fatal|exception|panic|denied|✗|✘/i
/** The text a counter fold writes; a run already holding it is left alone so a folded line cannot be mistaken for an original. */
const COUNTER_MARKER = /\(\d+\.\.\d+\)/
/** Digits beyond this exceed what a number holds exactly. */
const MAX_COUNTER_DIGITS = 15
/** Number tokens tried per line as the one that counts. */
const MAX_COUNTER_TOKENS = 6

interface NumberToken {
  readonly text: string
  readonly index: number
}

function numberTokens(line: string): NumberToken[] {
  return [...line.matchAll(/\d+/g)]
    .filter(match => match[0].length <= MAX_COUNTER_DIGITS)
    .slice(0, MAX_COUNTER_TOKENS)
    .map(match => ({ text: match[0], index: match.index }))
}

/** The line with one number token cut out, so two lines that differ only in that number compare equal. */
function withoutToken(line: string, token: NumberToken): string {
  return `${line.slice(0, token.index)}\0${line.slice(token.index + token.text.length)}`
}

/**
 * Fold runs of lines that are the same except for one number that rises by exactly one into a single line
 * whose number reads `(first..last)`, e.g. `cleaning 7/40` through `cleaning 40/40` becomes `cleaning (7..40)/40`.
 * Zero padding is kept, so the run can be written out again exactly. A line holding a failure word is never
 * part of a run.
 * @param text - the output to fold.
 * @param minRun - shortest run that is folded.
 * @returns the folded text, or `text` itself when no run qualified.
 */
export function collapseCounterRuns(text: string, minRun: number): string {
  const lines = text.split('\n')
  const folded: string[] = []
  let changed = false
  for (let start = 0; start < lines.length;) {
    const line = lines[start] as string
    const tokens = FAILURE_WORDS.test(line) || COUNTER_MARKER.test(line) ? [] : numberTokens(line)
    let best: { run: number; token: NumberToken } | undefined
    for (const token of tokens) {
      const template = withoutToken(line, token)
      const first = Number(token.text)
      let end = start + 1
      while (end < lines.length) {
        const next = lines[end] as string
        const candidate = FAILURE_WORDS.test(next)
          ? undefined
          : numberTokens(next).find(other => withoutToken(next, other) === template)
        if (candidate?.text !== String(first + end - start).padStart(token.text.length, '0')) break
        end += 1
      }
      if (end - start >= minRun && (best === undefined || end - start > best.run)) best = { run: end - start, token }
    }
    if (best === undefined) {
      folded.push(line)
      start += 1
      continue
    }
    const { run, token } = best
    const last = String(Number(token.text) + run - 1).padStart(token.text.length, '0')
    folded.push(`${line.slice(0, token.index)}(${token.text}..${last})${line.slice(token.index + token.text.length)}`)
    changed = true
    start += run
  }
  return changed ? folded.join('\n') : text
}

/**
 * Keep only what a terminal would still show of a line redrawn with carriage returns, as progress bars do.
 * A lone `\r` returns to the start of the line and the later text overwrites the earlier, so only the last
 * piece remains, provided it is at least as long as every piece it overwrote. A `\r\n` line ending, a line
 * with an escape sequence, and a line the last piece would not fully cover are left as they were.
 * @param text - the output to fold.
 * @returns the folded text, or `text` itself when no line was redrawn.
 */
export function collapseCarriageReturns(text: string): string {
  if (!text.includes('\r')) return text
  return text.split('\n').map((line) => {
    const ending = line.endsWith('\r') ? '\r' : ''
    const body = line.slice(0, line.length - ending.length)
    if (!body.includes('\r') || body.includes('\u001B')) return line
    const pieces = body.split('\r')
    const last = pieces.at(-1) as string
    return pieces.slice(0, -1).every(piece => piece.length <= last.length) && last !== '' ? `${last}${ending}` : line
  }).join('\n')
}

/** Which folds a terminal result gets; an omitted field turns that fold off. */
export interface FoldOptions {
  /** Shortest run of identical lines folded into `(Nx)`. */
  readonly repeatedRun?: number
  /** Shortest run of counting lines folded into `(first..last)`. */
  readonly counterRun?: number
  /** Keep only the last frame of a redrawn line. */
  readonly carriageReturns?: boolean
}

/**
 * Fold terminal output: redrawn lines first, then counters, then identical lines.
 * @param text - the output to fold.
 * @param options - which folds to apply.
 * @returns the folded text.
 */
export function foldTerminalOutput(text: string, options: FoldOptions): string {
  const redrawn = options.carriageReturns === true ? collapseCarriageReturns(text) : text
  const counted = options.counterRun === undefined ? redrawn : collapseCounterRuns(redrawn, options.counterRun)
  return options.repeatedRun === undefined ? counted : collapseRepeatedLines(counted, options.repeatedRun)
}
