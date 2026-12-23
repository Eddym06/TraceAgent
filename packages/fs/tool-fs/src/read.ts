/**
 * Model-facing UTF-8 read. It performs one provider stat for type, routing, and observed version,
 * streams large or size-unknown files, renders a bounded window, then emits the observation.
 * @module @eddym06/traceagent-tool-fs/src/read
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView, ReadResultView, ToolExecution, ToolResult } from '@eddym06/traceagent-tools'
import type { FsInfo, FsTarget } from '@eddym06/traceagent-fs'
import { buildWindow, formatReadOutput, langFromPath, readMetaFromMeta } from './read-render.ts'
import { resolveRegularReadTarget } from './read-target.ts'
import { ReadCache, readCacheKey } from './read-cache.ts'
import { resolveSymbolWindow } from './read-symbol.ts'
import { SharedReadText } from './read-shared.ts'

/** Default and maximum number of lines returned by one `read` call (the `readLimit` config). */
export const READ_LIMIT = 2000

/**
 * Default streaming threshold (the `readStreamMinSize` config): files at or
 * above this size stream; smaller files read whole into memory.
 */
export const STREAM_MIN_SIZE = 10 * 1024 * 1024

/** Resolved read-tool caps — plugin config after defaulting (see `Config` in index.ts). */
export interface ReadToolCaps {
  /** Default and maximum number of lines returned by one call. */
  limit: number
  /** Maximum characters returned for a single line. */
  maxLineLength: number
  /** Maximum bytes returned for selected file lines. */
  maxBytes: number
  /** Files at or above this size stream; smaller files read whole into memory. */
  streamMinSize: number
  /** Answer a repeated read of an unchanged window with one line instead of the text again. */
  cache: boolean
  /** Byte budget of the file texts a session shares with its subagents; 0 turns sharing off. */
  sharedBytes: number
}

/** Validated `read` arguments after defaulting. */
interface ReadInput {
  filePath: string
  offset: number
  limit: number
  /** Declaration to read instead of an explicit window. */
  symbol?: string
  /** Return the text even when this window was already read unchanged. */
  fresh: boolean
}

/** Raw `read` arguments as the schema admits them. */
interface ReadArgs {
  file_path: string
  offset?: number
  limit?: number
  symbol?: string
  fresh?: boolean
}

