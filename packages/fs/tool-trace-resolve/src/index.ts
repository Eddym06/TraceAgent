/**
 * Model-facing `trace_resolve`: a stack trace mapped back to the workspace's source, through
 * source maps where the trace names built files, with the code around each frame.
 * @module @eddym06/traceagent-tool-trace-resolve
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { readSmallText } from '@eddym06/traceagent-fs'
import { sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import { cleanPath, isLibraryFrame, parseFrames } from './frames.ts'
import type { Frame } from './frames.ts'
import { inlineMap, originalPosition, parseSourceMap, sourceMapReference } from './source-map.ts'
import type { SourceMap } from './source-map.ts'

export { cleanPath, isLibraryFrame, parseFrames } from './frames.ts'
export type { Frame } from './frames.ts'
export { decodeVlq, inlineMap, lineMappings, originalPosition, parseSourceMap, sourceMapReference } from './source-map.ts'
export type { Mapping, OriginalPosition, SourceMap } from './source-map.ts'

export const name = 'tool-trace-resolve'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for `trace_resolve`. */
export interface Config {
  /** Lines of code shown above and below each frame's line unless the call asks for another number. */
  contextLines?: number
  /** Most lines of code a call may ask for on each side. */
  maxContextLines?: number
  /** Most frames shown; the rest are counted. */
  maxFrames?: number
  /** Most characters of one code line; longer lines (minified bundles) are cut. */
  maxLineChars?: number
  /** Largest file read, in bytes: a bigger source or map is passed over. */
  maxFileBytes?: number
  /** Most leading folders dropped from a path that is not in the workspace (a CI runner's or another machine's path). */
  maxPathTrim?: number
}

export const Config: z<Config> = z.object({
  contextLines: z.natural().default(3),
  maxContextLines: z.natural().min(1).default(20),
  maxFrames: z.natural().min(1).default(15),
  maxLineChars: z.natural().min(20).default(200),
  maxFileBytes: z.natural().min(1).default(20_000_000),
  maxPathTrim: z.natural().default(8),
})

/** The arguments the model passes. */
export interface TraceResolveArgs {
  readonly trace: string
  readonly context?: number
  readonly all?: boolean
}

/** The result value. */
export interface TraceResolveValue {
  /** Frames the trace names. */
  frames: number
  /** Frames shown. */
  shown: number
  /** Frames mapped through a source map. */
  mapped: number
  text: string
}

/** The system prompt section that tells the model when to call `trace_resolve`. */
export const SECTION = `## trace_resolve\n${[
  'When you have a stack trace (from a test, a log, a crash report, or a browser console), pass it whole to trace_resolve before you open files by hand.',
  'It maps frames in built or bundled files back to the original source through their source maps, finds paths from another machine',
  '(a CI runner, a container) in this workspace, and shows the code around each frame, so the first frame in your own code is one read away.',
  'Frames in node_modules and runtime internals are hidden unless you pass all: true.',
].join(' ')}`

/**
 * Check the arguments before anything is read.
 * @param args - the call arguments.
 * @param maxContext - the most context lines allowed.
 */
export function validateTraceResolveArgs(args: TraceResolveArgs, maxContext: number): void {
  if (typeof args.trace !== 'string' || args.trace.trim().length === 0) throw new Error('trace must be the stack trace text')
  if (args.context !== undefined && (!Number.isInteger(args.context) || args.context < 0 || args.context > maxContext)) {
    throw new Error(`context must be a whole number from 0 to ${String(maxContext)}`)
  }
  if (args.all !== undefined && typeof args.all !== 'boolean') throw new Error('all must be true or false')
}

/**
 * Join a path to a folder and resolve `.` and `..`, on `/`-separated paths.
 * @param folder - the folder; empty for the current one.
 * @param path - a relative or absolute path.
 * @returns the joined path.
 */
export function joinPath(folder: string, path: string): string {
  const absolute = path.startsWith('/') || /^[A-Za-z]:\//.test(path)
  const parts: string[] = []
  for (const part of (absolute || folder === '' ? path : `${folder}/${path}`).split('/')) {
    if (part === '.' || (part === '' && parts.length > 0)) continue
    const last = parts.at(-1)
    if (part !== '..' || last === undefined || last === '..') parts.push(part)
    else if (last !== '') parts.pop()
  }
  return parts.join('/')
}

