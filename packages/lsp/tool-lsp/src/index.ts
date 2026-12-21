/**
 * Model-facing `lsp` tools over `ctx.lsp`. `lsp` is read-only (navigation, hover, diagnostics,
 * outline, workspace symbol search); `impact` walks references; `lsp_rename` applies a server-computed
 * rename to every file atomically. They convert one-based UTF-16 cursor coordinates to the seam's
 * zero-based positions, require the session workspace with no fallback, cap and render results, and
 * attach a configurable timeout budget for `ta-tool-call-timeout-policy` to enforce. The plugin
 * requires `tools`, `lsp`, and `systemPrompt`; `lsp_rename` registers only while `fs`,
 * `executionSafety`, and `editValidation` are also present. It imports no provider.
 *
 * Namespace plugin (named exports, no default export).
 * @module @eddym06/traceagent-tool-lsp
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView } from '@eddym06/traceagent-tools'
import { LspError } from '@eddym06/traceagent-lsp'
import type {} from '@eddym06/traceagent-lsp'
import { MAX_TIMER_DELAY_MS } from '@eddym06/traceagent-timeout'
import { assertNever } from '@eddym06/traceagent-util-values'
import {
  DEFAULT_MAX_IMPACT_SYMBOLS,
  DEFAULT_MAX_LOCATIONS,
  DEFAULT_MAX_RESULT_CHARS,
  DEFAULT_MAX_SYMBOLS,
  flattenSymbols,
  formatDiagnostics,
  formatHover,
  formatImpact,
  formatLocations,
  formatSymbols,
  formatWorkspaceSymbols,
  LSP_OPERATIONS,
  parseImpactArgs,
  parseLspArgs,
  presentLspCall,
  workspaceSymbolEntries,
} from './render.ts'
import {
  DEFAULT_MAX_RENAME_FILE_BYTES,
  DEFAULT_MAX_RENAME_FILES,
  formatRename,
  parseRenameArgs,
  renameSymbol,
} from './rename.ts'
import { formatCodeAction, parseCodeActionArgs, runCodeAction } from './code-action.ts'
import { collectImpact, LspImpactGraph } from './impact.ts'
import { sessionCwd } from './session-cwd.ts'

export {
  DEFAULT_MAX_IMPACT_SYMBOLS,
  DEFAULT_MAX_LOCATIONS,
  DEFAULT_MAX_RESULT_CHARS,
  DEFAULT_MAX_SYMBOLS,
  flattenSymbols,
  formatDiagnostics,
  formatHover,
  formatImpact,
  formatLocations,
  formatSymbols,
  formatWorkspaceSymbols,
  LSP_OPERATIONS,
  parseImpactArgs,
  parseLspArgs,
  presentLspCall,
  renderUri,
  workspaceSymbolEntries,
} from './render.ts'
export type { LspToolOperation, LspWorkspaceSymbolEntry } from './render.ts'
export {
  applyTextEdits,
  cursorPosition,
  decodeSource,
  DEFAULT_MAX_RENAME_FILE_BYTES,
  DEFAULT_MAX_RENAME_FILES,
  formatRename,
  lineStarts,
  offsetAt,
  parseRenameArgs,
  planWorkspaceEdit,
  renameSymbol,
} from './rename.ts'
export type { EditSource, PlannedWorkspaceEdit, RenameContext, RenameFileEntry, RenameLimits, RenameToolArgs, RenameToolInput, RenameValue } from './rename.ts'
export { blockedReason, formatCodeAction, parseCodeActionArgs, runCodeAction } from './code-action.ts'
export type { CodeActionEntry, CodeActionToolArgs, CodeActionToolInput, CodeActionValue } from './code-action.ts'
export { collectImpact, enclosingSymbol, LspImpactGraph } from './impact.ts'
export type { ImpactEntry, ImpactGraph, ImpactResult, ImpactSite, ImpactSymbol } from './impact.ts'
export { sessionCwd } from './session-cwd.ts'

/** Cordis plugin name for loader diagnostics. */
export const name = 'tool-lsp'

/** Services required by this plugin. */
export const inject = ['tools', 'lsp', 'systemPrompt']

/** Default tool-call timeout budget (ms), covering the queued open/query/close lifecycle. */
export const DEFAULT_LSP_TOOL_TIMEOUT_MS = 60_000

