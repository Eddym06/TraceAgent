/**
 * The `lsp_rename` tool's planning and publication, and the workspace-edit publication it shares with
 * `lsp_code_action`. The language server only computes the edits; every byte that reaches a file goes
 * through `ctx.fs` under a version guard and inside one `ctx.executionSafety` transaction, so an edit
 * lands in every file or in none of them.
 * @module @eddym06/traceagent-tool-lsp/rename
 */

import type { Context } from '@eddym06/cordis'
import type { FsTarget, FsVersion } from '@eddym06/traceagent-fs'
import type { LspFileEdit, LspPosition, LspTextEdit } from '@eddym06/traceagent-lsp'
import { LspError } from '@eddym06/traceagent-lsp'
import { rollbackAndRethrow } from '@eddym06/traceagent-execution-safety'
import { formatValidationFailure } from '@eddym06/traceagent-edit-validation'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { renderUri } from './render.ts'

/** Default cap on the files one rename may change before the call fails instead of applying it. */
export const DEFAULT_MAX_RENAME_FILES = 200

/** Default cap, in bytes, on each file a rename reads. */
export const DEFAULT_MAX_RENAME_FILE_BYTES = 4 * 1024 * 1024

/** The raw, schema-typed `lsp_rename` arguments. */
export interface RenameToolArgs {
  readonly file_path: string
  readonly line: number
  readonly character: number
  readonly new_name: string
  readonly preview?: boolean
}

/** Validated `lsp_rename` arguments, in the seam's zero-based coordinates. */
export interface RenameToolInput {
  readonly filePath: string
  readonly position: LspPosition
  readonly newName: string
  readonly preview: boolean
}

/** One file a rename changes, as the result schema types it. */
export interface RenameFileEntry {
  /** Workspace-relative display path. */
  readonly path: string
  /** How many replacements the server asked for in this file. */
  readonly edits: number
}

/** The `lsp_rename` result value. */
export interface RenameValue {
  readonly mode: 'preview' | 'apply'
  /** The text the edits replaced, when every replacement replaced the same text. */
  readonly oldName?: string
  readonly newName: string
  readonly files: RenameFileEntry[]
}

/** The limits one rename runs under. */
export interface RenameLimits {
  readonly maxFiles: number
  readonly maxFileBytes: number
}

/** The services a rename needs beyond the seam. */
export type RenameContext = Pick<Context, 'fs' | 'executionSafety' | 'editValidation' | 'lsp' | 'emit'>

/** Who publishes a workspace edit, for its error messages: the tool name and what the edit is. */
export interface EditSource {
  /** The model-facing tool, such as `lsp_rename`. */
  readonly tool: string
  /** What the edit is, such as `rename` or `code action`. */
  readonly subject: string
}

const RENAME_SOURCE: EditSource = { tool: 'lsp_rename', subject: 'rename' }

/**
 * Convert a model cursor to the seam's position. The model counts from 1; the seam (and protocol)
 * count from 0.
 * @param line - the one-based line.
 * @param character - the one-based UTF-16 column.
 * @returns the zero-based position.
 * @throws Error when either coordinate is not a positive integer.
 */