function parsePositiveInteger(value: number, name: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`)
  }
  return value
}

/**
 * Validate value constraints the schema DSL can't express. `maxLimit` is the deployment's line cap.
 * @param args - the schema-validated raw tool arguments; `offset`/`limit` must be positive integers when given.
 * @param maxLimit - the configured line cap: both the default `limit` and the largest one accepted.
 * @returns the validated input with `offset` defaulted to 1 and `limit` to `maxLimit`.
 */
export function parseReadArgs(args: ReadArgs, maxLimit: number): ReadInput {
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  const offset = args.offset === undefined ? 1 : parsePositiveInteger(args.offset, 'offset')
  const limit = args.limit === undefined ? maxLimit : parsePositiveInteger(args.limit, 'limit')
  if (limit > maxLimit) throw new Error(`limit must be less than or equal to ${maxLimit}`)
  const fresh = args.fresh === true
  if (args.symbol === undefined) return { filePath: args.file_path, offset, limit, fresh }
  const symbol = args.symbol.trim()
  if (symbol.length === 0 || symbol.split('.').some(part => part.length === 0)) {
    throw new Error('symbol must be a declaration name such as parseArgs or Parser.parse')
  }
  if (args.offset !== undefined || args.limit !== undefined) throw new Error('pass symbol or offset/limit, not both')
  return { filePath: args.file_path, offset, limit, symbol, fresh }
}

/**
 * The one-line answer to a repeated read of an unchanged window.
 * @param displayPath - the resolved path.
 * @param offset - the window's first line.
 * @param endLine - the window's last line.
 * @param totalLines - the file's line count.
 * @returns the model-facing text.
 */
export function formatUnchanged(displayPath: string, offset: number, endLine: number, totalLines: number): string {
  const span = endLine >= offset ? `Lines ${offset}-${endLine} of ${totalLines}` : `This file (${totalLines} lines)`
  return `<path>${displayPath}</path>
<type>file</type>
<unchanged>
${span} have not changed since you read them earlier in this conversation; that result is still current. Pass fresh: true to see them again.
</unchanged>`
}

/** The structured value one `read` call returns. */
interface ReadOutcome {
  path: string
  offset: number
  lines: { number: number; text: string }[]
  totalLines: number
  /**
   * Set when the window repeats an unchanged earlier read, so no lines were returned: the last
   * line of that window (`offset - 1` for an empty one).
   */
  unchangedThrough?: number
  /** A line the model should see after the window, such as other declarations sharing a name. */
  note?: string
  /** The byte cap ended the window before its line limit. */
  truncatedByBytes?: boolean
}

/**
 * Render a read outcome as the model sees it.
 * @param value - the structured outcome.
 * @returns the model-facing text.
 */
function renderRead(value: ReadOutcome): string {
  if (value.unchangedThrough !== undefined) return formatUnchanged(value.path, value.offset, value.unchangedThrough, value.totalLines)
  return formatReadOutput(value.path, {
    offset: value.offset,
    lines: value.lines,
    totalLines: value.totalLines,
    ...value.truncatedByBytes === true ? { truncatedByBytes: true } : {},
    ...value.note === undefined ? {} : { note: value.note },
  })
}

/**
 * The file's text as chunks: streamed when the file is large or of unknown size, else read whole.
 * A whole read goes through the text a session shares with its subagents, so the second reader in
 * a session tree at the same version skips the backend. The access checks and the stat that gave
 * `info` already ran for this call.
 */
async function readChunks(
  ctx: Context,
  exec: ToolExecution,
  target: FsTarget,
  info: FsInfo,
  streamMinSize: number,
  shared: SharedReadText | undefined,
): Promise<AsyncIterable<string> | string[]> {
  if (info.size === undefined || info.size >= streamMinSize) return ctx.fs.streamText(target, exec.signal)
  const session = exec.agent?.session
  const tree = shared === undefined || session === undefined ? undefined : shared.treeOf(session.id, session.header.parentSession)
  if (shared === undefined || tree === undefined || !shared.fits(info.size * 2)) return [await ctx.fs.readText(target, exec.signal)]
  const cached = shared.get(tree, target.targetKey, info.version)
  if (cached !== undefined) return [cached]
  const text = await ctx.fs.readText(target, exec.signal)
  shared.set(tree, target.targetKey, info.version, text)
  return [text]
}

/**
 * Register the `read` tool and its scope-aware system-prompt guidance.
 * @param ctx - the plugin context; registrations are effects scoped to it, and execution uses its `fs` service.
 * @param caps - the deployment's resolved read caps (plugin config after defaulting).
 */
export function applyReadTool(ctx: Context, caps: ReadToolCaps): void {
  ctx.systemPrompt.section({
    name: 'tool:read',
    order: ctx.systemPrompt.getSectionOrder('TOOL_READ'),
    text: ({ scope }) => ctx.tools.get('read', scope) === undefined
      ? ''
      : 'Use the read tool — not shell commands like cat — to inspect text files. Results include line numbers. Use offset and limit to continue reading large files, or symbol to read one function, class, or method by name.'
        + (caps.cache ? ' Reading the same lines again while the file is unchanged returns a short note instead of the text, because the earlier result is still in the conversation.' : ''),
  })
  const cache = caps.cache ? new ReadCache(ctx) : undefined
  const shared = caps.sharedBytes > 0 ? new SharedReadText(ctx, caps.sharedBytes) : undefined

  ctx.tools.register(defineTool({
    name: 'read',
    description: 'Read a UTF-8 text file. Returns its lines numbered from 1, and the total line count. '
      + `One call returns at most ${caps.limit} lines and ${Math.round(caps.maxBytes / 1024)} KB, and cuts lines longer than ${caps.maxLineLength} characters; `
      + 'pass offset to continue. Read a file with this tool, not a shell command, before changing it: '
      + 'the file-editing tools may refuse an existing file that has not been read.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to read, resolved by the filesystem backend.' },
      offset: { type: 'number', description: '1-based first line to return. Defaults to 1.' },
      limit: { type: 'number', description: `Maximum number of lines to return. Defaults to ${caps.limit}.` },
      symbol: {
        type: 'string',
        description: 'Read just this declaration (function, class, method; Outer.inner for a nested one) instead of offset/limit. Needs a language server for the file type.',
      },
      ...caps.cache
        ? { fresh: { type: 'boolean', description: 'Return the text even if these lines are unchanged since an earlier read. Defaults to false.' } }
        : {},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          offset: { type: 'integer', required: true },
          lines: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                number: { type: 'integer', required: true },
                text: { type: 'string', required: true },
              },
            },
          },
          totalLines: { type: 'integer', required: true },
          unchangedThrough: { type: 'integer' },
          note: { type: 'string' },
          truncatedByBytes: { type: 'boolean' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderRead(value) }],
      // Project the structured window into persisted `meta` so a UI's read card
      // survives replay: the raw canonical output object is not on the wire, only
      // the model-facing text, from which the line/lang data cannot be recovered.
      presentationMeta: (_args, value) => {
        const lang = langFromPath(value.path)
        return {
          path: value.path,
          offset: value.offset,
          lines: value.lines.map(({ number, text }) => ({ number, text })),
          totalLines: value.totalLines,
          ...lang === undefined ? {} : { lang },
        }
      },
    },
    // Observation races fail closed because guarded mutations re-check the version in-lock.
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ReadOutcome> {
      const input = parseReadArgs(args, caps.limit)
      // One stat: absence observation OR type check + size routing + present version.
      // A concurrent write can only make a later guarded mutation fail stale and require reread.
      const { target, info } = await resolveRegularReadTarget(ctx, exec, input.filePath, 'read')

      let { offset, limit } = input
      let note: string | undefined
      if (input.symbol !== undefined) {
        const window = await resolveSymbolWindow(ctx, exec, input.filePath, target.displayPath, input.symbol)
        offset = window.offset
        limit = Math.min(window.limit, caps.limit)
        if (window.others.length > 0) {
          note = `(Other declarations named ${input.symbol} start at line${window.others.length === 1 ? '' : 's'} ${window.others.join(', ')}.)`
        }
      }

      // Only a call the model made itself reaches its context; a run_code sub-dispatch hands the
      // text to a program, so it neither answers from nor feeds the memory of what was shown.
      // A file under a text view may read differently at the same version, so no cache serves it.
      const viewed = ctx.fs.textViewOf(target) !== undefined
      const sessionId = exec.parent === undefined && !viewed ? exec.agent?.session.id : undefined
      const key = readCacheKey(target.displayPath, offset, limit)
      if (cache !== undefined && sessionId !== undefined && !input.fresh) {
        const seen = cache.lookup(sessionId, key, info.version)
        if (seen !== undefined) {
          ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
          return { path: target.displayPath, offset, lines: [], totalLines: seen.totalLines, unchangedThrough: seen.endLine }
        }
      }

      // Stream when the file is large OR size is unknown, so a size-less backend
      // never buffers an arbitrarily large file.
      const chunks = await readChunks(ctx, exec, target, info, caps.streamMinSize, viewed ? undefined : shared)
      const window = await buildWindow(
        chunks,
        { offset, limit, maxLineLength: caps.maxLineLength, maxBytes: caps.maxBytes },
        target.displayPath,
      )

      const endLine = window.lines.at(-1)?.number ?? Math.max(0, offset - 1)
      const outcome: ReadOutcome = {
        path: target.displayPath,
        offset,
        lines: window.lines,
        totalLines: window.totalLines,
        ...window.lines.length < limit && endLine < window.totalLines ? { truncatedByBytes: true } : {},
        ...note === undefined ? {} : { note },
      }
      if (cache !== undefined && sessionId !== undefined) {
        const entry = { version: info.version, offset, endLine, totalLines: window.totalLines }
        cache.expect(sessionId, exec.callId, key, entry, renderRead(outcome))
      }
      // Record the present observation (a no-op when no policy plugin listens). The
      // read already succeeded; an fs/observed listener is contractually a
      // synchronous, side-effect-only recorder.
      ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
      return outcome
    },
    // Result-time display: a `read` card carrying the structured line window a
    // capable UI renders as a line-numbered, syntax-highlighted view. The
    // structured data is narrowed from the persisted `meta` (replay-safe); the
    // envelope-stripped model-facing text rides along as `content` so a UI without
    // the read capability still shows the file text. A malformed or absent meta,
    // or a result whose text is not the read envelope, declines to `undefined`
    // (the generic fallback), never throwing on replay of obsolete logged output.
    presentResult(_args, result: ToolResult): ReadResultView | undefined {
      if (result.isError) return undefined
      const meta = readMetaFromMeta(result.meta)
      if (meta === undefined) return undefined
      const only = result.content.length === 1 ? result.content[0] : undefined
      const text = only?.type === 'text' ? only.text : undefined
      if (text === undefined) return undefined
      // Group 1 always captures (possibly empty) when the envelope matches.
      const body = /^<path>[^\n]*<\/path>\n<type>file<\/type>\n<content>\n([\s\S]*)\n<\/content>$/u.exec(text)?.[1]
      if (body === undefined) return undefined
      return {
        card: 'read',
        path: meta.path,
        offset: meta.offset,
        lines: meta.lines,
        totalLines: meta.totalLines,
        ...meta.lang === undefined ? {} : { lang: meta.lang },
        content: [{ type: 'text', text: body }],
      }
    },
    // Pure display: a generic card titled by the file with the read window appended (`Read
    // foo.txt (5 - 8)`), `read` kind (icon), and a follow-along location whose line is the
    // read's offset (defaulting to 1). The window reflects raw args, so an omitted limit keeps
    // the title bare instead of smuggling config into this pure presenter.
    presentCall(args): GenericCallView {
      const { offset, limit } = args
      const window = limit !== undefined && limit > 0
        ? ` (${offset ?? 1} - ${(offset ?? 1) + limit - 1})`
        : offset !== undefined ? ` (from line ${offset})` : ''
      return {
        card: 'generic',
        title: `Read ${args.file_path}${window}`,
        kind: 'read',
        locations: [{ path: args.file_path, line: offset ?? 1 }],
      }
    },
  }))
}