/** The stable system-prompt guidance positioning LSP as a precision aid. */
export const LSP_PROMPT_TEXT =
  'Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous or before a change requires precise definitions, implementations, or references. Positions are one-based line and character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes the declaration. getDiagnostics and getFileOutline take no cursor: they report a whole file, which is how to check a change for new problems or read a file\'s structure without opening it. findWorkspaceSymbols takes a query instead of a cursor and finds declarations by name across the whole project; file_path is any source file of that language. Use impact before changing a symbol that may be used widely: it walks references outward and names the symbols a change reaches, nearest first, so a change the model expected to be local does not turn out to be repo-wide.'

/** Guidance for `lsp_rename`, registered only where that tool is. */
export const LSP_RENAME_PROMPT_TEXT =
  'To rename a symbol, use lsp_rename rather than editing each occurrence: the language server finds every reference, including ones a text search would miss or get wrong, and every file changes together or none does.'

/** Plugin configuration: result caps and the timeout budget. */
export interface Config {
  /** Largest number of rendered locations before an omission marker (default 100). */
  maxLocations?: number
  /** Largest number of rendered outline symbols before an omission marker (default 200). */
  maxSymbols?: number
  /** Largest number of symbols the `impact` walk collects before reporting truncation (default 100). */
  maxImpactSymbols?: number
  /** Largest complete rendered result in characters, including truncation metadata (default 16000). */
  maxResultChars?: number
  /** Tool-call timeout budget in ms (default 60000). */
  timeoutMs?: number
  /** Largest number of files one `lsp_rename` or applied `lsp_code_action` may change before it fails instead (default 200). */
  maxRenameFiles?: number
  /** Largest size, in bytes, of each file `lsp_rename` or `lsp_code_action` reads (default 4 MiB). */
  maxRenameFileBytes?: number
}

export const Config: z<Config> = z.object({
  maxLocations: z.number().default(DEFAULT_MAX_LOCATIONS),
  maxSymbols: z.number().default(DEFAULT_MAX_SYMBOLS),
  maxImpactSymbols: z.number().default(DEFAULT_MAX_IMPACT_SYMBOLS),
  maxResultChars: z.number().default(DEFAULT_MAX_RESULT_CHARS),
  timeoutMs: z.number().max(MAX_TIMER_DELAY_MS).default(DEFAULT_LSP_TOOL_TIMEOUT_MS),
  maxRenameFiles: z.number().default(DEFAULT_MAX_RENAME_FILES),
  maxRenameFileBytes: z.number().default(DEFAULT_MAX_RENAME_FILE_BYTES),
})

type ResolvedConfig = Required<Config>

const LSP_POSITION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    line: { type: 'integer', required: true },
    character: { type: 'integer', required: true },
  },
} as const

const LSP_RANGE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    start: { ...LSP_POSITION_OUTPUT_SCHEMA, required: true },
    end: { ...LSP_POSITION_OUTPUT_SCHEMA, required: true },
  },
} as const