export function cursorPosition(line: number, character: number): LspPosition {
  for (const [name, value] of [['line', line], ['character', character]] as const) {
    if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer (one-based)`)
  }
  return { line: line - 1, character: character - 1 }
}

/**
 * Validate and convert the `lsp_rename` arguments.
 * @param args - the schema-validated raw arguments.
 * @returns the validated input, with a zero-based position.
 * @throws Error when the file or the new name is empty, or a coordinate is not a positive integer.
 */
export function parseRenameArgs(args: RenameToolArgs): RenameToolInput {
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  if (args.new_name.trim().length === 0 || /\s/u.test(args.new_name)) {
    throw new Error('new_name must be a non-empty identifier without whitespace')
  }
  return {
    filePath: args.file_path,
    position: cursorPosition(args.line, args.character),
    newName: args.new_name,
    preview: args.preview === true,
  }
}

/**
 * The UTF-16 offset of every line start. LSP ends a line at `\r\n`, `\n`, or `\r`, so all three
 * count here, and a position's line indexes this list.
 * @param text - the document text.
 * @returns the offsets, the first always zero.
 */
export function lineStarts(text: string): number[] {
  const starts = [0]
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code === 13 && text.charCodeAt(index + 1) === 10) index++
    if (code === 10 || code === 13) starts.push(index + 1)
  }
  return starts
}

/**
 * The UTF-16 offset of a protocol position. A character past the end of its line means the end of
 * that line, as the protocol defines; a line past the end of the document is malformed.
 * @param text - the document text.
 * @param starts - the document's {@link lineStarts}.
 * @param position - the zero-based position.
 * @param subject - what the edit is, named in the error (default `rename`).
 * @returns the offset into `text`.
 * @throws {LspError} `LSP_MALFORMED_RESPONSE` for a line the document does not have.
 */
export function offsetAt(text: string, starts: readonly number[], position: LspPosition, subject = 'rename'): number {
  const start = starts[position.line]
  if (start === undefined || position.character < 0) {
    throw new LspError(`${subject} named line ${String(position.line + 1)}, which the document does not have`, 'LSP_MALFORMED_RESPONSE')
  }
  const next = starts[position.line + 1]
  let end = next ?? text.length
  // The line's own terminator is not part of its characters.
  if (next !== undefined) end -= text.charCodeAt(next - 1) === 10 && text.charCodeAt(next - 2) === 13 ? 2 : 1
  return Math.min(start + position.character, end)
}

/**
 * Apply one document's text edits. Every range refers to the document before any edit, so the
 * edits are resolved to offsets first and applied from the end; two edits that overlap have no
 * defined result, so they fail the rename instead of guessing an order.
 * @param text - the document text.
 * @param edits - the server's edits for this document.
 * @param subject - what the edit is, named in an error (default `rename`).
 * @returns the edited text and the distinct texts the edits replaced.
 * @throws {LspError} `LSP_MALFORMED_RESPONSE` for an inverted, out-of-range, or overlapping edit.
 */
export function applyTextEdits(text: string, edits: readonly LspTextEdit[], subject = 'rename'): { text: string; replaced: Set<string> } {
  const starts = lineStarts(text)
  const spans = edits.map((edit) => {
    const from = offsetAt(text, starts, edit.range.start, subject)
    const to = offsetAt(text, starts, edit.range.end, subject)
    if (to < from) throw new LspError(`${subject} returned an edit whose end precedes its start`, 'LSP_MALFORMED_RESPONSE')
    return { from, to, newText: edit.newText }
  }).sort((left, right) => left.from - right.from || left.to - right.to)
  for (let index = 1; index < spans.length; index++) {
    const previous = spans[index - 1]
    const current = spans[index]
    /* v8 ignore next -- index starts at 1 and stays below length, so both neighbors exist. */
    if (previous === undefined || current === undefined) continue
    if (current.from < previous.to) {
      throw new LspError(`${subject} returned overlapping edits in one document`, 'LSP_MALFORMED_RESPONSE')
    }
  }
  const replaced = new Set<string>()
  let result = text
  for (const span of [...spans].reverse()) {
    replaced.add(text.slice(span.from, span.to))
    result = `${result.slice(0, span.from)}${span.newText}${result.slice(span.to)}`
  }
  return { text: result, replaced }
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const

/**
 * Decode a file for editing. A UTF-8 byte-order mark is kept aside, because a server counts
 * positions in the text after it; invalid UTF-8 fails rather than being replaced, since writing the
 * replacement characters back would corrupt the file.
 * @param bytes - the file's bytes.
 * @param path - the display path, for the error.
 * @param tool - the tool named in the error (default `lsp_rename`).
 * @returns the byte-order mark, if any, and the text after it.
 * @throws Error when the bytes are not valid UTF-8.
 */
export function decodeSource(bytes: Uint8Array, path: string, tool = 'lsp_rename'): { bom: Uint8Array; text: string } {
  const hasBom = UTF8_BOM.every((byte, index) => bytes[index] === byte)
  const body = hasBom ? bytes.subarray(UTF8_BOM.length) : bytes
  try {
    return {
      bom: hasBom ? Uint8Array.from(UTF8_BOM) : new Uint8Array(),
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body),
    }
  } catch (error: unknown) {
    throw new Error(`${tool}: ${path} is not valid UTF-8, so it cannot be edited`, { cause: error })
  }
}

/** One file a rename will write. */
interface PlannedFile {
  readonly target: FsTarget
  readonly path: string
  readonly version: FsVersion
  readonly after: Uint8Array
  readonly edits: number
}

/**
 * Turn the server's workspace edit into planned writes, reading every file first. Nothing is written
 * here, so a file outside the workspace, a missing file, or a malformed edit fails the call before
 * any change lands.
 */
async function planFiles(
  ctx: RenameContext,
  root: FsTarget,
  changes: readonly LspFileEdit[],
  workspaceUri: string,
  limits: RenameLimits,
  signal: AbortSignal,
  source: EditSource,
): Promise<{ planned: PlannedFile[]; replaced: Set<string> }> {
  const planned: PlannedFile[] = []
  const replaced = new Set<string>()
  const rootPath = ctx.fs.processPath(root)
  for (const change of changes) {
    const path = renderUri(change.uri, workspaceUri)
    if (path.startsWith('file:') || !change.uri.startsWith('file:')) {
      throw new Error(`${source.tool}: the server asked to edit ${change.uri}, which is not a file this tool can write`)
    }
    const target = await ctx.fs.resolve(path, { cwd: rootPath, signal })
    if (!ctx.fs.contains(root, target)) {
      throw new Error(`${source.tool}: the ${source.subject} would edit ${target.displayPath}, which is outside the workspace; nothing was changed`)
    }
    const info = await ctx.fs.stat(target, signal)
    if (info?.type !== 'file') throw new Error(`${source.tool}: ${target.displayPath} is not an existing regular file`)
    const bytes = await ctx.fs.readBytes(target, signal, limits.maxFileBytes)
    const decoded = decodeSource(bytes, target.displayPath, source.tool)
    const edited = applyTextEdits(decoded.text, change.edits, source.subject)
    for (const text of edited.replaced) replaced.add(text)
    if (edited.text === decoded.text) continue
    const body = new TextEncoder().encode(edited.text)
    const after = new Uint8Array(decoded.bom.length + body.length)
    after.set(decoded.bom)
    after.set(body, decoded.bom.length)
    planned.push({ target, path, version: info.version, after, edits: change.edits.length })
  }
  return { planned, replaced }
}

/** A planned workspace edit: the files it changes, the texts it replaced, and how to publish it. */
export interface PlannedWorkspaceEdit {
  /** One entry per file whose text changes, in server order. */
  readonly files: RenameFileEntry[]
  /** The distinct texts the edits replaced, across every file. */
  readonly replaced: ReadonlySet<string>
  /**
   * Write every planned file under the version it was read at, validate the result with
   * `ctx.editValidation`, and commit; any failure restores every file already written.
   */
  readonly publish: () => Promise<void>
}

/**
 * Plan a server-computed workspace edit against the session workspace, reading and editing each file
 * in memory. Nothing is written until the returned `publish` runs, so a file outside the workspace, a
 * missing file, or a malformed edit fails before any change lands.
 * @param ctx - the context carrying the filesystem services.
 * @param exec - the tool execution, for cancellation, the session sandbox policy, and observation.
 * @param workspaceRoot - the session workspace the server was started for.
 * @param changes - the server's per-document edits; entries without edits are ignored.
 * @param workspaceUri - the server's canonical workspace URI, for relativizing document URIs.
 * @param limits - the caps this edit runs under.
 * @param source - the tool and subject named in errors.
 * @returns the plan.
 * @throws Error when the edit touches more than `limits.maxFiles` files or a file it cannot write.
 */
export async function planWorkspaceEdit(
  ctx: RenameContext,
  exec: ToolExecution,
  workspaceRoot: string,
  changes: readonly LspFileEdit[],
  workspaceUri: string,
  limits: RenameLimits,
  source: EditSource,
): Promise<PlannedWorkspaceEdit> {
  const touched = changes.filter(change => change.edits.length > 0)
  if (touched.length > limits.maxFiles) {
    throw new Error(`${source.tool}: the ${source.subject} would change ${String(touched.length)} files, over the ${String(limits.maxFiles)}-file limit; nothing was changed`)
  }
  const root = await ctx.fs.resolve(workspaceRoot, { signal: exec.signal })
  const { planned, replaced } = await planFiles(ctx, root, touched, workspaceUri, limits, exec.signal, source)
  const publish = async (): Promise<void> => {
    if (planned.length === 0) return
    const sandboxPolicy = await ctx.executionSafety.standingPolicy(exec.agent?.session)
    const transaction = await ctx.executionSafety.begin(
      planned.map(file => file.target),
      { signal: exec.signal, ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
    )
    const observed: { target: FsTarget; version: FsVersion }[] = []
    try {
      for (const file of planned) {
        const outcome = await ctx.fs.writeBytes(
          file.target,
          file.after,
          { kind: 'replaceIfVersion', version: file.version },
          exec.signal,
          sandboxPolicy,
        )
        observed.push({ target: file.target, version: outcome.version })
      }
      // Validation runs with every write landed and the transaction open, so a failing check
      // restores the tree instead of publishing a broken edit.
      const validation = await ctx.editValidation.verify(exec.signal)
      if (!validation.ok) throw new Error(formatValidationFailure(validation))
    } catch (error: unknown) {
      return await rollbackAndRethrow(transaction, error)
    }
    transaction.commit()
    for (const entry of observed) {
      ctx.emit('fs/observed', entry.target, { kind: 'present', version: entry.version }, exec)
    }
  }
  return { files: planned.map(file => ({ path: file.path, edits: file.edits })), replaced, publish }
}

/**
 * Ask the server for a rename and apply it to every file it names, atomically.
 *
 * A preview plans everything, including reading and editing each file in memory, and writes nothing.
 * An apply publishes the plan through {@link planWorkspaceEdit}.
 *
 * @param ctx - the context carrying the seam and the filesystem services.
 * @param exec - the tool execution, for cancellation, the session sandbox policy, and observation.
 * @param workspaceRoot - the session workspace the server was started for.
 * @param input - the validated arguments.
 * @param limits - the caps this rename runs under.
 * @returns the result value.
 */
export async function renameSymbol(
  ctx: RenameContext,
  exec: ToolExecution,
  workspaceRoot: string,
  input: RenameToolInput,
  limits: RenameLimits,
): Promise<RenameValue> {
  const result = await ctx.lsp.query({
    operation: 'rename',
    filePath: input.filePath,
    position: input.position,
    newName: input.newName,
    workspaceRoot,
  }, exec.signal)
  if (result.kind !== 'workspaceEdit') {
    throw new LspError(`rename answered with a ${result.kind} result`, 'LSP_MALFORMED_RESPONSE')
  }
  if (!result.changes.some(change => change.edits.length > 0)) {
    throw new Error('lsp_rename: the server found nothing to rename at that position; put the cursor on the symbol\'s name')
  }
  const plan = await planWorkspaceEdit(ctx, exec, workspaceRoot, result.changes, result.resolvedWorkspaceUri, limits, RENAME_SOURCE)
  const oldName = plan.replaced.size === 1 ? [...plan.replaced][0] : undefined
  const value = (mode: 'preview' | 'apply'): RenameValue => ({
    mode,
    ...oldName === undefined ? {} : { oldName },
    newName: input.newName,
    files: plan.files,
  })
  if (input.preview) return value('preview')
  await plan.publish()
  return value('apply')
}

/**
 * Render the model-facing summary: what was renamed and where, one line per file.
 * @param value - the result value.
 * @returns the rendered text.
 */
export function formatRename(value: RenameValue): string {
  const edits = value.files.reduce((sum, file) => sum + file.edits, 0)
  const subject = value.oldName === undefined ? `to ${value.newName}` : `${value.oldName} to ${value.newName}`
  const verb = value.mode === 'preview' ? 'Would rename' : 'Renamed'
  const tail = value.mode === 'preview' ? ' (no files changed)' : ''
  if (value.files.length === 0) return `Renaming ${subject} changes no text.`
  const header = `${verb} ${subject}: ${String(edits)} edit${edits === 1 ? '' : 's'} in ${String(value.files.length)} file${value.files.length === 1 ? '' : 's'}${tail}.`
  return [header, ...value.files.map(file => `${file.path}  (${String(file.edits)})`)].join('\n')
}
