/**
 * Folding of consecutive identical lines in terminal output: a program that prints one line many times in a
 * row costs the model one line and a count. Nothing is lost, since a count restores the run exactly.
 * @module @eddym06/traceagent-spill-policy/collapse
 */

import { FAILURE_WORDS } from './failures.ts'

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

/** The text a similar-lines fold writes; a line holding it is left alone so a folded line cannot be mistaken for an original. */
const SIMILAR_MARKER = / \(\d+x, varying: /
/** Most numbers a line may hold and still be compared as a template. */
const MAX_SIMILAR_NUMBERS = 8
/** Fewest letters a template needs, so rows of plain numbers are never folded. */
const MIN_TEMPLATE_LETTERS = 8

interface Template {
  readonly mask: string
  readonly numbers: readonly { readonly text: string; readonly label: string }[]
}

/** The line with its numbers cut out, plus those numbers and the word before each; undefined when the line is not a candidate. */
function templateOf(line: string): Template | undefined {
  if (FAILURE_WORDS.test(line) || SIMILAR_MARKER.test(line) || COUNTER_MARKER.test(line) || /\(\d+x\)/.test(line)) return undefined
  const matches = [...line.matchAll(/\d+(?:\.\d+)?/g)]
  if (matches.length === 0 || matches.length > MAX_SIMILAR_NUMBERS) return undefined
  let mask = ''
  let cursor = 0
  const numbers: { text: string; label: string }[] = []
  for (const match of matches) {
    mask += `${line.slice(cursor, match.index)}\0`
    const word = /([A-Z_a-z][\w.-]*)\s*[:=]?\s*$/.exec(line.slice(0, match.index))
    numbers.push({ text: match[0], label: word?.[1] ?? `#${String(numbers.length + 1)}` })
    cursor = match.index + match[0].length
  }
  mask += line.slice(cursor)
  if ((mask.match(/[A-Za-z]/g)?.length ?? 0) < MIN_TEMPLATE_LETTERS) return undefined
  return { mask, numbers }
}

function bareLine(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line
}

/**
 * Fold runs of lines that are the same except for their numbers (a status line that repeats with a changing
 * temperature) into the first line followed by `(Nx, varying: name low–high, ...)`. Unlike the other folds this
 * one is lossy: the order of the values is not kept, only their range. A run whose numbers never change is left
 * for `collapseRepeatedLines`, and a line holding a failure word is never part of a run.
 * @param text - the output to fold.
 * @param minRun - shortest run that is folded.
 * @returns the folded text, or `text` itself when no run qualified.
 */
export function collapseSimilarLines(text: string, minRun: number): string {
  const lines = text.split('\n')
  const folded: string[] = []
  let changed = false
  for (let start = 0; start < lines.length;) {
    const startLine = lines[start] as string
    const first = templateOf(bareLine(startLine))
    let end = start + 1
    while (first !== undefined && end < lines.length) {
      const line = lines[end] as string
      if (templateOf(bareLine(line))?.mask !== first.mask || line.endsWith('\r') !== startLine.endsWith('\r')) break
      end += 1
    }
    const parts: string[] = []
    if (first !== undefined && end - start >= minRun) {
      const templates = lines.slice(start, end).map(line => templateOf(bareLine(line)) as Template)
      first.numbers.forEach((slot, index) => {
        const sorted = templates.map(template => (template.numbers[index] as { text: string }).text)
          .sort((a, b) => Number(a) - Number(b))
        if (Number(sorted[0]) !== Number(sorted.at(-1))) parts.push(`${slot.label} ${sorted[0] as string}–${sorted.at(-1) as string}`)
      })
    }
    if (parts.length === 0) {
      folded.push(...lines.slice(start, end))
    } else {
      const carriage = startLine.endsWith('\r') ? '\r' : ''
      folded.push(`${bareLine(startLine)} (${String(end - start)}x, varying: ${parts.join(', ')})${carriage}`)
      changed = true
    }
    start = end
  }
  return changed ? folded.join('\n') : text
}

/** Replaces the directories a list of paths has in common; `…` is not a character terminals print for paths. */
const PATH_ELLIPSIS = '…'
/** Shortest shared directory prefix worth replacing. */
const MIN_PREFIX_CHARS = 12

interface PathLine {
  readonly pre: string
  readonly path: string
  readonly post: string
}

/** The first word holding a path separator; undefined for a line without one or holding a URL, a failure word or the ellipsis. */
function pathOf(line: string): PathLine | undefined {
  if (FAILURE_WORDS.test(line) || line.includes(PATH_ELLIPSIS) || line.includes('://')) return undefined
  const match = /^(.*?)(\S*[\\/]\S*)(.*)$/.exec(line)
  return match === null ? undefined : { pre: match[1] as string, path: match[2] as string, post: match[3] as string }
}

/** The directories two paths share, ending with a separator, or '' when they share none. */
function commonDirectories(a: string, b: string): string {
  let length = 0
  while (length < a.length && length < b.length && a[length] === b[length]) length += 1
  const shared = a.slice(0, length)
  return shared.slice(0, Math.max(shared.lastIndexOf('/'), shared.lastIndexOf('\\')) + 1)
}

/**
 * In a list of at least `minRun` consecutive lines that each hold a path, replace the directories every path
 * shares with `…/` on all lines except the first and the last, which keep the full path. The shared part is
 * what the first and the last path have in common, so the list can be written out again exactly.
 * @param text - the output to fold.
 * @param minRun - shortest list that is folded; at least 3.
 * @returns the folded text, or `text` itself when no list qualified.
 */
export function collapsePathPrefixes(text: string, minRun: number): string {
  const lines = text.split('\n')
  const paths = lines.map(line => pathOf(bareLine(line)))
  const folded: string[] = []
  let changed = false
  for (let start = 0; start < lines.length;) {
    const head = paths[start]
    let bestEnd = start
    let prefix = ''
    if (head !== undefined) {
      let shared = head.path
      for (let end = start + 1; end < lines.length; end += 1) {
        const next = paths[end]
        if (next === undefined) break
        shared = commonDirectories(shared, next.path)
        if (shared.length < MIN_PREFIX_CHARS) break
        const ends = commonDirectories(head.path, next.path)
        if (ends === shared && end - start + 1 >= minRun) {
          bestEnd = end
          prefix = shared
        }
      }
    }
    if (bestEnd === start) {
      folded.push(lines[start] as string)
      start += 1
      continue
    }
    folded.push(lines[start] as string)
    for (let index = start + 1; index < bestEnd; index += 1) {
      const entry = paths[index] as PathLine
      const carriage = (lines[index] as string).endsWith('\r') ? '\r' : ''
      const separator = prefix.endsWith('\\') ? '\\' : '/'
      folded.push(`${entry.pre}${PATH_ELLIPSIS}${separator}${entry.path.slice(prefix.length)}${entry.post}${carriage}`)
    }
    folded.push(lines[bestEnd] as string)
    changed = true
    start = bestEnd + 1
  }
  return changed ? folded.join('\n') : text
}

/** Which folds a terminal result gets; an omitted field turns that fold off. */
export interface FoldOptions {
  /** Shortest run of identical lines folded into `(Nx)`. */
  readonly repeatedRun?: number
  /** Shortest run of counting lines folded into `(first..last)`. */
  readonly counterRun?: number
  /** Shortest run of lines that differ only in their numbers, folded into one line with the ranges. */
  readonly similarRun?: number
  /** Shortest list of paths whose shared directories are shortened. */
  readonly pathRun?: number
  /** Keep only the last frame of a redrawn line. */
  readonly carriageReturns?: boolean
}

/**
 * Fold terminal output: redrawn lines first, then counters, similar lines, identical lines and last path lists.
 * @param text - the output to fold.
 * @param options - which folds to apply.
 * @returns the folded text.
 */
export function foldTerminalOutput(text: string, options: FoldOptions): string {
  const redrawn = options.carriageReturns === true ? collapseCarriageReturns(text) : text
  const counted = options.counterRun === undefined ? redrawn : collapseCounterRuns(redrawn, options.counterRun)
  const similar = options.similarRun === undefined ? counted : collapseSimilarLines(counted, options.similarRun)
  const repeated = options.repeatedRun === undefined ? similar : collapseRepeatedLines(similar, options.repeatedRun)
  return options.pathRun === undefined ? repeated : collapsePathPrefixes(repeated, options.pathRun)
}
