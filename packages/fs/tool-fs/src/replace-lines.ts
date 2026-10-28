/**
 * Model-facing replacement or deletion of an inclusive range of whole lines. It reads the file,
 * splices the range in memory, and writes the result back with the guard from the single
 * `fs/write-intent` slot (or the version just observed when no policy is mounted). Each line keeps
 * its own terminator, so CRLF files, mixed endings, and a missing final newline survive the splice.
 * @module @eddym06/traceagent-tool-fs/src/replace-lines
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { DiffCallView, DiffResultView, ToolResult } from '@eddym06/traceagent-tools'
import { FsError } from '@eddym06/traceagent-fs'
import type { FsWriteIntent, FsWriteOutcome } from '@eddym06/traceagent-fs'
import { changedLineCounts, computeHunkDiffs, diffsFromMeta } from './diff.ts'
import { remediateFsError } from './error.ts'
import { describeMutations, runMutation, validatesMutations } from './mutation.ts'
import { sessionResolveOptions } from './session-cwd.ts'
import type { FsSandboxController } from './sandbox.ts'

/** Validated `replace_lines` arguments after defaulting. */
interface ReplaceLinesInput {
  filePath: string
  startLine: number
  endLine: number
  newText: string
  expectedText: string | undefined
}

/**
 * The `replace_lines` tool's validated arguments: the base parameters plus the
 * two escalation fields, advertised only under a confining `ctx.fs`.
 */
interface ReplaceLinesToolArgs {
  file_path: string
  start_line: number
  end_line: number
  new_text?: string
  expected_text?: string
  sandbox_permissions?: string
  justification?: string
}

/** One line of a file: its text without terminator, and the terminator that followed it. */
interface FileLine {
  text: string
  eol: '' | '\n' | '\r\n'
}

/** The splice of one range: the complete new file text and the lines it replaced. */
export interface LineSplice {
  /** Complete file text after the splice, with original line terminators preserved. */
  content: string
  /** Number of lines the file had before the splice. */
  totalLines: number
  /** Number of lines inserted in place of the range. */
  insertedLines: number
}

const FILE_LINE = /[^\n]*\n|[^\n]+$/gu

/**
 * Validate value constraints the schema DSL can't express: a non-blank `file_path`, integer line
 * numbers with `1 <= start_line <= end_line`, and a missing `new_text` meaning "delete the range".
 * @param args - the schema-validated raw tool arguments.
 * @returns the camelCased input with `new_text` defaulted to the empty string.
 */
export function parseReplaceLinesArgs(args: {
  file_path: string
  start_line: number
  end_line: number
  new_text?: string
  expected_text?: string
}): ReplaceLinesInput {
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  if (!Number.isInteger(args.start_line) || args.start_line < 1) throw new Error('start_line must be a positive integer')
  if (!Number.isInteger(args.end_line) || args.end_line < args.start_line) {
    throw new Error('end_line must be an integer greater than or equal to start_line')
  }
  return {
    filePath: args.file_path,
    startLine: args.start_line,
    endLine: args.end_line,
    newText: args.new_text ?? '',
    expectedText: args.expected_text,
  }
}

/**
 * Split text into lines the way `read` numbers them: a final terminator does not start another
 * line, and a trailing CR before LF belongs to the terminator.
 * @param raw - the file text exactly as stored.
 * @returns every line with its own terminator.
 */
function splitFileLines(raw: string): FileLine[] {
  return Array.from(raw.matchAll(FILE_LINE), ([match]): FileLine => {
    if (match.endsWith('\r\n')) return { text: match.slice(0, -2), eol: '\r\n' }
    if (match.endsWith('\n')) return { text: match.slice(0, -1), eol: '\n' }
    return { text: match, eol: '' }
  })
}

/**
 * Split replacement text into lines. An empty string is zero lines; otherwise one trailing newline
 * only terminates the last line, so `"x"` and `"x\n"` both insert exactly one line.
 * @param newText - the replacement text; CRLF is read as LF.
 * @returns the lines to insert, without terminators.
 */
export function replacementLines(newText: string): string[] {
  if (newText === '') return []
  const normalized = newText.replaceAll('\r\n', '\n')
  return (normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized).split('\n')
}

/**
 * Count lines in prose.
 * @param count - the number of lines.
 * @returns `1 line` or `N lines`.
 */
function countLines(count: number): string {
  return `${count} ${count === 1 ? 'line' : 'lines'}`
}

/**
 * Describe a range as `line N` or `lines N-M`.
 * @param startLine - first line.
 * @param endLine - last line.
 * @returns the range as a noun phrase.
 */
function describeRange(startLine: number, endLine: number): string {
  return startLine === endLine ? `line ${startLine}` : `lines ${startLine}-${endLine}`
}

