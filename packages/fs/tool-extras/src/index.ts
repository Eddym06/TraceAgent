/**
 * Model-facing extras: read office and binary documents as Markdown through
 * the `markitdown` command, inspect or free local TCP ports (`ports`), and trace a program run.
 * Every command runs through `ctx.subprocess`, so cancellation and
 * environment scrubbing follow the harness.
 * @module @eddym06/traceagent-tool-extras
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-fs'
import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { prepareTrace, readTrace } from './trace.ts'
import { readNativeTrace } from './native-trace.ts'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { capture } from './capture.ts'
import { TEXT_OUTPUT } from './text-output.ts'
import { registerPortsTool } from './ports.ts'
import { registerRunTestsTool } from './run-tests.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-extras'

/** Services required by this plugin. */
export const inject = ['tools', 'subprocess', 'fs']

export { parseLsof, parseNetstat, reviewPortsCall } from './ports.ts'
export type { PortsDecision } from './ports.ts'

/** Characters of converted Markdown returned when the caller names no limit. */
export const DEFAULT_MAX_CHARS = 60_000
/** Time allowed for one conversion. */
const CONVERT_TIMEOUT_MS = 120_000

/**
 * The markitdown executable the installer placed in the harness home, when there is one.
 * @returns its absolute path, or undefined.
 */
export function localMarkitdown(): string | undefined {
  const dir = taHomePath('tools', 'venv', process.platform === 'win32' ? 'Scripts' : 'bin')
  const path = join(dir, process.platform === 'win32' ? 'markitdown.exe' : 'markitdown')
  return existsSync(path) ? path : undefined
}

/**
 * Convert a document with markitdown, falling back to `python -m markitdown`.
 * @param ctx - plugin context.
 * @param exec - tool execution.
 * @param file - absolute path of the document.
 * @returns the Markdown text.
 */
export async function convertDocument(ctx: Context, exec: ToolExecution, file: string): Promise<string> {
  // The installer puts markitdown in a private virtual environment under the
  // harness home; prefer it, then fall back to whatever is on PATH.
  const local = localMarkitdown()
  let result = await capture(ctx, exec, [local ?? 'markitdown', file], CONVERT_TIMEOUT_MS)
  if (result.missing && local !== undefined) result = await capture(ctx, exec, ['markitdown', file], CONVERT_TIMEOUT_MS)
  if (result.missing) result = await capture(ctx, exec, [process.platform === 'win32' ? 'python' : 'python3', '-m', 'markitdown', file], CONVERT_TIMEOUT_MS)
  if (result.missing || (result.exitCode !== 0 && /No module named markitdown/i.test(result.stderr))) {
    throw new Error('markitdown is not installed. Install it with: pip install "markitdown[all]"  (see https://github.com/microsoft/markitdown), then try again.')
  }
  if (result.exitCode !== 0) throw new Error(`markitdown failed (exit ${String(result.exitCode)}): ${result.stderr.trim().slice(0, 600)}`)
  return result.stdout
}