/**
 * The folder of a `/`-separated path.
 * @param path - the path.
 * @returns everything before its last `/`, or an empty string.
 */
export function folderOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '' : path.slice(0, cut)
}

/**
 * The places to look for a path the trace names: the path itself, then (for a path from another
 * machine) shorter and shorter tails of it, relative to the workspace root.
 * @param path - the cleaned path.
 * @param maxTrim - the most leading folders dropped.
 * @returns the candidates, most specific first.
 */
export function pathCandidates(path: string, maxTrim: number): string[] {
  const candidates = [path]
  const parts = path.split('/').filter(part => part !== '' && !/^[A-Za-z]:$/.test(part))
  for (let drop = path.startsWith('/') || /^[A-Za-z]:\//.test(path) ? 0 : 1; drop <= maxTrim && drop < parts.length; drop++) {
    candidates.push(parts.slice(drop).join('/'))
  }
  return candidates
}

/**
 * Show paths inside the workspace relative to it. The root can be spelled more than one way (the
 * session's folder as given, and the file system's real path for it, such as a Windows short name
 * like `RUNNER~1` against the long one), so every spelling counts; Windows drive paths compare
 * without case.
 * @param roots - absolute spellings of the workspace root, with `/` or `\\` separators; others are ignored.
 * @returns the path relative to the first root it is inside, or the path as it is.
 */
export function relativeDisplay(roots: readonly string[]): (path: string) => string {
  const prefixes = roots
    .map(root => root.replaceAll('\\', '/').replace(/\/+$/, ''))
    .filter(root => /^(?:\/|[A-Za-z]:\/)/.test(root))
  const fold = (path: string): string => /^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path
  return (path) => {
    const folded = fold(path)
    const prefix = prefixes.find(root => folded.startsWith(`${fold(root)}/`))
    return prefix === undefined ? path : path.slice(prefix.length + 1)
  }
}

/**
 * The code around a line, numbered, with the line itself marked.
 * @param text - the file text.
 * @param line - 1-based line.
 * @param context - lines above and below.
 * @param maxChars - the most characters of one line.
 * @returns the excerpt lines, or an empty list when the file is shorter than the line.
 */
export function excerpt(text: string, line: number, context: number, maxChars: number): string[] {
  const lines = text.split(/\r?\n/)
  if (line < 1 || line > lines.length) return []
  const first = Math.max(1, line - context)
  const last = Math.min(lines.length, line + context)
  const width = String(last).length
  const out: string[] = []
  for (let number = first; number <= last; number++) {
    const code = lines[number - 1] as string
    const cut = code.length > maxChars ? `${code.slice(0, maxChars)} …` : code
    out.push(`${number === line ? '>' : ' '} ${String(number).padStart(width)} | ${cut}`.trimEnd())
  }
  return out
}

/** File access the resolver needs, with paths relative to the workspace root or absolute. */
export interface TraceFiles {
  /** Read a text file; undefined when it is missing, too big, or unreadable. */
  read(path: string): Promise<string | undefined>
  /** How the path is shown: relative to the workspace root when it is inside it. */
  display(path: string): string
}

/** Where a frame points after resolution. */
export interface ResolvedFrame {
  readonly frame: Frame
  /** The generated file as found, when found. */
  readonly found?: string
  /** The original position, when a source map maps the frame. */
  readonly original?: { readonly path: string; readonly line: number; readonly column: number; readonly text?: string }
  /** The text of the file shown (the original source when mapped, else the file found). */
  readonly text?: string
  /** Why a found file was not mapped, when it has a map that could not be used. */
  readonly note?: string
}

/**
 * Resolve frames against the workspace: find each file, follow its source map, and read the source.
 * @param frames - the frames.
 * @param files - file access.
 * @param maxTrim - the most leading folders dropped from a foreign path.
 * @returns one resolution per frame.
 */
