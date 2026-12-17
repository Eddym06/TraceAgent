/**
 * A minimal, bounded unified-diff writer shared by every consumer that has to show
 * a change it computed in-process.
 *
 * The Session change source compares the bytes the change journal kept before a
 * turn with the file as it is now, and the editing tools compare a file before
 * and after a previewed edit; either may belong to a workspace that is not a
 * repository at all. Producing the patch here keeps those reads free of a second
 * process and of temporary files whose names would otherwise leak into the
 * rendered header, and the output is the same unified form the Files pane
 * already classifies and colours.
 *
 * The writer is deliberately bounded: it refuses inputs larger than the caller's
 * caps instead of guessing, and it never claims a change it did not compute.
 *
 * @module @eddym06/traceagent-util-unified-patch
 */

/** Most lines one side may hold before the writer refuses to diff it. */
export const MAX_PATCH_LINES = 20_000

/** Most cells the line alignment may fill; beyond it the answer is unavailable. */
export const MAX_PATCH_CELLS = 1_000_000

/** Context lines printed around each run of changes unless the caller asks for another number. */
export const DEFAULT_CONTEXT = 3

/** One classified body line: unchanged, added, or removed. */
type PatchLine = { readonly kind: 'context' | 'add' | 'del'; readonly text: string }

/** Split content into lines without inventing a trailing empty one. */
function lines(text: string): string[] {
  if (text === '') return []
  const result = text.split('\n')
  if (result.at(-1) === '') result.pop()
  return result
}

/**
 * Align two line arrays into the longest common subsequence.
 * @param before - the earlier lines.
 * @param after - the later lines.
 * @returns the classified edit script, or `undefined` when the inputs exceed the caps.
 */