/** Register the tools. */
export function apply(ctx: Context): void {
  registerPortsTool(ctx)
  registerRunTestsTool(ctx)

  ctx.tools.register(defineTool({
    name: 'read_document',
    description: 'Read a PDF, Word, Excel, PowerPoint, HTML, CSV, JSON, image (text and metadata), audio (transcript) or ZIP file as Markdown using markitdown. Use it for files the plain read tool cannot show as text. Output is capped; pass a higher max_chars for a longer document.',
    parameters: {
      path: { type: 'string', required: true, description: 'File to convert, relative to the workspace or absolute.' },
      max_chars: { type: 'number', description: `Most characters to return. Defaults to ${String(DEFAULT_MAX_CHARS)}.` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { path: { type: 'string', required: true }, chars: { type: 'number', required: true }, truncated: { type: 'boolean', required: true }, markdown: { type: 'string', required: true } },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.markdown}${value.truncated ? `\n\n[... truncated at ${String(value.markdown.length)} of ${String(value.chars)} characters; pass a larger max_chars for more ...]` : ''}`,
      }],
    },
    async execute(args: { path: string; max_chars?: number }, exec) {
      const cwd = exec.agent?.session.header.cwd
      const root = await ctx.fs.resolve(cwd === undefined || cwd.length === 0 ? '.' : cwd, { signal: exec.signal })
      const target = await ctx.fs.resolve(args.path, { cwd: ctx.fs.processPath(root), signal: exec.signal })
      if (!ctx.fs.contains(root, target)) throw new Error(`read_document: path is outside the workspace: ${target.displayPath}`)
      const info = await ctx.fs.stat(target, exec.signal)
      if (info?.type !== 'file') throw new Error(`read_document: not a file: ${target.displayPath}`)
      const markdown = await convertDocument(ctx, exec, ctx.fs.processPath(target))
      const limit = Math.max(1000, Math.floor(args.max_chars ?? DEFAULT_MAX_CHARS))
      return { path: target.displayPath, chars: markdown.length, truncated: markdown.length > limit, markdown: markdown.slice(0, limit) }
    },
  }))

  /** Where the traced program writes its report; only computed here, the program creates it. */
  const reportDir = async (exec: ToolExecution): Promise<string> => {
    const cwd = exec.agent?.session.header.cwd
    const root = await ctx.fs.resolve(cwd === undefined || cwd.length === 0 ? '.' : cwd, { signal: exec.signal })
    return join(ctx.fs.processPath(root), '.ta', 'trace')
  }

  ctx.tools.register(defineTool({
    name: 'trace_prepare',
    description: 'Prepare a runtime trace of a program. It returns an instrumented command that you then run yourself with the shell tool from the workspace directory (so the normal sandbox and approvals apply); afterwards call trace_report with the returned id. Use it when you need to see what really ran instead of guessing from the source. `node <script> [args]` and `python <script.py> [args]` are traced per function: which functions ran, how often, in what order, and how it ended. Any other program (a compiled binary, a shell script, a build tool) is traced natively with strace on Linux: the processes it started, the files it opened or failed to open, the network addresses it reached, the signals it got, and how each process ended.',
    parameters: { command: { type: 'string', required: true, description: 'The program own command line, for example "node app.js --port 3000", "python main.py", or "./build/server --config dev.toml".' } },
    output: TEXT_OUTPUT,
    async execute(args: { command: string }, exec) {
      const prepared = prepareTrace(args.command, taHomePath('tools', 'trace'), await reportDir(exec))
      const scope = prepared.language === 'native'
        ? ' The command runs the program under strace, which must be installed on the Linux machine that runs it; the exit status is the program\'s own.'
        : ` Only functions in your own files are traced.${prepared.language === 'node' ? ' Node reports call counts, not call order.' : ''}`
      return { text: `Run this with the shell tool from the workspace directory:\n\n${prepared.command}\n\nThen call trace_report with id "${prepared.id}".${scope}` }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'trace_report',
    description: 'Read the report of a trace you prepared with trace_prepare and ran: for Node and Python the exit code, error and stack if it failed, the first calls in order (Python), and the most called functions; for a native trace the processes, opened and failed files, network calls, signals, and how each process ended.',
    parameters: {
      id: { type: 'string', required: true, description: 'The id returned by trace_prepare.' },
      top: { type: 'number', description: 'How many entries to list per section. Defaults to 25.' },
    },
    output: TEXT_OUTPUT,
    async execute(args: { id: string; top?: number }, exec) {
      if (!/^[a-z0-9]+$/i.test(args.id)) throw new Error('invalid trace id')
      const dir = await reportDir(exec)
      const path = resolve(dir, `${args.id}.json`)
      const log = resolve(dir, `${args.id}.strace`)
      if (!path.startsWith(dir + sep)) throw new Error('invalid trace id')
      const top = args.top === undefined ? undefined : Math.max(1, Math.floor(args.top))
      if (existsSync(path)) return { text: readTrace(path, top) }
      if (existsSync(log)) return { text: await readNativeTrace(log, top) }
      throw new Error(`no report for trace ${args.id} yet: run the command from trace_prepare first (the program must run to its end)`)
    },
  }))
}
