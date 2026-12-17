/**
 * Pure text work for the `patch` tool: tolerant literal replacement, parsing of unified diffs and
 * `*** Begin Patch` envelopes, and applying their hunks. Everything here works on whole strings,
 * keeps the file's line ending and final newline, and throws a model-facing `Error` on a miss.
 * @module @eddym06/traceagent-tool-multi-file-edit/src/patch-text
 */

/** A text split into lines, with what is needed to join it back unchanged. */
export interface TextShape {
  /** The lines, without their line endings. */
  readonly lines: string[]
  /** The file's line ending: CRLF when any line uses it, LF otherwise. */
  readonly eol: '\n' | '\r\n'
  /** Whether the text ends with a line ending. */
  readonly finalNewline: boolean
}

/** How loosely a block of lines had to be compared before it matched. */
export type MatchLevel = 'exact' | 'trailing-whitespace' | 'indentation'

/** One line of a hunk: context (` `), removed (`-`), or added (`+`). */
export interface HunkLine {
  readonly kind: ' ' | '-' | '+'
  readonly text: string
}

/** One hunk of a file update. */
export interface Hunk {
  /** Lines that must appear, in order, before the hunk (the text after `@@` in a `*** Begin Patch` envelope). */
  readonly anchors: readonly string[]
  /** The one-based first old line a unified diff names; a hint, not a requirement. */
  readonly oldStart?: number
  readonly lines: readonly HunkLine[]
  /** The hunk must end at the end of the file. */
  readonly endOfFile: boolean
}

/** One file of a parsed patch. */
export type FilePatch =
  | { readonly kind: 'update'; readonly path: string; readonly hunks: readonly Hunk[] }
  | { readonly kind: 'add'; readonly path: string; readonly content: string }
  | { readonly kind: 'delete'; readonly path: string }

/** The outcome of one tolerant replacement or hunk application. */
export interface TextChange {
  readonly text: string
  /** How many places changed. */
  readonly matches: number
  /** The loosest comparison any match needed. */
  readonly level: MatchLevel
}

const LEVELS: ReadonlyArray<readonly [MatchLevel, (line: string) => string]> = [
  ['exact', line => line],
  ['trailing-whitespace', line => line.trimEnd()],
  ['indentation', line => line.trim()],
]

const LEVEL_RANK: Record<MatchLevel, number> = { 'exact': 0, 'trailing-whitespace': 1, 'indentation': 2 }

/**
 * Split a text into lines, remembering its line ending and final newline.
 * @param text - the text.
 * @returns its lines and shape.
 */
export function splitText(text: string): TextShape {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const normalized = text.replaceAll('\r\n', '\n')
  const finalNewline = normalized.endsWith('\n')
  const body = finalNewline ? normalized.slice(0, -1) : normalized
  return { lines: body.length === 0 && !finalNewline ? [] : body.split('\n'), eol, finalNewline }
}

/**
 * Join lines back into a text of the given shape.
 * @param lines - the lines.
 * @param shape - the line ending and final newline to use.
 * @returns the text.
 */
export function joinText(lines: readonly string[], shape: Pick<TextShape, 'eol' | 'finalNewline'>): string {
  if (lines.length === 0) return ''
  return lines.join(shape.eol) + (shape.finalNewline ? shape.eol : '')
}

/**
 * The leading whitespace of a line.
 * @param line - the line.
 * @returns its indentation.
 */
export function indentOf(line: string): string {
  let end = 0
  while (line[end] === ' ' || line[end] === '\t') end += 1
  return line.slice(0, end)
}

/**
 * Move a block of new lines from the indentation of `from` to the indentation of `to`, keeping
 * their indentation relative to each other.
 * @param lines - the new lines.
 * @param from - a line whose indentation the new lines were written against.
 * @param to - the line whose indentation they should take.
 * @returns the re-indented lines; blank lines stay empty.
 */
export function reindent(lines: readonly string[], from: string, to: string): string[] {
  const oldIndent = indentOf(from)
  const newIndent = indentOf(to)
  if (oldIndent === newIndent) return [...lines]
  return lines.map((line) => {
    if (line.trim().length === 0) return ''
    return line.startsWith(oldIndent) ? newIndent + line.slice(oldIndent.length) : newIndent + line.trimStart()
  })
}