function align(before: readonly string[], after: readonly string[]): PatchLine[] | undefined {
  if (before.length > MAX_PATCH_LINES || after.length > MAX_PATCH_LINES) return undefined
  // Trim the common prefix and suffix first, so a small edit in a large file
  // never pays for the whole matrix.
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1
  let suffix = 0
  while (suffix < before.length - prefix && suffix < after.length - prefix
    && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix += 1
  const oldMiddle = before.slice(prefix, before.length - suffix)
  const newMiddle = after.slice(prefix, after.length - suffix)
  if (oldMiddle.length * newMiddle.length > MAX_PATCH_CELLS) return undefined
  const script: PatchLine[] = [
    ...before.slice(0, prefix).map(text => ({ kind: 'context' as const, text })),
  ]
  // Classic LCS over the trimmed middles; the table is (oldMiddle + 1) rows of
  // (newMiddle + 1) columns, filled from the end so the walk goes forward.
  const rows = oldMiddle.length + 1
  const columns = newMiddle.length + 1
  const table = new Uint32Array(rows * columns)
  // The table holds a cell for every row and column pair, so the reads below
  // stay inside it; the cast states that instead of defaulting a missing cell.
  const cell = (row: number, column: number): number => table[row * columns + column] as number
  for (let row = oldMiddle.length - 1; row >= 0; row -= 1) {
    for (let column = newMiddle.length - 1; column >= 0; column -= 1) {
      table[row * columns + column] = oldMiddle[row] === newMiddle[column]
        ? cell(row + 1, column + 1) + 1
        : Math.max(cell(row + 1, column), cell(row, column + 1))
    }
  }
  let row = 0
  let column = 0
  while (row < oldMiddle.length && column < newMiddle.length) {
    if (oldMiddle[row] === newMiddle[column]) {
      script.push({ kind: 'context', text: oldMiddle[row] as string })
      row += 1
      column += 1
    } else if (cell(row + 1, column) >= cell(row, column + 1)) {
      script.push({ kind: 'del', text: oldMiddle[row] as string })
      row += 1
    } else {
      script.push({ kind: 'add', text: newMiddle[column] as string })
      column += 1
    }
  }
  for (; row < oldMiddle.length; row += 1) script.push({ kind: 'del', text: oldMiddle[row] as string })
  for (; column < newMiddle.length; column += 1) script.push({ kind: 'add', text: newMiddle[column] as string })
  script.push(...before.slice(before.length - suffix).map(text => ({ kind: 'context' as const, text })))
  return script
}

/** One run of lines that share a hunk, with the line numbers each side starts at. */
interface Hunk {
  readonly oldStart: number
  readonly newStart: number
  readonly lines: readonly PatchLine[]
}

/** Group an edit script into hunks that each carry `context` unchanged lines around its changes. */
function hunks(script: readonly PatchLine[], context: number): Hunk[] {
  // The line number each side holds immediately before the line at one index.
  const oldBefore: number[] = []
  const newBefore: number[] = []
  let oldLine = 1
  let newLine = 1
  for (const line of script) {
    oldBefore.push(oldLine)
    newBefore.push(newLine)
    if (line.kind !== 'add') oldLine += 1
    if (line.kind !== 'del') newLine += 1
  }
  const changes = script.flatMap((line, index) => (line.kind === 'context' ? [] : [index]))
  const result: Hunk[] = []
  let first = -1
  let last = -1
  const flush = (): void => {
    if (first < 0) return
    const from = Math.max(0, first - context)
    const to = Math.min(script.length, last + context + 1)
    result.push({
      oldStart: oldBefore[from] as number,
      newStart: newBefore[from] as number,
      lines: script.slice(from, to),
    })
    first = -1
    last = -1
  }
  for (const index of changes) {
    // Two runs separated by more than twice the context belong to separate hunks.
    if (first >= 0 && index - last - 1 > context * 2) flush()
    if (first < 0) first = index
    last = index
  }
  flush()
  return result
}

/**
 * Render a unified patch between two versions of one file.
 * @param path - workspace-relative path named in the header lines.
 * @param before - the earlier text, or `undefined` when the file did not exist.
 * @param after - the later text, or `undefined` when the file no longer exists.
 * @param context - unchanged lines kept around each change; a number past the file length keeps the whole file.
 * @returns the patch, or `undefined` when either side exceeds the writer's caps.
 */
export function unifiedPatch(
  path: string,
  before: string | undefined,
  after: string | undefined,
  context: number = DEFAULT_CONTEXT,
): string | undefined {
  const script = align(lines(before ?? ''), lines(after ?? ''))
  if (script === undefined) return undefined
  const body = hunks(script, context)
  if (body.length === 0) return ''
  const header = [
    `diff --git a/${path} b/${path}`,
    `--- ${before === undefined ? '/dev/null' : `a/${path}`}`,
    `+++ ${after === undefined ? '/dev/null' : `b/${path}`}`,
  ]
  const rendered = body.flatMap((hunk) => {
    const oldCount = hunk.lines.filter(line => line.kind !== 'add').length
    const newCount = hunk.lines.filter(line => line.kind !== 'del').length
    // An empty side names the line before the hunk, so a created file starts
    // at `-0,0` and a deleted one ends at `+0,0`, as `git diff` prints them.
    const oldStart = oldCount === 0 ? hunk.oldStart - 1 : hunk.oldStart
    const newStart = newCount === 0 ? hunk.newStart - 1 : hunk.newStart
    return [
      `@@ -${String(oldStart)},${String(oldCount)} +${String(newStart)},${String(newCount)} @@`,
      ...hunk.lines.map(line => `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${line.text}`),
    ]
  })
  return `${[...header, ...rendered].join('\n')}\n`
}

/** Most patch lines a multi-file preview prints unless the caller asks for another number. */
export const DEFAULT_PREVIEW_LINES = 200

/** One file whose change a multi-file preview shows. */
export interface PatchFile {
  /** Workspace-relative path named in the header lines. */
  readonly path: string
  /** The earlier text, or `undefined` when the file did not exist. */
  readonly before: string | undefined
  /** The later text, or `undefined` when the file no longer exists. */
  readonly after: string | undefined
}

/**
 * Render the unified patches of several files under one line budget.
 *
 * Files keep the caller's order. Lines past the budget are dropped whole and
 * counted, never cut mid-line, so every printed line is one the patch really
 * holds; a trailing line names how many were left out. A file too large for the
 * writer's caps is named instead of guessed at.
 *
 * @param files - the changed files, in the order to print them.
 * @param maxLines - most patch lines printed across every file; a non-positive value prints none.
 * @param context - unchanged lines kept around each change.
 * @returns the bounded patch text; empty when no file changed.
 */
export function boundedPatch(
  files: readonly PatchFile[],
  maxLines: number = DEFAULT_PREVIEW_LINES,
  context: number = DEFAULT_CONTEXT,
): string {
  const budget = Math.max(0, Math.floor(maxLines))
  const printed: string[] = []
  const unavailable: string[] = []
  let omitted = 0
  for (const file of files) {
    const patch = unifiedPatch(file.path, file.before, file.after, context)
    if (patch === undefined) {
      unavailable.push(file.path)
      continue
    }
    const body = patch === '' ? [] : patch.slice(0, -1).split('\n')
    const room = Math.max(0, budget - printed.length)
    printed.push(...body.slice(0, room))
    omitted += Math.max(0, body.length - room)
  }
  const notes = [
    ...omitted === 0 ? [] : [`… ${String(omitted)} more diff line${omitted === 1 ? '' : 's'} omitted.`],
    ...unavailable.map(path => `(no diff for ${path}: the file is too large to compare)`),
  ]
  return [...printed, ...notes].join('\n')
}