/**
 * Render lines with their 1-based numbers, the way `read` shows them.
 * @param lines - the lines to show.
 * @param firstNumber - the number of the first line.
 * @returns one `number: text` row per line.
 */
function numberLines(lines: readonly FileLine[], firstNumber: number): string {
  return lines.map((line, index) => `${firstNumber + index}: ${line.text}`).join('\n')
}

/**
 * Replace an inclusive 1-based line range of `raw` with `newText`. New lines use the file's
 * dominant terminator, except that the last one inherits the terminator of the last replaced line,
 * so a file without a final newline stays without one.
 * @param raw - the file text exactly as stored.
 * @param startLine - first line of the range, 1-based.
 * @param endLine - last line of the range, inclusive.
 * @param newText - replacement text; empty deletes the range.
 * @param expectedText - when given, the exact current text of the range.
 * @returns the new file text and line counts.
 * @throws Error when the range lies outside the file or `expectedText` does not match it.
 */
export function spliceLines(
  raw: string,
  startLine: number,
  endLine: number,
  newText: string,
  expectedText?: string,
): LineSplice {
  const lines = splitFileLines(raw)
  const totalLines = lines.length
  if (startLine > totalLines) {
    throw new Error(`start_line ${startLine} is beyond the end of the file (${countLines(totalLines)})`)
  }
  if (endLine > totalLines) {
    throw new Error(`end_line ${endLine} is beyond the end of the file (${countLines(totalLines)})`)
  }
  const replaced = lines.slice(startLine - 1, endLine)
  if (expectedText !== undefined) {
    const normalized = expectedText.replaceAll('\r\n', '\n')
    const expected = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
    if (expected !== replaced.map(line => line.text).join('\n')) {
      throw new Error(`expected_text does not match ${describeRange(startLine, endLine)}; the current lines are:\n${numberLines(replaced, startLine)}`)
    }
  }
  const crlf = lines.filter(line => line.eol === '\r\n').length
  const lf = lines.filter(line => line.eol === '\n').length
  const fileEol = crlf > lf ? '\r\n' : '\n'
  const lastEol = (replaced.at(-1) as FileLine).eol
  const inserted = replacementLines(newText)
  const before = lines.slice(0, startLine - 1)
  const insertedLines: FileLine[] = inserted.map((text, index) => ({
    text,
    eol: index === inserted.length - 1 ? lastEol : fileEol,
  }))
  // Deleting an unterminated last line must not leave the new last line terminated.
  const previous = before.at(-1)
  if (inserted.length === 0 && lastEol === '' && previous !== undefined) {
    before[before.length - 1] = { text: previous.text, eol: '' }
  }
  const content = [...before, ...insertedLines, ...lines.slice(endLine)]
    .map(line => line.text + line.eol)
    .join('')
  return { content, totalLines, insertedLines: inserted.length }
}

/**
 * Format a line replacement as one model-facing sentence.
 * @param displayPath - the backend-resolved path shown to the model.
 * @param startLine - first replaced line.
 * @param endLine - last replaced line.
 * @param insertedLines - number of lines inserted in place of the range.
 * @returns the confirmation sentence, including how later line numbers moved.
 */
export function formatReplaceLinesOutput(displayPath: string, startLine: number, endLine: number, insertedLines: number): string {
  const removed = endLine - startLine + 1
  const delta = insertedLines - removed
  const action = insertedLines === 0
    ? `deleted ${describeRange(startLine, endLine)}`
    : `replaced ${describeRange(startLine, endLine)} with ${countLines(insertedLines)}`
  const shift = delta === 0 ? '' : ` Line numbers after line ${endLine} moved by ${delta > 0 ? '+' : ''}${delta}.`
  return `The file ${displayPath} has been updated: ${action}.${shift}`
}

/**
 * Register the `replace_lines` tool and its scope-aware system-prompt guidance.
 * @param ctx - the plugin context; registrations are effects scoped to it, and execution uses its `fs` service.
 * @param sandbox - the shared sandbox-escalation API (advertisement, mode stamping, denial mapping).
 */
