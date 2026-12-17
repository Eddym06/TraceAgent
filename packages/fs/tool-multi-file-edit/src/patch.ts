/**
 * The `patch` tool: several edits across files in one call, applied all or nothing. An edit is a
 * tolerant literal replacement, a declaration replaced or anchored by name through the language
 * server, a new or removed file, or a unified diff / `*** Begin Patch` envelope. Every change is
 * worked out in memory first; a change that would leave a file with new syntax errors is refused
 * before anything is written, and the writes land in one execution-safety transaction.
 * @module @eddym06/traceagent-tool-multi-file-edit/src/patch
 */

import type { Context } from '@eddym06/cordis'
import { structuredPatch } from 'diff'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type { FsTarget, FsVersion } from '@eddym06/traceagent-fs'
import { rollbackAndRethrow } from '@eddym06/traceagent-execution-safety'
import { formatValidationFailure } from '@eddym06/traceagent-edit-validation'
import { syntaxIssues } from '@eddym06/traceagent-edit-diagnostics'
import { findDocumentSymbols, symbolLineSpan } from '@eddym06/traceagent-lsp'
import type { LspDocumentSymbol } from '@eddym06/traceagent-lsp'
import { lineDelta } from './checkpoint.ts'
import { workspaceTarget } from './workspace.ts'
import { applyHunks, findBlock, indentOf, joinText, parsePatch, reindent, replaceText, splitText } from './patch-text.ts'
import type { MatchLevel } from './patch-text.ts'

/** Largest number of operations one call may carry. */
export const MAX_OPERATIONS = 100

/** Syntax errors listed when a change is refused for breaking a file. */
const LISTED_SYNTAX_ERRORS = 3

/** One operation as the model sends it. */
export interface PatchOperation {
  readonly op: 'replace' | 'replace_symbol' | 'insert' | 'create' | 'delete' | 'diff'
  readonly file_path?: string
  readonly old_string?: string
  readonly new_string?: string
  readonly replace_all?: boolean
  readonly symbol?: string
  readonly position?: 'before' | 'after'
  readonly content?: string
  readonly patch?: string
}

/** The model's arguments. */
export interface PatchArgs {
  readonly operations: PatchOperation[]
  readonly preview?: boolean
  readonly allow_syntax_errors?: boolean
}

/** One file's outcome. */
export interface PatchFileOutcome {
  readonly path: string
  readonly operation: 'create' | 'update' | 'delete'
  readonly linesAdded: number
  readonly linesRemoved: number
}

/** The model-facing result. */
export interface PatchValue {
  readonly mode: 'preview' | 'apply'
  readonly files: PatchFileOutcome[]
  /** A unified diff of every change, cut to the configured number of lines. */
  readonly diff: string
  readonly warnings: string[]
}

/** One file's state while the call works it out in memory. */
interface FileState {
  readonly target: FsTarget
  /** Text on disk when first touched; `undefined` when the file did not exist. */
  readonly original: string | undefined
  readonly originalVersion: FsVersion | undefined
  /** Text after the operations so far; `undefined` when the file is (or will be) absent. */
  current: string | undefined
  outline?: readonly LspDocumentSymbol[]
}

/** Settings the tool reads from its plugin's config. */
export interface PatchSettings {
  /** Most diff lines the result shows; the rest is summarized. */
  readonly diffLines: number
}

/**
 * Validate what the schema cannot express.
 * @param args - the schema-validated arguments.
 * @throws an `Error` naming the first operation that is missing a field it needs.
 */
export function validatePatchArgs(args: PatchArgs): void {
  if (!Array.isArray(args.operations) || args.operations.length === 0) throw new Error('operations must contain at least one operation')
  if (args.operations.length > MAX_OPERATIONS) throw new Error(`operations cannot contain more than ${String(MAX_OPERATIONS)} entries`)
  for (const [index, operation] of args.operations.entries()) {
    const label = `operation ${String(index + 1)} (${operation.op})`
    const need = (field: keyof PatchOperation): void => {
      const value = operation[field]
      if (typeof value !== 'string' || (field !== 'new_string' && field !== 'content' && value.length === 0)) {
        throw new Error(`${label} needs ${field}`)
      }
    }
    if (operation.op === 'diff') {
      need('patch')
      continue
    }
    need('file_path')
    if (operation.op === 'replace') {
      need('old_string')
      need('new_string')
      if (operation.old_string === operation.new_string) throw new Error(`${label}: old_string and new_string must differ`)
    } else if (operation.op === 'replace_symbol') {
      need('symbol')
      need('new_string')
    } else if (operation.op === 'insert') {
      need('new_string')
      if (operation.position !== 'before' && operation.position !== 'after') throw new Error(`${label} needs position "before" or "after"`)
    } else if (operation.op === 'create') {
      need('content')
    }
  }
}

