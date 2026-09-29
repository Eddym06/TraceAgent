/**
 * Model-facing `lsp` tool over `ctx.lsp`. One read-only tool with four operations
 * (`goToDefinition`/`findReferences`/`goToImplementation`/`hover`); it converts one-based UTF-16
 * cursor coordinates to the seam's zero-based positions, requires the session workspace with no
 * fallback, caps and renders results, and attaches a configurable timeout budget for
 * `dsh-tool-call-timeout-policy` to enforce. It runtime-injects only `tools`, `lsp`, and `systemPrompt` and
 * imports no provider.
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
  LSP_OPERATIONS,
  parseImpactArgs,
  parseLspArgs,
  presentLspCall,
} from './render.ts'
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
  LSP_OPERATIONS,
  parseImpactArgs,
  parseLspArgs,
  presentLspCall,
  renderUri,
} from './render.ts'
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
  'Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous or before a change requires precise definitions, implementations, or references. Positions are one-based line and character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes the declaration. getDiagnostics and getFileOutline take no cursor: they report a whole file, which is how to check a change for new problems or read a file\'s structure without opening it. Use impact before changing a symbol that may be used widely: it walks references outward and names the symbols a change reaches, nearest first, so a change the model expected to be local does not turn out to be repo-wide.'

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
}

export const Config: z<Config> = z.object({
  maxLocations: z.number().default(DEFAULT_MAX_LOCATIONS),
  maxSymbols: z.number().default(DEFAULT_MAX_SYMBOLS),
  maxImpactSymbols: z.number().default(DEFAULT_MAX_IMPACT_SYMBOLS),
  maxResultChars: z.number().default(DEFAULT_MAX_RESULT_CHARS),
  timeoutMs: z.number().max(MAX_TIMER_DELAY_MS).default(DEFAULT_LSP_TOOL_TIMEOUT_MS),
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

  ctx.systemPrompt.section({
    name: 'tool:lsp',
    order: ctx.systemPrompt.getSectionOrder('TOOL_LSP'),
    text: LSP_PROMPT_TEXT,
  })

  ctx.tools.register(defineTool({
    name: 'lsp',
    description:
      'Query a language server for precise code intelligence. operation is one of goToDefinition, findReferences, goToImplementation, hover, getDiagnostics, getFileOutline. The first four need line and character, one-based UTF-16 cursor coordinates; getDiagnostics and getFileOutline take only the file. findReferences includes the declaration.',
    parameters: {
      operation: {
        type: 'string',
        required: true,
        enum: [...LSP_OPERATIONS],
        description: 'goToDefinition, findReferences, goToImplementation, hover, getDiagnostics, or getFileOutline.',
      },
      file_path: { type: 'string', required: true, description: 'The source file to query, relative to the workspace or absolute.' },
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