export function applyReplaceLinesTool(ctx: Context, sandbox: FsSandboxController): void {
  ctx.systemPrompt.section({
    name: 'tool:replace_lines',
    order: ctx.systemPrompt.getSectionOrder('TOOL_REPLACE_LINES'),
    text: ({ scope }) => ctx.tools.get('replace_lines', scope) === undefined
      ? ''
      : 'Use the replace_lines tool to replace or delete whole lines of an existing UTF-8 text file when you already know their 1-based line numbers, both ends inclusive, as read shows them. An empty new_text deletes the lines. Pass expected_text with the current lines so a wrong range fails instead of overwriting other code. Line numbers move after every change, so read again before the next call. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.'
        + (ctx.tools.get('edit', scope) === undefined ? '' : ' Prefer edit when the change is easier to locate by its text.')
        + (validatesMutations(ctx) ? ` This deployment checks ${describeMutations(ctx)} after every change and restores the file when a check fails, so a change that reports success has already passed them; do not re-run those checks by hand after editing.` : ''),
  })

  ctx.tools.register(defineTool({
    name: 'replace_lines',
    description: 'Replace or delete an inclusive range of whole lines in an existing UTF-8 text file, by 1-based line number.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to edit, resolved by the filesystem backend.' },
      start_line: { type: 'number', required: true, description: '1-based first line to replace, as shown by read.' },
      end_line: { type: 'number', required: true, description: '1-based last line to replace, inclusive. Must be at least start_line.' },
      new_text: { type: 'string', description: 'Text that takes the place of the lines. Defaults to the empty string, which deletes them.' },
      expected_text: { type: 'string', description: 'The exact current text of the lines. When given and different, nothing is written and the actual lines are reported.' },
      ...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          before: { type: 'string', required: true },
          after: { type: 'string', required: true },
        },
      },
      render: (args, value) => [{
        type: 'text',
        text: formatReplaceLinesOutput(value.path, args.start_line, args.end_line, replacementLines(args.new_text ?? '').length),
      }],
      presentationMeta: (args, value) => {
        const delta = changedLineCounts(value.before, value.after)
        return {
          diffs: computeHunkDiffs(args.file_path, value.before, value.after)
            .map(({ path, oldText, newText }) => ({ path, oldText, newText })),
          fileDeltas: [{ path: args.file_path, linesAdded: delta.added, linesRemoved: delta.removed }],
        }
      },
    },
    async execute(args: ReplaceLinesToolArgs, exec) {
      const input = parseReplaceLinesArgs(args)
      // Resolve the per-call sandbox policy BEFORE anything executes; an
      // escalating call throws its distinct text on any non-grant.
      const sandboxPolicy = await sandbox.resolvePolicy('replace_lines', args, exec)
      const target = await ctx.fs.resolve(
        input.filePath,
        await sessionResolveOptions(ctx, exec, input.filePath, sandboxPolicy?.workspaceRoot),
      )
      const mutated = await runMutation(ctx, exec, target, async () => {
        let written: FsWriteOutcome
        try {
          const info = await ctx.fs.stat(target, exec.signal)
          if (info === undefined) throw new FsError(`cannot edit "${target.displayPath}": not found`, 'FS_NOT_FOUND')
          if (info.type !== 'file') throw new FsError(`cannot edit "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
          // The policy's write intent says `createIfAbsent` for a file it has not
          // seen read; this tool never creates, so that answer means "not read".
          const intent = await ctx.waterfall('fs/write-intent', target, exec, () => undefined)
          if (intent?.kind === 'createIfAbsent') {
            throw new FsError(`cannot edit "${target.displayPath}": file has not been read`, 'FS_NOT_OBSERVED')
          }
          // Without a policy the version just stat'ed guards the read-splice-write
          // cycle, so a concurrent change fails as stale instead of being lost.
          const guard: FsWriteIntent = intent ?? { kind: 'replaceIfVersion', version: info.version }
          const raw = await ctx.fs.readText(target, exec.signal)
          const spliced = spliceLines(raw, input.startLine, input.endLine, input.newText, input.expectedText)
          written = await ctx.fs.writeText(target, spliced.content, guard, exec.signal, sandboxPolicy)
        } catch (error: unknown) {
          throw remediateFsError(sandbox.mapError(error, sandboxPolicy), target.displayPath)
        }
        return { value: written }
      }, sandboxPolicy)
      const outcome = mutated.value
      ctx.emit('fs/observed', target, { kind: 'present', version: outcome.version }, exec)
      return {
        path: target.displayPath,
        // An update always reports the prior text; the file existed when it was read.
        before: outcome.before as string,
        after: outcome.after,
      }
    },
    // Pure display: a diff card of the intended replacement; the exact current lines are
    // known only when the model supplied expected_text.
    presentCall(args): DiffCallView {
      return {
        card: 'diff',
        title: `${args.new_text === undefined || args.new_text === '' ? 'Delete' : 'Replace'} ${describeRange(args.start_line, args.end_line)} of ${args.file_path}`,
        diffs: [{ path: args.file_path, oldText: args.expected_text || null, newText: args.new_text ?? '' }],
        locations: [{ path: args.file_path, line: args.start_line }],
      }
    },
    // Applied metadata replaces the call-time snippet; errors or malformed replay metadata use
    // the generic result rendering.
    presentResult(args, result: ToolResult): DiffResultView | undefined {
      if (result.isError) return undefined
      const diffs = diffsFromMeta(result.meta)
      if (diffs === undefined) return undefined
      return { card: 'diff', title: `Edit ${args.file_path}`, diffs }
    },
  }))
}
