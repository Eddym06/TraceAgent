/**
 * Model-facing structural code search backed by the official ast-grep CLI. Paths are
 * resolved, contained, and existence-checked through `ctx.fs` before the search runs;
 * execution goes through `ctx.subprocess`, so environment scrubbing, cancellation,
 * output bounds, and teardown stay owned by that seam. Read-only: mutation belongs to
 * the transactional editors.
 * @module @deepseek-ai/dsh-tool-ast-grep
 */

import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, ToolExecution } from '@deepseek-ai/dsh-tools'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { hostBinaryContainment } from '@deepseek-ai/dsh-subprocess'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { boundMatches, formatSearch, parseAstStream } from './render.ts'

export { boundMatches, formatSearch, parseAstStream } from './render.ts'
export type { AstMatch, AstSearchValue } from './render.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-ast-grep'

/** Services required by this plugin. */
export const inject = ['tools', 'systemPrompt', 'subprocess', 'fs']

/** Default cap on retained matches before an omission marker. */
export const DEFAULT_MAX_MATCHES = 200
const DEFAULT_MAX_OUTPUT_BYTES = 4_000_000
const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_GRACE_MS = 2_000
const MAX_PATHS = 100
const STDERR_MAX_BYTES = 64 * 1024

/** Plugin configuration. */
export interface Config {
  /** Largest number of matches retained before the omission marker (default 200). */
  maxMatches?: number
  /** Largest complete ast-grep stdout this tool parses; an overflowing stream fails the call (default 4000000). */
  maxOutputBytes?: number
  /** Cooperative tool-call timeout budget in ms, enforced through `exec.signal` (default 60000). */
  timeoutMs?: number
  /** Terminate-escalation grace handed to the subprocess seam (default 2000). */
  graceMs?: number
}

/** The shape after schemastery applied the defaults. */
type ResolvedConfig = Required<Config>

const require = createRequire(import.meta.url)
let executablePromise: Promise<string> | undefined

/**
 * Resolve the platform executable shipped by `@ast-grep/cli`.
 * @returns the absolute path of the packaged ast-grep binary.
 */
export function resolveAstGrepPath(): Promise<string> {
  executablePromise ??= Promise.resolve().then(() => {
    const packagePath = require.resolve('@ast-grep/cli/package.json') as string
    return join(dirname(packagePath), process.platform === 'win32' ? 'ast-grep.exe' : 'ast-grep')
  })
  return executablePromise
}

/** Reject a configured bound the runtime cannot honor. */
function assertPositive(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`tool-ast-grep: ${name} must be a positive safe integer`)
}

/**
 * Validate the model arguments the schema cannot express.
 * @param pattern - the ast-grep pattern.
 * @param lang - the language grammar.
 * @param paths - the model-supplied paths.
 */
export function validateSearchArgs(pattern: string, lang: string, paths: readonly string[]): void {
  if (pattern.trim().length === 0) throw new Error('pattern must be a non-empty string')
  if (lang.trim().length === 0) throw new Error('lang must be a non-empty string')
  if (paths.length === 0) throw new Error('paths must contain at least one entry')
  if (paths.length > MAX_PATHS) throw new Error(`paths cannot contain more than ${String(MAX_PATHS)} entries`)
  for (const path of paths) {
    if (path.trim().length === 0) throw new Error('every path must be a non-empty string')
  }
}

/**
 * The workspace root that bounds one search: the session's own cwd when it has one,
 * otherwise the filesystem provider's default workspace (`.` in its own world). No
 * `process.cwd()` guess is involved, so containment always follows the mounted provider.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying cancellation.
 * @returns the canonical workspace root target.
 */
export async function workspaceTarget(ctx: Context, exec: ToolExecution): Promise<FsTarget> {
  const sessionCwd = exec.agent?.session.header.cwd
  return await ctx.fs.resolve(
    sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd,
    { signal: exec.signal },
  )
}

/**
 * Resolve the searched paths into the execution world, rejecting anything outside the
 * workspace or absent. The binary receives process paths, so containment is established
 * on canonical targets before any path reaches it.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying cancellation.
 * @param root - the canonical workspace root that bounds this search.
 * @param paths - model-supplied absolute or workspace-relative paths.
 * @returns process paths of the validated targets.
 */
export async function resolveSearchPaths(
  ctx: Context,
  exec: ToolExecution,
  root: FsTarget,
  paths: readonly string[],
): Promise<string[]> {
  const rootPath = ctx.fs.processPath(root)
  // A binary reading the host filesystem cannot search a world the host cannot read (E2B).
  if (ctx.fs.processPathFromHostPath(rootPath) === undefined) {
    throw new Error('ast_search requires a filesystem whose execution world is readable by the harness host')
  }
  const resolved: string[] = []
  for (const path of paths) {
    const target = await ctx.fs.resolve(path, { cwd: rootPath, signal: exec.signal })
    if (!ctx.fs.contains(root, target)) {
      throw new Error(`ast_search: path is outside the workspace: ${target.displayPath}`)
    }
    if (await ctx.fs.stat(target, exec.signal) === undefined) {
      throw new Error(`ast_search: path does not exist: ${target.displayPath}`)
    }
    resolved.push(ctx.fs.processPath(target))
  }
  return resolved
}