export async function resolveFrames(frames: Frame[], files: TraceFiles, maxTrim: number): Promise<ResolvedFrame[]> {
  const texts = new Map<string, Promise<string | undefined>>()
  const read = (path: string): Promise<string | undefined> => {
    let pending = texts.get(path)
    if (pending === undefined) {
      pending = files.read(path)
      texts.set(path, pending)
    }
    return pending
  }
  const locate = async (path: string): Promise<{ path: string; text: string } | undefined> => {
    for (const candidate of pathCandidates(path, maxTrim)) {
      const text = await read(candidate)
      if (text !== undefined) return { path: candidate, text }
    }
    return undefined
  }
  const maps = new Map<string, Promise<{ map: SourceMap; path: string } | string | undefined>>()
  const mapFor = (path: string, text: string): Promise<{ map: SourceMap; path: string } | string | undefined> => {
    let pending = maps.get(path)
    if (pending === undefined) {
      pending = (async () => {
        const reference = sourceMapReference(text)
        const inline = reference === undefined ? undefined : inlineMap(reference)
        const mapPath = reference === undefined ? `${path}.map` : joinPath(folderOf(path), cleanPath(reference))
        const json = inline ?? await read(mapPath)
        if (json === undefined) return reference === undefined || reference.startsWith('data:') ? undefined : `its source map ${files.display(mapPath)} is missing`
        const map = parseSourceMap(json)
        if (map === undefined) return `its source map ${inline === undefined ? files.display(mapPath) : '(inline)'} could not be read`
        return { map, path: inline === undefined ? mapPath : path }
      })()
      maps.set(path, pending)
    }
    return pending
  }
  const resolved: ResolvedFrame[] = []
  for (const frame of frames) {
    const found = await locate(frame.file)
    if (found === undefined) {
      resolved.push({ frame })
      continue
    }
    const map = await mapFor(found.path, found.text)
    if (map === undefined || typeof map === 'string') {
      resolved.push({ frame, found: found.path, text: found.text, ...map === undefined ? {} : { note: map } })
      continue
    }
    const position = originalPosition(map.map, frame.line, frame.column)
    if (position === undefined) {
      resolved.push({ frame, found: found.path, text: found.text, note: 'its source map has no source for this position' })
      continue
    }
    const source = cleanPath(position.source)
    const sourcePath = joinPath(folderOf(map.path), source)
    const located = await locate(sourcePath) ?? (sourcePath === source ? undefined : await locate(source))
    const text = located?.text ?? position.content
    const original = {
      path: located?.path ?? sourcePath, line: position.line, column: position.column, ...text === undefined ? {} : { text },
    }
    resolved.push({ frame, found: found.path, original, ...text === undefined ? {} : { text } })
  }
  return resolved
}

/**
 * Write the resolved frames as the model reads them.
 * @param resolved - the resolutions, in trace order.
 * @param files - for showing paths.
 * @param options - context lines, line width, the most frames, and whether library frames show.
 * @returns the text and the counts.
 */