/**
 * @param ctx - the plugin context (must inject `tools`, `lsp`, `systemPrompt`).
 * @param config - the resolved plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  assertPositiveInteger('maxLocations', resolved.maxLocations)
  assertPositiveInteger('maxSymbols', resolved.maxSymbols)
  assertPositiveInteger('maxImpactSymbols', resolved.maxImpactSymbols)
  assertPositiveInteger('maxResultChars', resolved.maxResultChars)
  assertTimer('timeoutMs', resolved.timeoutMs)
  assertPositiveInteger('maxRenameFiles', resolved.maxRenameFiles)
  assertPositiveInteger('maxRenameFileBytes', resolved.maxRenameFileBytes)

  ctx.systemPrompt.section({
    name: 'tool:lsp',
    order: ctx.systemPrompt.getSectionOrder('TOOL_LSP'),
    text: LSP_PROMPT_TEXT,
  })

  ctx.tools.register(defineTool({
    name: 'lsp',
    description:
      'Query a language server for precise code intelligence. operation is one of goToDefinition, findReferences, goToImplementation, hover, getDiagnostics, getFileOutline, findWorkspaceSymbols. The first four need line and character, one-based UTF-16 cursor coordinates; getDiagnostics and getFileOutline take only the file; findWorkspaceSymbols needs query and searches the whole project, using file_path only to pick the language. findReferences includes the declaration.',
    parameters: {
      operation: {
        type: 'string',
        required: true,
        enum: [...LSP_OPERATIONS],
        description: 'goToDefinition, findReferences, goToImplementation, hover, getDiagnostics, getFileOutline, or findWorkspaceSymbols.',
      },
      file_path: { type: 'string', required: true, description: 'The source file to query, relative to the workspace or absolute. For findWorkspaceSymbols, any source file of the language to search.' },
      query: { type: 'string', description: 'Symbol name or part of one; required for findWorkspaceSymbols, ignored otherwise.' },
      line: { type: 'number', description: 'One-based line of the cursor; required for the cursor operations, ignored by the document ones.' },
      character: { type: 'number', description: 'One-based UTF-16 column of the cursor; required for the cursor operations, ignored by the document ones.' },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'locations' },
              locations: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    uri: { type: 'string', required: true },
                    range: { ...LSP_RANGE_OUTPUT_SCHEMA, required: true },
                  },
                },
              },
              resolvedWorkspaceUri: { type: 'string', required: true },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'hover' },
              hover: {
                required: true,
                oneOf: [
                  { type: 'null' },
                  {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      contents: { type: 'string', required: true },
                      range: LSP_RANGE_OUTPUT_SCHEMA,
                    },
                  },
                ],
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'diagnostics' },
              diagnostics: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    range: { ...LSP_RANGE_OUTPUT_SCHEMA, required: true },
                    severity: { type: 'string', required: true },
                    message: { type: 'string', required: true },
                    source: { type: 'string' },
                    code: { type: 'string' },
                  },
                },
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'symbols' },
              // Flat with a `depth`, because the schema cannot express a recursive node; the
              // rendered text carries the same nesting through that depth.
              symbols: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    name: { type: 'string', required: true },
                    kind: { type: 'string', required: true },
                    line: { type: 'integer', required: true },
                    character: { type: 'integer', required: true },
                    depth: { type: 'integer', required: true },
                    detail: { type: 'string' },
                  },
                },
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'workspaceSymbols' },
              symbols: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    name: { type: 'string', required: true },
                    kind: { type: 'string', required: true },
                    path: { type: 'string', required: true },
                    line: { type: 'integer' },
                    character: { type: 'integer' },
                    container: { type: 'string' },
                  },
                },
              },
            },
          },
        ],
      },
      render: (_args, value) => {
        switch (value.kind) {
          case 'locations':
            return [{ type: 'text', text: formatLocations(value.locations, value.resolvedWorkspaceUri, resolved.maxLocations, resolved.maxResultChars) }]
          case 'hover':
            return [{ type: 'text', text: formatHover(value.hover, resolved.maxResultChars) }]
          case 'diagnostics':
            return [{ type: 'text', text: formatDiagnostics(value.diagnostics, resolved.maxResultChars) }]
          case 'symbols':
            return [{ type: 'text', text: formatSymbols(value.symbols, resolved.maxSymbols, resolved.maxResultChars) }]
          case 'workspaceSymbols':
            return [{ type: 'text', text: formatWorkspaceSymbols(value.symbols, resolved.maxSymbols, resolved.maxResultChars) }]
          /* v8 ignore next -- exhaustive over the output schema's closed union; unreachable. */
          default:
            return assertNever(value, 'tool-lsp output')
        }
      },
    },
    timeoutMs: resolved.timeoutMs,
    async execute(args, exec) {
      const input = parseLspArgs(args)
      const workspaceRoot = sessionCwd(exec)
      if (workspaceRoot === undefined) {
        throw new LspError('the lsp tool requires a session workspace cwd', 'LSP_WORKSPACE_REQUIRED')
      }
      const result = await ctx.lsp.query({
        operation: input.operation,
        filePath: input.filePath,
        // Only the positional operations carry a cursor; a document query omits the field entirely
        // rather than sending `undefined`, which `exactOptionalPropertyTypes` also rejects.
        ...input.position === undefined ? {} : { position: input.position },
        ...input.query === undefined ? {} : { query: input.query },
        workspaceRoot,
      }, exec.signal)
      switch (result.kind) {
        case 'locations':
          return {
            kind: 'locations' as const,
            locations: result.locations.map(location => ({
              uri: location.uri,
              range: {
                start: { line: location.range.start.line, character: location.range.start.character },
                end: { line: location.range.end.line, character: location.range.end.character },
              },
            })),
            resolvedWorkspaceUri: result.resolvedWorkspaceUri,
          }
        case 'hover':
          return {
            kind: 'hover' as const,
            hover: result.hover === null
              ? null
              : {
                contents: result.hover.contents,
                ...result.hover.range === undefined
                  ? {}
                  : {
                    range: {
                      start: { line: result.hover.range.start.line, character: result.hover.range.start.character },
                      end: { line: result.hover.range.end.line, character: result.hover.range.end.character },
                    },
                  },
              },
          }
        case 'diagnostics':
          return {
            kind: 'diagnostics' as const,
            diagnostics: result.diagnostics.map(diagnostic => ({
              range: {
                start: { line: diagnostic.range.start.line, character: diagnostic.range.start.character },
                end: { line: diagnostic.range.end.line, character: diagnostic.range.end.character },
              },
              severity: diagnostic.severity,
              message: diagnostic.message,
              ...diagnostic.source === undefined ? {} : { source: diagnostic.source },
              ...diagnostic.code === undefined ? {} : { code: diagnostic.code },
            })),
          }
        case 'symbols':
          return {
            kind: 'symbols' as const,
            symbols: flattenSymbols(result.symbols),
          }
        case 'workspaceSymbols':
          return {
            kind: 'workspaceSymbols' as const,
            symbols: workspaceSymbolEntries(result.symbols, result.resolvedWorkspaceUri),
          }
        case 'workspaceEdit':
        case 'codeActions':
          // The lsp tool sends neither rename nor getCodeActions, so an edit or action list is out of contract.
          throw new LspError(`the lsp tool received a ${result.kind === 'workspaceEdit' ? 'workspace edit' : 'code action list'} it did not ask for`, 'LSP_MALFORMED_RESPONSE')
        /* v8 ignore next -- exhaustive over the closed LspQueryResult union; unreachable. */
        default:
          return assertNever(result, 'tool-lsp result')
      }
    },
    presentCall: presentLspCall,
  }))

  ctx.tools.register(defineTool({
    name: 'impact',
    description:
      'List the symbols a change would reach. Walks references outward from the cursor and names each symbol that mentions the queried one, nearest first, so a change that looks local can be recognized as repo-wide before it is made. Reports each reached symbol with its declaration position, its distance in hops, and the site that mentions it. Read-only.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'The source file holding the cursor, relative to the workspace or absolute.' },
      line: { type: 'number', required: true, description: 'One-based line of the cursor, on the symbol to analyze.' },
      character: { type: 'number', required: true, description: 'One-based UTF-16 column of the cursor.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          symbols: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                line: { type: 'integer', required: true },
                character: { type: 'integer', required: true },
                name: { type: 'string', required: true },
                kind: { type: 'string', required: true },
                depth: { type: 'integer', required: true },
                reference: { type: 'string', required: true },
              },
            },
          },
          truncated: { type: 'boolean', required: true },
          unread: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: formatImpact(value.symbols, value.truncated, value.unread, resolved.maxResultChars),
      }],
    },
    timeoutMs: resolved.timeoutMs,
    async execute(args, exec) {
      const input = parseImpactArgs(args)
      const workspaceRoot = sessionCwd(exec)
      if (workspaceRoot === undefined) {
        throw new LspError('the impact tool requires a session workspace cwd', 'LSP_WORKSPACE_REQUIRED')
      }
      const graph = new LspImpactGraph(ctx.lsp, workspaceRoot)
      const result = await collectImpact(
        graph,
        input.filePath,
        input.position,
        resolved.maxImpactSymbols,
        exec.signal,
      )
      return {
        symbols: result.symbols.map((entry) => {
          const start = entry.selectionRange.start
          const reference = entry.reference.start
          return {
            path: entry.file,
            line: start.line + 1,
            character: start.character + 1,
            name: entry.name,
            kind: entry.kind,
            depth: entry.depth,
            reference: `${entry.file}:${String(reference.line + 1)}:${String(reference.character + 1)}`,
          }
        }),
        truncated: result.truncated,
        unread: [...result.unread],
      }
    },
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        kind: 'search',
        title: `Impact ${args.file_path}:${String(args.line)}:${String(args.character)}`,
        locations: [{ path: args.file_path, line: args.line }],
      }
    },
  }))

  // The rename writes files, so it exists only where the filesystem, its transactions, and the
  // post-edit validation do; a read-only deployment keeps the query tools alone.
  ctx.inject(['fs', 'executionSafety', 'editValidation'], (scope: Context) => {
    scope.systemPrompt.section({
      name: 'tool:lsp-rename',
      order: scope.systemPrompt.getSectionOrder('TOOL_LSP_RENAME'),
      text: LSP_RENAME_PROMPT_TEXT,
    })
    scope.tools.register(defineTool({
      name: 'lsp_rename',
      description:
        'Rename a symbol everywhere it is used, through the language server. Put the cursor (one-based line and UTF-16 character) on the symbol\'s name; the server finds every reference and every file changes together or none does. preview reports what would change without writing.',
      parameters: {
        file_path: { type: 'string', required: true, description: 'The file holding the cursor, relative to the workspace or absolute.' },
        line: { type: 'number', required: true, description: 'One-based line of the symbol\'s name.' },
        character: { type: 'number', required: true, description: 'One-based UTF-16 column inside the symbol\'s name.' },
        new_name: { type: 'string', required: true, description: 'The new identifier.' },
        preview: { type: 'boolean', description: 'Report the files and edit counts without changing anything. Defaults to false.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            mode: { type: 'string', required: true, enum: ['preview', 'apply'] },
            oldName: { type: 'string' },
            newName: { type: 'string', required: true },
            files: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  path: { type: 'string', required: true },
                  edits: { type: 'integer', required: true },
                },
              },
            },
          },
        },
        render: (_args, value) => [{ type: 'text', text: formatRename(value) }],
      },
      timeoutMs: resolved.timeoutMs,
      async execute(args, exec) {
        const input = parseRenameArgs(args)
        const workspaceRoot = sessionCwd(exec)
        if (workspaceRoot === undefined) {
          throw new LspError('the lsp_rename tool requires a session workspace cwd', 'LSP_WORKSPACE_REQUIRED')
        }
        return await renameSymbol(scope, exec, workspaceRoot, input, {
          maxFiles: resolved.maxRenameFiles,
          maxFileBytes: resolved.maxRenameFileBytes,
        })
      },
      presentCall(args): GenericCallView {
        return {
          card: 'generic',
          kind: 'edit',
          title: `Rename ${args.file_path}:${String(args.line)}:${String(args.character)} to ${args.new_name}`,
          locations: [{ path: args.file_path, line: args.line }],
        }
      },
    }))
    const fileEntries = {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          edits: { type: 'integer', required: true },
        },
      },
    } as const
    scope.tools.register(defineTool({
      name: 'lsp_code_action',
      description:
        'List or apply the language server\'s code actions at a cursor: quick fixes for the problems on that line, refactorings such as extract or inline, and source actions such as organize imports. Without title it lists the actions; with the exact title of one it applies that action\'s edit to every file it names, together or not at all. preview reports what would change without writing. Actions that only run a server command cannot be applied.',
      parameters: {
        file_path: { type: 'string', required: true, description: 'The file holding the cursor, relative to the workspace or absolute.' },
        line: { type: 'number', required: true, description: 'One-based line of the cursor; quick fixes come from the problems on this line.' },
        character: { type: 'number', required: true, description: 'One-based UTF-16 column of the cursor.' },
        title: { type: 'string', description: 'The exact title of a listed action to apply. Omit to list the actions.' },
        preview: { type: 'boolean', description: 'With title, report the files and edit counts without changing anything. Defaults to false.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            mode: { type: 'string', required: true, enum: ['list', 'preview', 'apply'] },
            title: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  title: { type: 'string', required: true },
                  kind: { type: 'string' },
                  preferred: { type: 'boolean', required: true },
                  blocked: { type: 'string' },
                },
              },
            },
            files: fileEntries,
            commandSkipped: { type: 'boolean' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: formatCodeAction(value) }],
      },
      timeoutMs: resolved.timeoutMs,
      async execute(args, exec) {
        const input = parseCodeActionArgs(args)
        const workspaceRoot = sessionCwd(exec)
        if (workspaceRoot === undefined) {
          throw new LspError('the lsp_code_action tool requires a session workspace cwd', 'LSP_WORKSPACE_REQUIRED')
        }
        return await runCodeAction(scope, exec, workspaceRoot, input, {
          maxFiles: resolved.maxRenameFiles,
          maxFileBytes: resolved.maxRenameFileBytes,
        })
      },
      presentCall(args): GenericCallView {
        const where = `${args.file_path}:${String(args.line)}:${String(args.character)}`
        return {
          card: 'generic',
          kind: args.title === undefined ? 'read' : 'edit',
          title: args.title === undefined ? `Code actions at ${where}` : `Apply "${args.title}" at ${where}`,
          locations: [{ path: args.file_path, line: args.line }],
        }
      },
    }))
  })
}

/** Reject a non-positive-integer config value at load, so misconfiguration fails loud. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`tool-lsp: ${name} must be a positive integer`)
  }
}

/** Reject a timer value Node would clamp instead of scheduling as configured. */
function assertTimer(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_TIMER_DELAY_MS) {
    throw new Error(`tool-lsp: ${name} must be a positive integer no greater than ${String(MAX_TIMER_DELAY_MS)}`)
  }
}