/**
 * Every index at which `block` appears in `lines` under one comparison, without overlaps.
 * @param lines - the file's lines.
 * @param block - the lines to find; must not be empty.
 * @param normalize - the comparison.
 * @param from - the first index to consider.
 * @returns the start indices, in order.
 */
export function findBlock(lines: readonly string[], block: readonly string[], normalize: (line: string) => string, from = 0): number[] {
  const wanted = block.map(normalize)
  const found: number[] = []
  for (let index = from; index + wanted.length <= lines.length; index += 1) {
    if (wanted.every((line, offset) => normalize(lines[index + offset] as string) === line)) {
      found.push(index)
      index += wanted.length - 1
    }
  }
  return found
}

/** The first non-blank line of a block, or the empty string. */
function firstNonBlank(lines: readonly string[]): string {
  return lines.find(line => line.trim().length > 0) ?? ''
}

/**
 * Where the first line of a missing block appears, as a hint for the model.
 * @param lines - the file's lines.
 * @param block - the lines that did not match.
 * @returns a sentence naming the line, or the empty string.
 */
function nearestHint(lines: readonly string[], block: readonly string[]): string {
  const first = firstNonBlank(block).trim()
  if (first.length === 0) return ''
  const index = lines.findIndex(line => line.trim() === first)
  return index === -1 ? '' : ` Its first line appears at line ${String(index + 1)}, so the lines after it differ.`
}

/**
 * Replace a literal text, falling back to whole-line matching that ignores trailing whitespace and
 * then indentation. An indentation-tolerant match re-indents the replacement to the matched lines.
 * @param text - the current file text.
 * @param oldString - the text to find; not empty.
 * @param newString - the replacement.
 * @param replaceAll - replace every match instead of requiring exactly one.
 * @returns the new text, the match count, and the comparison used.
 * @throws an `Error` when nothing matches or a single replacement matches several places.
 */
export function replaceText(text: string, oldString: string, newString: string, replaceAll: boolean): TextChange {
  const shape = splitText(text)
  const exactOld = shape.eol === '\r\n' ? oldString.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : oldString.replaceAll('\r\n', '\n')
  const exactNew = shape.eol === '\r\n' ? newString.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : newString.replaceAll('\r\n', '\n')
  const exactCount = text.split(exactOld).length - 1
  if (exactCount > 1 && !replaceAll) {
    throw new Error(`old_string matches ${String(exactCount)} places; add surrounding lines to make it unique, or pass replace_all`)
  }
  if (exactCount > 0) {
    const replaced = replaceAll ? text.split(exactOld).join(exactNew) : text.replace(exactOld, () => exactNew)
    return { text: replaced, matches: exactCount, level: 'exact' }
  }
  const block = splitText(oldString).lines
  const replacement = splitText(newString).lines
  for (const [level, normalize] of LEVELS.slice(1)) {
    const found = findBlock(shape.lines, block, normalize)
    if (found.length === 0) continue
    if (found.length > 1 && !replaceAll) {
      throw new Error(`old_string matches ${String(found.length)} places when ${level === 'indentation' ? 'indentation is' : 'trailing whitespace is'} ignored; add surrounding lines to make it unique, or pass replace_all`)
    }
    const lines = [...shape.lines]
    for (const index of [...found].reverse()) {
      const fitted = level === 'indentation' ? reindent(replacement, firstNonBlank(block), firstNonBlank(lines.slice(index, index + block.length))) : replacement
      lines.splice(index, block.length, ...fitted)
    }
    return { text: joinText(lines, shape), matches: found.length, level }
  }
  throw new Error(`old_string was not found, even ignoring trailing whitespace and indentation.${nearestHint(shape.lines, block)}`)
}

/**
 * Whether a text is a `*** Begin Patch` envelope rather than a unified diff.
 * @param lines - the patch's lines.
 * @returns true for an envelope.
 */
function isEnvelope(lines: readonly string[]): boolean {
  return lines.some(line => /^\*\*\* (Begin Patch|Update File: |Add File: |Delete File: )/.test(line.trim()))
}