export function renderFrames(
  resolved: ResolvedFrame[],
  files: Pick<TraceFiles, 'display'>,
  options: { context: number; maxLineChars: number; maxFrames: number; all: boolean },
): Omit<TraceResolveValue, 'frames'> {
  const isLibrary = (item: ResolvedFrame): boolean => isLibraryFrame(item.original?.path ?? item.frame.file)
  const own = resolved.filter(item => !isLibrary(item))
  const visible = options.all || own.length === 0 ? resolved : own
  const hidden = resolved.length - visible.length
  const groups: { item: ResolvedFrame; repeats: number }[] = []
  for (const item of visible) {
    const last = groups.at(-1)
    if (last?.item.frame.raw === item.frame.raw) last.repeats += 1
    else groups.push({ item, repeats: 1 })
  }
  const shownGroups = groups.slice(0, options.maxFrames)
  const lines: string[] = []
  const summary = [`${String(resolved.length)} frame${resolved.length === 1 ? '' : 's'}`]
  if (hidden > 0) summary.push(`${String(hidden)} in node_modules or runtime internals hidden (pass all: true to show them)`)
  if (own.length === 0 && !options.all && resolved.length > 0) summary.push('none in your own code, so all are shown')
  lines.push(`${summary.join('; ')}.`)
  let mapped = 0
  shownGroups.forEach(({ item, repeats }, index) => {
    const { frame } = item
    const at = `${frame.line}${frame.column === undefined ? '' : `:${String(frame.column)}`}`
    const fn = frame.fn === undefined ? '' : ` in ${frame.fn}`
    const repeated = repeats > 1 ? ` (repeated ${String(repeats)} times)` : ''
    lines.push('')
    if (item.found === undefined) {
      lines.push(`${String(index + 1)}. ${frame.file}:${at}${fn}${repeated}: not found in this workspace.`)
      return
    }
    if (item.original !== undefined) {
      mapped += 1
      const { original } = item
      lines.push(`${String(index + 1)}. ${files.display(original.path)}:${String(original.line)}:${String(original.column)}${fn}${repeated} (mapped from ${files.display(item.found)}:${at})`)
      const code = original.text === undefined ? [] : excerpt(original.text, original.line, options.context, options.maxLineChars)
      lines.push(...code.length === 0 ? ['   (the source is neither in the workspace nor in the source map)'] : code)
      return
    }
    lines.push(`${String(index + 1)}. ${files.display(item.found)}:${at}${fn}${repeated}${item.note === undefined ? '' : ` (${item.note})`}`)
    const code = excerpt(item.text as string, frame.line, options.context, options.maxLineChars)
    lines.push(...code.length === 0 ? [`   (the file has fewer than ${String(frame.line)} lines; it may have changed since the trace)`] : code)
  })
  if (groups.length > shownGroups.length) lines.push('', `… ${String(groups.length - shownGroups.length)} more frames not shown.`)
  return { shown: shownGroups.reduce((sum, group) => sum + group.repeats, 0), mapped, text: lines.join('\n') }
}

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:trace_resolve',
    order: ctx.systemPrompt.getSectionOrder('TOOL_TRACE_RESOLVE'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'trace_resolve',
    description: 'A stack trace mapped back to this workspace\'s source (through source maps for built files, and for paths from another machine), with the code around each frame.',
    parameters: {
      trace: { type: 'string', required: true, description: 'The stack trace, as printed (Node, browser, Python, or a test runner).' },
      context: { type: 'integer', description: 'Lines of code shown above and below each frame\'s line.' },
      all: { type: 'boolean', description: 'Also show frames in node_modules and runtime internals.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          frames: { type: 'integer', required: true },
          shown: { type: 'integer', required: true },
          mapped: { type: 'integer', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const first = parseFrames((args as TraceResolveArgs).trace)[0]
      return { card: 'generic', title: `trace_resolve${first === undefined ? '' : `: ${first.file}:${String(first.line)}`}`, kind: 'read' }
    },
    async execute(args: TraceResolveArgs, exec) {
      validateTraceResolveArgs(args, settings.maxContextLines)
      const frames = parseFrames(args.trace)
      if (frames.length === 0) {
        throw new Error('No stack frames found. Pass the lines that name a file and a line, such as "at run (src/app.ts:12:5)" or \'File "app.py", line 12, in run\'.')
      }
      const fs = ctx.fs
      const where = await sessionWorkspacePath(ctx.get('workspaceBranchViews'), exec.agent?.session)
      const root = await ctx.fs.resolve(where, { signal: exec.signal })
      const base = fs.processPath(root).replaceAll('\\', '/').replace(/\/$/, '')
      const files: TraceFiles = {
        read: async path => await readSmallText(fs, path, { cwd: base, maxBytes: settings.maxFileBytes, signal: exec.signal }),
        display: relativeDisplay([base, root.displayPath, where]),
      }
      const resolved = await resolveFrames(frames, files, settings.maxPathTrim)
      const rendered = renderFrames(resolved, files, {
        context: args.context ?? settings.contextLines,
        maxLineChars: settings.maxLineChars,
        maxFrames: settings.maxFrames,
        all: args.all === true,
      })
      return { frames: frames.length, ...rendered }
    },
  }))
}
