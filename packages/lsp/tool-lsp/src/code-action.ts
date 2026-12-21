/**
 * The `lsp_code_action` tool: list the code actions a language server offers at a cursor (quick
 * fixes, refactorings, source actions), and apply one by its title. Applying asks the server for that
 * action again, resolves its edit when the server computes it lazily, and publishes the edit through
 * the same transaction, version guard, and validation as `lsp_rename`. Server commands never run.
 * @module @eddym06/traceagent-tool-lsp/code-action
 */

import type { LspCodeAction, LspPosition } from '@eddym06/traceagent-lsp'
import { LspError } from '@eddym06/traceagent-lsp'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { cursorPosition, planWorkspaceEdit } from './rename.ts'
import type { EditSource, RenameContext, RenameFileEntry, RenameLimits } from './rename.ts'

const SOURCE: EditSource = { tool: 'lsp_code_action', subject: 'code action' }

/** The raw, schema-typed `lsp_code_action` arguments. */
export interface CodeActionToolArgs {
  readonly file_path: string
  readonly line: number
  readonly character: number
  readonly title?: string
  readonly preview?: boolean
}

/** Validated `lsp_code_action` arguments, in the seam's zero-based coordinates. */
export interface CodeActionToolInput {
  readonly filePath: string
  readonly position: LspPosition
  /** The action to apply; absent lists the actions instead. */
  readonly title?: string
  readonly preview: boolean
}

/** One offered action, as the list result shows it. */
export interface CodeActionEntry {
  readonly title: string
  readonly kind?: string
  readonly preferred: boolean
  /** Why it cannot be applied here, when it cannot. */
  readonly blocked?: string
}

/**
 * The `lsp_code_action` result value, flat so the output schema types it: `list` carries `actions`;
 * `preview` and `apply` carry `title`, `files`, and `commandSkipped`.
 */
export interface CodeActionValue {
  readonly mode: 'list' | 'preview' | 'apply'
  /** The offered actions, for `list`. */
  readonly actions?: CodeActionEntry[]
  /** The applied or previewed action's title. */
  readonly title?: string
  /** The files the action changes, for `preview` and `apply`. */
  readonly files?: RenameFileEntry[]
  /** True when the server attached a command to the edit; the command is not run. */
  readonly commandSkipped?: boolean
}

/**
 * Validate and convert the `lsp_code_action` arguments.
 * @param args - the schema-validated raw arguments.
 * @returns the validated input, with a zero-based position.
 * @throws Error when the file or a given title is empty, or a coordinate is not a positive integer.
 */
export function parseCodeActionArgs(args: CodeActionToolArgs): CodeActionToolInput {
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  if (args.title?.trim().length === 0) throw new Error('title must be the exact title of a listed action, or omitted to list them')
  return {
    filePath: args.file_path,
    position: cursorPosition(args.line, args.character),
    ...args.title === undefined ? {} : { title: args.title },
    preview: args.preview === true,
  }
}

/**
 * Why an action cannot be applied by this tool, or undefined when it can.
 * @param action - the offered or resolved action.
 * @returns the reason, in words the model reads.
 */
export function blockedReason(action: LspCodeAction): string | undefined {
  if (action.disabled !== undefined) return `the server disabled it: ${action.disabled}`
  if (action.command && action.changes === undefined) return 'it runs a server command, which this tool does not run'
  return undefined
}

/**
 * List the code actions at a cursor, or apply the one a title names.
 *
 * Listing never resolves an edit. Applying re-queries the server with the title, so the action is the
 * one the server offers now; an action that carries both an edit and a command applies only the edit
 * and marks `commandSkipped`. A preview plans the edit and writes nothing.
 *
 * @param ctx - the context carrying the seam and the filesystem services.
 * @param exec - the tool execution, for cancellation, the session sandbox policy, and observation.
 * @param workspaceRoot - the session workspace the server was started for.
 * @param input - the validated arguments.
 * @param limits - the caps an applied action runs under.
 * @returns the result value.
 * @throws Error when the titled action is not offered, cannot be applied, or changes nothing.
 */
export async function runCodeAction(
  ctx: RenameContext,
  exec: ToolExecution,
  workspaceRoot: string,
  input: CodeActionToolInput,
  limits: RenameLimits,
): Promise<CodeActionValue> {
  const result = await ctx.lsp.query({
    operation: 'getCodeActions',
    filePath: input.filePath,
    position: input.position,
    ...input.title === undefined ? {} : { actionTitle: input.title },
    workspaceRoot,
  }, exec.signal)
  if (result.kind !== 'codeActions') {
    throw new LspError(`getCodeActions answered with a ${result.kind} result`, 'LSP_MALFORMED_RESPONSE')
  }
  if (input.title === undefined) {
    return {
      mode: 'list',
      actions: result.actions.map((action) => {
        const blocked = blockedReason(action)
        return {
          title: action.title,
          ...action.kind === undefined ? {} : { kind: action.kind },
          preferred: action.preferred,
          ...blocked === undefined ? {} : { blocked },
        }
      }),
    }
  }
  const action = result.actions.find(entry => entry.title === input.title)
  if (action === undefined) {
    throw new Error(`lsp_code_action: the server offers no action titled ${JSON.stringify(input.title)} at that position; call without title to list the actions`)
  }
  const blocked = blockedReason(action)
  if (blocked !== undefined) throw new Error(`lsp_code_action: ${JSON.stringify(action.title)} cannot be applied: ${blocked}`)
  const changes = action.changes ?? []
  if (!changes.some(change => change.edits.length > 0)) {
    throw new Error(`lsp_code_action: ${JSON.stringify(action.title)} changes no text`)
  }
  const plan = await planWorkspaceEdit(ctx, exec, workspaceRoot, changes, result.resolvedWorkspaceUri, limits, SOURCE)
  const value = (mode: 'preview' | 'apply'): CodeActionValue => ({ mode, title: action.title, files: plan.files, commandSkipped: action.command })
  if (input.preview) return value('preview')
  await plan.publish()
  return value('apply')
}

/**
 * Render the model-facing summary: the numbered actions, or what an action changed and where.
 * @param value - the result value.
 * @returns the rendered text.
 */
export function formatCodeAction(value: CodeActionValue): string {
  if (value.mode === 'list') {
    const actions = value.actions ?? []
    if (actions.length === 0) return 'No code actions at that position.'
    const lines = actions.map((action, index) => {
      const facts = [action.kind, action.preferred ? 'preferred' : undefined].filter(fact => fact !== undefined)
      const tail = facts.length === 0 ? '' : ` (${facts.join(', ')})`
      return `${String(index + 1)}. ${action.title}${tail}${action.blocked === undefined ? '' : ` — cannot apply: ${action.blocked}`}`
    })
    const count = actions.length
    return [`${String(count)} code action${count === 1 ? '' : 's'}:`, ...lines, 'Pass title with the exact text of one to apply it.'].join('\n')
  }
  const files = value.files ?? []
  const edits = files.reduce((sum, file) => sum + file.edits, 0)
  const verb = value.mode === 'preview' ? 'Would apply' : 'Applied'
  const tail = value.mode === 'preview' ? ' (no files changed)' : ''
  const header = `${verb} ${JSON.stringify(value.title ?? '')}: ${String(edits)} edit${edits === 1 ? '' : 's'} in ${String(files.length)} file${files.length === 1 ? '' : 's'}${tail}.`
  const note = value.commandSkipped === true ? ['The server also attached a command to this action; it was not run.'] : []
  return [header, ...files.map(file => `${file.path}  (${String(file.edits)})`), ...note].join('\n')
}