/**
 * Parse a `*** Begin Patch` envelope.
 * @param lines - the envelope's lines.
 * @returns one entry per file, in order.
 */
function parseEnvelope(lines: readonly string[]): FilePatch[] {
  const files: FilePatch[] = []
  let update: { path: string; hunks: Hunk[] } | undefined
  let added: { path: string; lines: string[] } | undefined
  let hunk: { anchors: string[]; lines: HunkLine[]; endOfFile: boolean } | undefined
  const closeHunk = (): void => {
    if (update !== undefined && hunk !== undefined && (hunk.lines.length > 0 || hunk.anchors.length > 0)) update.hunks.push(hunk)
    hunk = undefined
  }
  const closeFile = (): void => {
    closeHunk()
    if (update !== undefined) files.push({ kind: 'update', path: update.path, hunks: update.hunks })
    if (added !== undefined) files.push({ kind: 'add', path: added.path, content: added.lines.length === 0 ? '' : `${added.lines.join('\n')}\n` })
    update = undefined
    added = undefined
  }
  for (const raw of lines) {
    const header = raw.trim()
    if (header === '*** Begin Patch') continue
    if (header === '*** End Patch') break
    const match = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(header)
    if (match !== null) {
      closeFile()
      const path = (match[2] as string).trim()
      if (match[1] === 'Delete') files.push({ kind: 'delete', path })
      else if (match[1] === 'Add') added = { path, lines: [] }
      else update = { path, hunks: [] }
      continue
    }
    if (header.startsWith('*** Move to:')) throw new Error('patch: "*** Move to" is not supported; use move_file for the rename and patch for the content')
    if (added !== undefined) {
      if (!raw.startsWith('+') && raw.length > 0) throw new Error(`patch: every line of an added file must start with "+": ${raw}`)
      added.lines.push(raw.slice(1))
      continue
    }
    if (update === undefined) {
      if (header.length === 0) continue
      throw new Error(`patch: expected "*** Update File:", "*** Add File:", or "*** Delete File:" before: ${raw}`)
    }
    if (header === '*** End of File') {
      hunk ??= { anchors: [], lines: [], endOfFile: false }
      hunk.endOfFile = true
      continue
    }
    if (raw.startsWith('@@')) {
      if (hunk !== undefined && hunk.lines.length > 0) closeHunk()
      hunk ??= { anchors: [], lines: [], endOfFile: false }
      const anchor = raw.replace(/^@@+/, '').replace(/@@+$/, '').trim()
      if (anchor.length > 0) hunk.anchors.push(anchor)
      continue
    }
    hunk ??= { anchors: [], lines: [], endOfFile: false }
    const kind = raw[0]
    if (kind === '+' || kind === '-' || kind === ' ') hunk.lines.push({ kind, text: raw.slice(1) })
    else if (raw.length === 0) hunk.lines.push({ kind: ' ', text: '' })
    else throw new Error(`patch: a hunk line must start with " ", "-", or "+": ${raw}`)
  }
  closeFile()
  return files
}

/**
 * The file path a unified-diff header names, without `a/`/`b/` prefixes or a timestamp.
 * @param header - the text after `--- ` or `+++ `.
 * @returns the path, or `undefined` for `/dev/null`.
 */