/**
 * The line just above a declaration where an insertion before it belongs: above any comment or
 * decorator lines directly attached to it.
 * @param lines - the file's lines.
 * @param first - the declaration's first line, zero-based.
 * @returns the zero-based line to insert at.
 */
export function attachedStart(lines: readonly string[], first: number): number {
  let start = first
  while (start > 0) {
    const above = (lines[start - 1] as string).trim()
    if (!/^(\/\/|\/\*|\*|#|@|--|"""|''')/.test(above) || above.length === 0) break
    start -= 1
  }
  return start
}

/**
 * Render the unified diff of every changed file, cut to a line budget.
 * @param changes - each file's display path and texts.
 * @param budget - most lines to show.
 * @returns the diff text.
 */
export function renderDiff(changes: ReadonlyArray<{ path: string; before: string; after: string }>, budget: number): string {
  const out: string[] = []
  for (const change of changes) {
    const patch = structuredPatch(change.path, change.path, change.before, change.after, undefined, undefined, { context: 2 })
    out.push(`--- ${change.path}`, `+++ ${change.path}`)
    for (const hunk of patch.hunks) {
      out.push(`@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`)
      out.push(...hunk.lines.filter(line => !line.startsWith('\\')))
    }
  }
  if (out.length <= budget) return out.join('\n')
  return `${out.slice(0, budget).join('\n')}\n… ${String(out.length - budget)} more diff lines not shown`
}

/**
 * Render the model-facing summary.
 * @param value - the result.
 * @returns the text.
 */
export function formatPatchResult(value: PatchValue): string {
  const verb = value.mode === 'preview' ? 'Previewed (nothing written)' : 'Applied'
  const files = value.files.map(file => `${file.path} ${file.operation === 'update' ? '' : `(${file.operation}) `}+${String(file.linesAdded)} -${String(file.linesRemoved)}`)
  const parts = [`${verb}: ${files.join(', ')}`, value.diff]
  if (value.warnings.length > 0) parts.push(value.warnings.map(warning => `Warning: ${warning}`).join('\n'))
  return parts.join('\n\n')
}

const LEVEL_WORDS: Record<Exclude<MatchLevel, 'exact'>, string> = {
  'trailing-whitespace': 'ignoring trailing whitespace',
  'indentation': 'ignoring indentation; the new text was re-indented to fit',
}

/**
 * Register the `patch` tool.
 * @param ctx - the plugin context.
 * @param settings - the plugin's resolved settings.
 */
export function registerPatchTool(ctx: Context, settings: PatchSettings): void {
  ctx.systemPrompt.section({
    name: 'tool:patch',
    order: ctx.systemPrompt.getSectionOrder('TOOL_EDIT'),
    text: [
      'Use patch for any change of more than one spot, any change across files, and any change you can name by declaration. One call holds several operations, applied in order and all or nothing:',
      'replace (old_string, new_string, replace_all) matches exactly first, then ignoring trailing whitespace, then ignoring indentation;',
      'replace_symbol (symbol such as parse or Parser.parse, new_string) swaps a whole declaration found by the language server, so you need not copy its body;',
      'insert (new_string, position before or after, optional symbol) adds text next to a declaration, or at the start or end of the file without one;',
      'create (content) and delete add or remove a file; diff (patch) applies a unified diff or a *** Begin Patch envelope with Update, Add, and Delete File sections.',
      'A change that would add syntax errors is refused before anything is written; pass allow_syntax_errors only when a later operation in another call will fix it.',
      'The result is a short diff and any warnings, such as a file that changed since you read it. Read the result instead of reading the file again. Use preview to check a large change first.',
    ].join(' '),
  })

  ctx.tools.register(defineTool({
    name: 'patch',
    description: 'Apply several edits across files atomically: tolerant literal replace, replace or insert by declaration name, create, delete, or a unified diff / *** Begin Patch envelope. Refuses changes that add syntax errors.',
    parameters: {
      operations: {
        type: 'array',
        required: true,
        description: 'Edits, applied in order; each sees the result of the ones before it. Nothing is written unless all of them succeed.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['replace', 'replace_symbol', 'insert', 'create', 'delete', 'diff'], description: 'What this operation does.' },
            file_path: { type: 'string', description: 'The file, relative to the workspace or absolute. Not used by diff.' },
            old_string: { type: 'string', description: 'replace: the text to find.' },
            new_string: { type: 'string', description: 'replace, replace_symbol, insert: the new text.' },
            replace_all: { type: 'boolean', description: 'replace: change every match instead of requiring exactly one.' },
            symbol: { type: 'string', description: 'replace_symbol, insert: a declaration name, dotted for a member (Parser.parse).' },
            position: { type: 'string', enum: ['before', 'after'], description: 'insert: before or after the symbol, or the start or end of the file without one.' },
            content: { type: 'string', description: 'create: the whole new file.' },
            patch: { type: 'string', description: 'diff: a unified diff or a *** Begin Patch envelope; it may cover several files.' },
          },
        },
      },
      preview: { type: 'boolean', description: 'Work out and show the whole change without writing anything.' },
      allow_syntax_errors: { type: 'boolean', description: 'Write even when a file would gain syntax errors.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', required: true, enum: ['preview', 'apply'] },
          files: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                operation: { type: 'string', required: true, enum: ['create', 'update', 'delete'] },
                linesAdded: { type: 'number', required: true },
                linesRemoved: { type: 'number', required: true },
              },
            },
          },
          diff: { type: 'string', required: true },
          warnings: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatPatchResult(value) }],
      presentationMeta: (_args, value) => ({
        fileDeltas: value.files.map(({ path, linesAdded, linesRemoved }) => ({ path, linesAdded, linesRemoved })),
      }),
    },
    async execute(args: PatchArgs, exec) {
      validatePatchArgs(args)
      return await runPatch(ctx, exec, args, settings)
    },
  }))
}