/** Run one bounded ast-grep search and return the capped, parsed result. */
async function runSearch(
  ctx: Context,
  exec: ToolExecution,
  pattern: string,
  lang: string,
  paths: readonly string[],
  config: ResolvedConfig,
): Promise<ReturnType<typeof boundMatches>> {
  validateSearchArgs(pattern, lang, paths)
  const root = await workspaceTarget(ctx, exec)
  const rootPath = ctx.fs.processPath(root)
  const searchPaths = await resolveSearchPaths(ctx, exec, root, paths)
  const spec: SubprocessSpawnSpec = {
    argv: [
      await resolveAstGrepPath(),
      'run',
      '--pattern', pattern,
      '--lang', lang,
      '--json=stream',
      '--color', 'never',
      ...searchPaths,
    ],
    cwd: rootPath,
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: config.maxOutputBytes },
      stderr: { maxBytes: STDERR_MAX_BYTES },
    },
    graceMs: config.graceMs,
    ...hostBinaryContainment(),
    signal: exec.signal,
  }
  const handle = ctx.subprocess.spawn(spec)
  const outcome = await handle.done
  const stdout = handle.collected.stdout?.readFrom(0)
  const stderr = handle.collected.stderr?.readFrom(0)
  if (stdout === undefined || stderr === undefined) {
    throw new Error('ast_search: the search command produced no collected output streams')
  }
  if (exec.signal.aborted) throw new Error('ast_search was aborted before completion')
  if (outcome.exitCode !== 0 && outcome.exitCode !== 1) {
    const diagnostic = stderr.text.trim() || stdout.text.trim()
    throw new Error(`ast_search failed with exit code ${String(outcome.exitCode)}: ${diagnostic}`)
  }
  if (stdout.lossy) {
    throw new Error(`ast_search output exceeded the ${String(config.maxOutputBytes)}-byte limit; narrow the paths or the pattern, or raise maxOutputBytes`)
  }
  return boundMatches(parseAstStream(stdout.text, rootPath), config.maxMatches)
}

/**
 * Register the read-only `ast_search` tool and its scope-aware prompt guidance.
 * @param ctx - the plugin context (must inject `tools`, `systemPrompt`, `subprocess`, `fs`).
 * @param config - the resolved plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  assertPositive('maxMatches', resolved.maxMatches)
  assertPositive('maxOutputBytes', resolved.maxOutputBytes)
  assertPositive('timeoutMs', resolved.timeoutMs)
  assertPositive('graceMs', resolved.graceMs)
  if (resolved.timeoutMs > MAX_TIMER_DELAY_MS || resolved.graceMs > MAX_TIMER_DELAY_MS) {
    throw new Error(`tool-ast-grep: timer values must be no greater than ${String(MAX_TIMER_DELAY_MS)}`)
  }

  ctx.systemPrompt.section({
    name: 'tool:ast-grep',
    order: ctx.systemPrompt.getSectionOrder('TOOL_LSP'),
    text: 'Use ast_search to find or verify code by syntax structure instead of text, so comments, strings, and same-named identifiers cannot produce false matches. Supply a pattern, a language grammar, and explicit workspace paths; results are workspace-relative positions with their metavariable bindings. It is read-only — use edit or multi_file_edit to change code.',
  })

  ctx.tools.register(defineTool({
    name: 'ast_search',
    description: 'Search source code by AST pattern with ast-grep. Read-only; requires a language grammar and explicit workspace paths.',
    parameters: {
      pattern: { type: 'string', required: true, description: 'ast-grep pattern with optional metavariables, for example fetch($URL).' },
      lang: { type: 'string', required: true, description: 'Language grammar, for example ts, javascript, python, rust, go.' },
      paths: { type: 'array', required: true, items: { type: 'string' }, description: 'Workspace-relative files or directories to search; each must exist and stay inside the workspace.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          matches: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                line: { type: 'number', required: true },
                column: { type: 'number', required: true },
                endLine: { type: 'number', required: true },
                endColumn: { type: 'number', required: true },
                text: { type: 'string', required: true },
                metaVariables: { type: 'string', required: true },
              },
            },
          },
          fileCount: { type: 'number', required: true },
          omitted: { type: 'number', required: true },
        },
      },
      render: (args, value) => [{ type: 'text', text: formatSearch(value, args.pattern) }],
    },
    timeoutMs: resolved.timeoutMs,
    async execute(args, exec) {
      return runSearch(ctx, exec, args.pattern, args.lang, args.paths, resolved)
    },
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        kind: 'search',
        title: `AST ${args.pattern} (${args.lang})`,
        locations: args.paths.map(path => ({ path })),
      }
    },
  }))
}

export const Config: z<Config> = z.object({
  maxMatches: z.number().default(DEFAULT_MAX_MATCHES),
  maxOutputBytes: z.number().default(DEFAULT_MAX_OUTPUT_BYTES),
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS),
  graceMs: z.number().default(DEFAULT_GRACE_MS),
})