function diffPath(header: string): string | undefined {
  const path = (header.split('\t')[0] as string).trim()
  if (path === '/dev/null') return undefined
  return path.replace(/^[ab]\//, '')
}

/**
 * Parse a unified diff, reading each hunk by the line counts in its header.
 * @param lines - the diff's lines.
 * @returns one entry per file, in order.
 */
function parseUnified(lines: readonly string[]): FilePatch[] {
  const files: FilePatch[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index] as string
    if (!line.startsWith('--- ') || !(lines[index + 1] ?? '').startsWith('+++ ')) {
      index += 1
      continue
    }
    const oldPath = diffPath(line.slice(4))
    const newPath = diffPath((lines[index + 1] as string).slice(4))
    index += 2
    const hunks: Hunk[] = []
    while (index < lines.length && (lines[index] as string).startsWith('@@')) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[index] as string)
      if (header === null) throw new Error(`patch: malformed hunk header: ${lines[index] as string}`)
      let oldLeft = header[2] === undefined ? 1 : Number(header[2])
      let newLeft = header[4] === undefined ? 1 : Number(header[4])
      const body: HunkLine[] = []
      index += 1
      while ((oldLeft > 0 || newLeft > 0) && index < lines.length) {
        const row = lines[index] as string
        index += 1
        if (row.startsWith('\\')) continue
        const kind = row.length === 0 ? ' ' : row[0]
        if (kind !== ' ' && kind !== '-' && kind !== '+') throw new Error(`patch: a hunk line must start with " ", "-", or "+": ${row}`)
        body.push({ kind, text: row.slice(1) })
        if (kind !== '+') oldLeft -= 1
        if (kind !== '-') newLeft -= 1
      }
      if (oldLeft > 0 || newLeft > 0) throw new Error(`patch: the hunk "${header[0]}" ends before the line counts in its header`)
      while ((lines[index] ?? '').startsWith('\\')) index += 1
      hunks.push({ anchors: [], oldStart: Number(header[1]), lines: body, endOfFile: false })
    }
    if (newPath === undefined && oldPath !== undefined) files.push({ kind: 'delete', path: oldPath })
    else if (oldPath === undefined && newPath !== undefined) {
      const content = hunks.flatMap(hunk => hunk.lines.filter(row => row.kind === '+').map(row => row.text))
      files.push({ kind: 'add', path: newPath, content: content.length === 0 ? '' : `${content.join('\n')}\n` })
    } else if (oldPath !== undefined && newPath !== undefined) {
      if (oldPath !== newPath) throw new Error(`patch: renaming ${oldPath} to ${newPath} is not supported; use move_file for the rename and patch for the content`)
      files.push({ kind: 'update', path: newPath, hunks })
    }
  }
  return files
}

/**
 * Parse a unified diff or a `*** Begin Patch` envelope.
 * @param patch - the patch text.
 * @returns one entry per file, in order.
 * @throws an `Error` when the text is neither format or names no file.
 */