/**
 * Work out every operation in memory, gate syntax, and write the result atomically.
 * @param ctx - the plugin context.
 * @param exec - the call.
 * @param args - the validated arguments.
 * @param settings - the plugin's settings.
 * @returns the result.
 */
export async function runPatch(ctx: Context, exec: ToolExecution, args: PatchArgs, settings: PatchSettings): Promise<PatchValue> {
  const root = await workspaceTarget(ctx, exec)
  const declaredRoot = ctx.fs.processPath(root)
  const files = new Map<string, FileState>()
  const warnings: string[] = []

  const load = async (path: string): Promise<FileState> => {
    const target = await ctx.fs.resolve(path, { cwd: declaredRoot, signal: exec.signal })
    if (!ctx.fs.contains(root, target)) throw new Error(`path is outside the workspace: ${target.displayPath}`)
    const key = String(target.targetKey)
    const known = files.get(key)
    if (known !== undefined) return known
    const info = await ctx.fs.stat(target, exec.signal)
    if (info !== undefined && info.type !== 'file') throw new Error(`not a regular file: ${target.displayPath}`)
    const original = info === undefined ? undefined : await ctx.fs.readText(target, exec.signal)
    const state: FileState = { target, original, originalVersion: info?.version, current: original }
    files.set(key, state)
    return state
  }

  const existing = (state: FileState): string => {
    if (state.current === undefined) throw new Error(`${state.target.displayPath} does not exist`)
    return state.current
  }

  const note = (state: FileState, level: MatchLevel): void => {
    if (level !== 'exact') warnings.push(`${state.target.displayPath} matched ${LEVEL_WORDS[level]}.`)
  }

  const declaration = async (state: FileState, symbol: string): Promise<{ first: number; last: number; lines: string[] }> => {
    const lsp = ctx.get('lsp')
    if (lsp === undefined) throw new Error('finding a declaration by name needs a language server, and none is mounted; use replace instead')
    if (state.original === undefined) throw new Error(`${state.target.displayPath} is new in this call, so it has no declarations yet; use replace instead`)
    if (state.outline === undefined) {
      try {
        const result = await lsp.query({ operation: 'getFileOutline', filePath: ctx.fs.processPath(state.target), workspaceRoot: declaredRoot }, exec.signal)
        // The seam answers an outline request with symbols; any other kind is a provider bug.
        state.outline = result.kind === 'symbols' ? result.symbols : []
      } catch (error) {
        exec.signal.throwIfAborted()
        throw new Error(`could not outline ${state.target.displayPath} (${messageOf(error)}); use replace instead`, { cause: error })
      }
    }
    const matches = findDocumentSymbols(state.outline, symbol)
    if (matches.length === 0) {
      const names = state.outline.map(item => item.name).slice(0, 30).join(', ')
      throw new Error(`"${symbol}" was not found in ${state.target.displayPath}${names.length > 0 ? `; its top-level symbols are ${names}` : ''}`)
    }
    if (matches.length > 1) {
      const where = matches.map(match => String(match.range.start.line + 1)).join(', ')
      throw new Error(`"${symbol}" names ${String(matches.length)} declarations in ${state.target.displayPath} (lines ${where}); name its parent, such as Parent.${symbol}`)
    }
    const span = symbolLineSpan(matches[0] as LspDocumentSymbol)
    const original = splitText(state.original).lines
    const block = original.slice(span.first, span.last + 1)
    const lines = splitText(existing(state)).lines
    if (state.current === state.original) return { first: span.first, last: span.last, lines }
    // An earlier operation changed the file: find the declaration's original text in the new one.
    const found = findBlock(lines, block, line => line)
    if (found.length !== 1) {
      throw new Error(`an earlier operation in this call changed "${symbol}" in ${state.target.displayPath}; anchor this change with replace instead`)
    }
    const first = found[0] as number
    return { first, last: first + block.length - 1, lines }
  }

  for (const [index, operation] of args.operations.entries()) {
    try {
      if (operation.op === 'diff') {
        for (const file of parsePatch(operation.patch as string)) {
          const state = await load(file.path)
          if (file.kind === 'add') {
            if (state.current !== undefined) throw new Error(`${state.target.displayPath} already exists, so it cannot be added`)
            state.current = file.content
          } else if (file.kind === 'delete') {
            existing(state)
            state.current = undefined
          } else {
            const change = applyHunks(existing(state), file.hunks)
            note(state, change.level)
            state.current = change.text
          }
        }
        continue
      }
      const state = await load(operation.file_path as string)
      const text = operation.new_string ?? ''
      if (operation.op === 'create') {
        if (state.current !== undefined) throw new Error(`${state.target.displayPath} already exists; edit it instead`)
        state.current = operation.content
      } else if (operation.op === 'delete') {
        existing(state)
        state.current = undefined
      } else if (operation.op === 'replace') {
        const change = replaceText(existing(state), operation.old_string as string, text, operation.replace_all === true)
        note(state, change.level)
        state.current = change.text
      } else {
        const shape = splitText(existing(state))
        const added = splitText(text).lines
        let lines: string[]
        if (operation.op === 'replace_symbol') {
          const found = await declaration(state, operation.symbol as string)
          lines = [...found.lines]
          lines.splice(found.first, found.last - found.first + 1, ...reindent(added, firstLine(added), found.lines[found.first] as string))
        } else if (operation.symbol === undefined || operation.symbol.length === 0) {
          lines = operation.position === 'before' ? [...added, ...shape.lines] : [...shape.lines, ...added]
        } else {
          const found = await declaration(state, operation.symbol)
          lines = [...found.lines]
          const anchor = found.lines[found.first] as string
          const fitted = indentOf(firstLine(added)).length === 0 ? reindent(added, firstLine(added), anchor) : added
          const at = operation.position === 'before' ? attachedStart(lines, found.first) : found.last + 1
          lines.splice(at, 0, ...fitted)
        }
        state.current = joinText(lines, { eol: shape.eol, finalNewline: shape.finalNewline || shape.lines.length === 0 })
      }
    } catch (error) {
      exec.signal.throwIfAborted()
      const where = operation.file_path === undefined ? '' : ` (${operation.file_path})`
      throw new Error(`operation ${String(index + 1)} of ${String(args.operations.length)}${where} failed, so nothing was written: ${messageOf(error)}`, { cause: error })
    }
  }

  const changed = [...files.values()].filter(state => state.current !== state.original)
  if (changed.length === 0) throw new Error('the operations leave every file as it was; nothing to write')

  if (args.allow_syntax_errors !== true) {
    for (const state of changed) {
      if (state.current === undefined) continue
      const path = ctx.fs.processPath(state.target)
      const after = await syntaxIssues(path, state.current)
      if (after.length === 0) continue
      const before = state.original === undefined ? [] : await syntaxIssues(path, state.original)
      if (after.length <= before.length) continue
      const listed = after.slice(0, LISTED_SYNTAX_ERRORS).map(issue => `line ${String(issue.line)}:${String(issue.column)} ${issue.message}`).join('; ')
      throw new Error(`the change would leave ${state.target.displayPath} with syntax errors (${listed}), so nothing was written; fix the operations, or pass allow_syntax_errors when a later call fixes it`)
    }
  }

  for (const state of changed) {
    if (state.originalVersion === undefined) continue
    const intent = await ctx.waterfall('fs/write-intent', state.target, exec, () => undefined)
    if (intent?.kind === 'createIfAbsent') {
      warnings.push(`${state.target.displayPath} was not read in this conversation; check the diff above.`)
    } else if (intent?.kind === 'replaceIfVersion' && intent.version !== state.originalVersion) {
      warnings.push(`${state.target.displayPath} changed since you last read it; the change was applied to its current text.`)
    }
  }

  const sandboxPolicy = await ctx.executionSafety.standingPolicy(exec.agent?.session)
  const transaction = await ctx.executionSafety.begin(
    changed.map(state => state.target),
    { signal: exec.signal, ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
  )
  const versions = new Map<FileState, FsVersion>()
  try {
    for (const state of changed) {
      if (state.current === undefined) {
        await ctx.fs.remove(state.target, { version: state.originalVersion as FsVersion }, exec.signal, sandboxPolicy)
      } else {
        const outcome = await ctx.fs.writeText(
          state.target,
          state.current,
          state.originalVersion === undefined ? { kind: 'createIfAbsent' } : { kind: 'replaceIfVersion', version: state.originalVersion },
          exec.signal,
          sandboxPolicy,
        )
        versions.set(state, outcome.version)
      }
    }
    const validation = await ctx.editValidation.verify(exec.signal)
    if (!validation.ok) throw new Error(formatValidationFailure(validation))
  } catch (error: unknown) {
    return await rollbackAndRethrow(transaction, error)
  }
  const preview = args.preview === true
  if (preview) await transaction.rollback()
  else transaction.commit()

  for (const state of changed) {
    const version = preview ? state.originalVersion : versions.get(state)
    ctx.emit('fs/observed', state.target, version === undefined ? { kind: 'absent' } : { kind: 'present', version }, exec)
  }

  const outcomes = changed.map((state) => {
    const delta = lineDelta(state.original ?? '', state.current ?? '')
    const operation: PatchFileOutcome['operation'] = state.original === undefined ? 'create' : state.current === undefined ? 'delete' : 'update'
    return { path: state.target.displayPath, operation, linesAdded: delta.added, linesRemoved: delta.removed }
  })
  const diff = renderDiff(changed.map(state => ({
    path: state.target.displayPath,
    before: (state.original ?? '').replaceAll('\r\n', '\n'),
    after: (state.current ?? '').replaceAll('\r\n', '\n'),
  })), settings.diffLines)
  return { mode: preview ? 'preview' : 'apply', files: outcomes, diff, warnings }
}

/**
 * The message of a thrown value.
 * @param error - what was thrown.
 * @returns its message, or its string form when it is not an `Error`.
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The first non-blank line of a block, or the empty string. */
function firstLine(lines: readonly string[]): string {
  return lines.find(line => line.trim().length > 0) ?? ''
}