export function parsePatch(patch: string): FilePatch[] {
  const lines = patch.replaceAll('\r\n', '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const files = isEnvelope(lines) ? parseEnvelope(lines) : parseUnified(lines)
  if (files.length === 0) {
    throw new Error('patch: no file found; write a unified diff (--- a/path, +++ b/path, @@ hunks) or a *** Begin Patch envelope with *** Update File: path')
  }
  return files
}

/**
 * The new lines of a hunk that matched loosely: context lines keep the file's own text, and for an
 * indentation-tolerant match the added lines shift by the indentation difference of the first
 * removed line (or the first line when nothing is removed).
 * @param rows - the hunk's lines.
 * @param matched - the file lines the hunk's old lines matched.
 * @param level - how loosely they matched.
 * @returns the lines that replace `matched`.
 */
function fitNewLines(rows: readonly HunkLine[], matched: readonly string[], level: MatchLevel): string[] {
  const old = rows.filter(row => row.kind !== '+')
  const reference = Math.max(0, old.findIndex(row => row.kind === '-' && row.text.trim().length > 0))
  const from = (old[reference] as HunkLine).text
  const to = matched[reference] as string
  const out: string[] = []
  let position = 0
  for (const row of rows) {
    if (row.kind === '+') {
      out.push(level === 'indentation' ? (reindent([row.text], from, to)[0] as string) : row.text)
      continue
    }
    if (row.kind === ' ') out.push(matched[position] as string)
    position += 1
  }
  return out
}

/** The start of the old lines a hunk matches in the current lines, and how loosely. */
function locateHunk(
  lines: readonly string[],
  hunk: Hunk,
  oldBlock: readonly string[],
  from: number,
  hint: number | undefined,
): { index: number; level: MatchLevel } {
  for (const [level, normalize] of LEVELS) {
    let found = findBlock(lines, oldBlock, normalize, from)
    if (hunk.endOfFile) found = found.filter(index => index + oldBlock.length === lines.length)
    if (found.length === 0) continue
    if (hint === undefined) return { index: found[0] as number, level }
    const nearest = found.reduce((best, index) => (Math.abs(index - hint) < Math.abs(best - hint) ? index : best))
    return { index: nearest, level }
  }
  const preview = oldBlock.slice(0, 3).join('\n')
  throw new Error(`its lines were not found, even ignoring trailing whitespace and indentation:\n${preview}${nearestHint(lines, oldBlock)}`)
}

/**
 * Apply update hunks to a text, in order. A hunk's old lines are looked for after the previous hunk
 * and its anchors, nearest the line number a unified diff gives, first exactly and then ignoring
 * trailing whitespace and indentation; an indentation-tolerant match re-indents the new lines.
 * @param text - the current file text.
 * @param hunks - the hunks.
 * @returns the new text, the hunk count, and the loosest comparison used.
 * @throws an `Error` naming the first hunk that does not apply.
 */
export function applyHunks(text: string, hunks: readonly Hunk[]): TextChange {
  const shape = splitText(text)
  const lines = [...shape.lines]
  let cursor = 0
  let delta = 0
  let loosest: MatchLevel = 'exact'
  for (const [number, hunk] of hunks.entries()) {
    try {
      let from = cursor
      for (const anchor of hunk.anchors) {
        const wanted = anchor.trim()
        let found = lines.findIndex((line, index) => index >= from && line.trim() === wanted)
        if (found === -1) found = lines.findIndex((line, index) => index >= from && line.includes(wanted))
        if (found === -1) throw new Error(`its anchor "${anchor}" was not found`)
        from = found + 1
      }
      const oldBlock = hunk.lines.filter(line => line.kind !== '+').map(line => line.text)
      let newBlock = hunk.lines.filter(line => line.kind !== '-').map(line => line.text)
      const hint = hunk.oldStart === undefined ? undefined : hunk.oldStart - 1 + delta
      let index: number
      if (oldBlock.length === 0) {
        // A pure insertion goes after its anchors, after the line a unified diff names, or at the end.
        if (hunk.endOfFile || (hunk.anchors.length === 0 && hint === undefined)) index = lines.length
        else index = hunk.anchors.length > 0 ? from : Math.min(lines.length, (hint as number) + 1)
      } else {
        const located = locateHunk(lines, hunk, oldBlock, from, hint)
        index = located.index
        if (LEVEL_RANK[located.level] > LEVEL_RANK[loosest]) loosest = located.level
        if (located.level !== 'exact') newBlock = fitNewLines(hunk.lines, lines.slice(index, index + oldBlock.length), located.level)
      }
      lines.splice(index, oldBlock.length, ...newBlock)
      delta += newBlock.length - oldBlock.length
      cursor = index + newBlock.length
    } catch (error) {
      throw new Error(`hunk ${String(number + 1)} of ${String(hunks.length)} did not apply: ${(error as Error).message}`, { cause: error })
    }
  }
  const finalNewline = shape.finalNewline || (shape.lines.length === 0 && lines.length > 0)
  return { text: joinText(lines, { eol: shape.eol, finalNewline }), matches: hunks.length, level: loosest }
}

/**
 * File paths a patch call names, for checkpoints and post-edit checks: every `file_path` and every
 * file a `diff` operation's patch names. A preview names none; an unreadable patch adds nothing.
 * @param args - the call's raw arguments.
 * @returns the paths, in order, without duplicates.
 */
export function patchPaths(args: unknown): string[] {
  const value = (typeof args === 'object' && args !== null ? args : {}) as { operations?: unknown; preview?: unknown }
  if (value.preview === true || !Array.isArray(value.operations)) return []
  const paths: string[] = []
  for (const entry of value.operations as unknown[]) {
    const operation = (typeof entry === 'object' && entry !== null ? entry : {}) as { op?: unknown; file_path?: unknown; patch?: unknown }
    if (typeof operation.file_path === 'string' && operation.file_path.length > 0) paths.push(operation.file_path)
    if (operation.op === 'diff' && typeof operation.patch === 'string') {
      try {
        paths.push(...parsePatch(operation.patch).map(file => file.path))
      } catch {
        // A patch that does not parse fails the call itself; here it simply names no files.
      }
    }
  }
  return [...new Set(paths)]
}
