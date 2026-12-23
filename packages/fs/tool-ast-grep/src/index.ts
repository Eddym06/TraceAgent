/**
 * Model-facing structural code tools backed by the official ast-grep CLI. Paths are
 * resolved, contained, and existence-checked through `ctx.fs` before any command runs;
 * execution goes through `ctx.subprocess`, so environment scrubbing, cancellation,
 * output bounds, and teardown stay owned by that seam. `ast_search` is read-only;
 * `ast_replace` publishes through an `executionSafety` transaction and rolls back whole.
 * @module @eddym06/traceagent-tool-ast-grep
 */

import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView, ToolExecution } from '@eddym06/traceagent-tools'
import type { FsBytesWriteOutcome, FsTarget, FsVersion, FsWriteIntent } from '@eddym06/traceagent-fs'
import { rollbackAndRethrow } from '@eddym06/traceagent-execution-safety'
import type {} from '@eddym06/traceagent-edit-validation'
import { formatValidationFailure } from '@eddym06/traceagent-edit-validation'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessSpawnSpec } from '@eddym06/traceagent-subprocess'
import { MAX_TIMER_DELAY_MS } from '@eddym06/traceagent-timeout'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { boundedPatch } from '@eddym06/traceagent-util-unified-patch'
import { boundMatches, formatSearch, parseAstStream } from './render.ts'
import {
  applyRewrites,
  buildReplaceValue,
  equalBytes,
  formatReplace,
  groupRewritesByFile,
  lineDelta,
  parseAstRewriteStream,
} from './replace.ts'
import type { AstReplaceFile } from './replace.ts'

export { boundMatches, formatSearch, parseAstStream } from './render.ts'
export type { AstMatch, AstSearchValue } from './render.ts'
export {
  applyRewrites,
  buildReplaceValue,
  equalBytes,
  formatReplace,
  groupRewritesByFile,
  lineDelta,
  parseAstRewriteStream,
} from './replace.ts'
export type { AstReplaceFile, AstReplaceValue, AstRewrite } from './replace.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-ast-grep'

/** Services required by this plugin. */
export const inject = ['tools', 'systemPrompt', 'subprocess', 'fs', 'executionSafety', 'editValidation']

/** Default cap on retained matches before an omission marker. */
export const DEFAULT_MAX_MATCHES = 200
/** Default cap on rewrites one `ast_replace` call may plan; exceeding it fails the call. */
export const DEFAULT_MAX_REWRITES = 500
const DEFAULT_MAX_OUTPUT_BYTES = 4_000_000
const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_GRACE_MS = 2_000
const MAX_PATHS = 100
const STDERR_MAX_BYTES = 64 * 1024

/** Plugin configuration. */
export interface Config {
  /** Largest number of matches retained before the omission marker (default 200). */
  maxMatches?: number
  /** Largest number of rewrites one `ast_replace` call may plan; a larger plan fails instead of applying partially (default 500). */
  maxRewrites?: number
  /** Largest complete ast-grep stdout this tool parses; an overflowing stream fails the call (default 4000000). */
  maxOutputBytes?: number
  /** Cooperative tool-call timeout budget in ms, enforced through `exec.signal` (default 60000). */
  timeoutMs?: number
  /** Terminate-escalation grace handed to the subprocess seam (default 2000). */
  graceMs?: number
}

/** The shape after schemastery applied the defaults. */
type ResolvedConfig = Required<Config>

const localRequire = createRequire(import.meta.url)
let executablePromise: Promise<string> | undefined

/**
 * Resolve the platform executable shipped by `@ast-grep/cli`.
 * @returns the absolute path of the packaged ast-grep binary.
 */
export function resolveAstGrepPath(): Promise<string> {
  executablePromise ??= Promise.resolve().then(() => {
    const packagePath = localRequire.resolve('@ast-grep/cli/package.json')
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
 * Validate a rewrite the schema cannot express. An empty rewrite is refused because
 * ast-grep cannot distinguish "delete every match" from an unset argument, and a
 * call that silently deleted code would be a costly surprise.
 * @param rewrite - the ast-grep rewrite template.
 */
export function validateRewrite(rewrite: string): void {
  if (rewrite.trim().length === 0) {
    throw new Error('rewrite must be a non-empty string; to delete matched nodes, use a comment or an explicit empty statement instead')
  }
}

/**
 * The workspace root that bounds one search: the session's own cwd when it has one,
 * otherwise the filesystem provider's default workspace (`.` in its own world). A session
 * running in an isolated branch view is bounded by that view's directory. No `process.cwd()`
 * guess is involved, so containment always follows the mounted provider.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying the session and cancellation.
 * @returns the canonical workspace root target.
 */
export async function workspaceTarget(ctx: Context, exec: ToolExecution): Promise<FsTarget> {
  const sessionCwd = exec.agent?.session.header.cwd
  const sessionId = exec.agent?.session.id
  const isolated = sessionId === undefined
    ? undefined
    : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)
  return await ctx.fs.resolve(
    isolated ?? (sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd),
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

/**
 * Spawn one bounded ast-grep command and return its complete stdout.
 *
 * ast-grep exits 1 to mean "no matches", which is a successful empty result, so
 * only other non-zero codes fail. A truncated stdout is refused rather than
 * parsed: a half-read stream would silently drop matches.
 *
 * @param ctx - the plugin context carrying `ctx.subprocess`.
 * @param exec - the tool-execution context supplying cancellation.
 * @param args - ast-grep arguments after the executable path.
 * @param cwd - execution-world process path the command runs in.
 * @param operation - tool name used in diagnostics.
 * @param config - the resolved plugin configuration.
 * @returns the complete captured stdout.
 * @throws Error when the command fails, is aborted, or overflows the output limit.
 */
async function runAstGrep(
  ctx: Context,
  exec: ToolExecution,
  args: readonly string[],
  cwd: string,
  operation: string,
  config: ResolvedConfig,
): Promise<string> {
  const spec: SubprocessSpawnSpec = {
    argv: [await resolveAstGrepPath(), ...args],
    cwd,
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
    throw new Error(`${operation}: the command produced no collected output streams`)
  }
  if (exec.signal.aborted) throw new Error(`${operation} was aborted before completion`)
  if (outcome.exitCode !== 0 && outcome.exitCode !== 1) {
    const diagnostic = stderr.text.trim() || stdout.text.trim()
    throw new Error(`${operation} failed with exit code ${String(outcome.exitCode)}: ${diagnostic}`)
  }
  if (stdout.lossy) {
    throw new Error(`${operation} output exceeded the ${String(config.maxOutputBytes)}-byte limit; narrow the paths or the pattern, or raise maxOutputBytes`)
  }
  return stdout.text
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
  const stdout = await runAstGrep(ctx, exec, [
    'run',
    '--pattern', pattern,
    '--lang', lang,
    '--json=stream',
    '--color', 'never',
    ...searchPaths,
  ], rootPath, 'ast_search', config)
  return boundMatches(parseAstStream(stdout, rootPath), config.maxMatches)
}

/** One file's planned rewrite: the guard version, the bytes read, and the bytes the rewrites produce. */
export interface PlannedRewrite {
  /** The resolved target to write. */
  readonly target: FsTarget
  /** Workspace-relative display path reported in the result. */
  readonly path: string
  /** The version read while planning; the write is guarded by it. */
  readonly version: FsVersion
  /** The bytes read while planning. */
  readonly before: Uint8Array
  /** The bytes the rewrites produce. */
  readonly after: Uint8Array
  /** How many rewrites this file contributes. */
  readonly rewrites: number
}

/** The per-call sandbox policy type the mounted filesystem accepts on a mutation. */
type SandboxExecutionPolicy = NonNullable<Parameters<Context['fs']['writeBytes']>[4]>

/**
 * The filesystem operations publishing performs, kept narrower than the whole
 * service so a test can wrap a real provider and fail one write on purpose.
 */
export interface RewriteSink {
  /**
   * Write one file's replacement bytes under a version guard.
   * @param target - the resolved target to write.
   * @param content - the complete new file bytes.
   * @param expected - the write intent guarding the write.
   * @param signal - aborts before atomic publication takes effect.
   * @param sandboxPolicy - the sandbox policy fencing the write; omit on a filesystem that does not confine.
   * @returns the outcome, including the version the write produced.
   */
  writeBytes(
    target: FsTarget,
    content: Uint8Array,
    expected?: FsWriteIntent,
    signal?: AbortSignal,
    sandboxPolicy?: SandboxExecutionPolicy,
  ): Promise<FsBytesWriteOutcome>
}

/** What one publishing pass produced. */
export interface PublishOutcome {
  /** Per-file rewrite counts and line deltas, in planning order. */
  readonly files: AstReplaceFile[]
  /** The version the observation policy must record per target. */
  readonly observed: Map<string, { target: FsTarget; version: FsVersion }>
}

/**
 * Publish planned rewrites inside one `executionSafety` transaction.
 *
 * A preview runs the identical write sequence and then rolls it back, so the
 * preview validates the real publication path — version guards, sandbox policy,
 * and per-file limits included — rather than predicting it. Any failure rolls
 * back every file already written and rethrows, so the working tree is either
 * fully rewritten or untouched.
 *
 * @param sink - the filesystem writes go through.
 * @param safety - the transaction service that owns snapshot and rollback.
 * @param planned - the files to write, in planning order.
 * @param preview - when true, roll back instead of committing.
 * @param signal - aborts the writes.
 * @param validate - called once every write has landed and before the transaction
 *   commits; a throw rolls the transaction back and propagates. The default validates
 *   nothing.
 * @param sandboxPolicy - the standing sandbox policy of the calling session, stamped on
 *   every write and on the transaction's rollback; omit on a filesystem that does not confine.
 * @returns the per-file results and the versions to record as observed.
 * @throws Error when a write or the validation fails; the message names any file the rollback could not restore.
 */
export async function publishRewrites(
  sink: RewriteSink,
  safety: Context['executionSafety'],
  planned: readonly PlannedRewrite[],
  preview: boolean,
  signal: AbortSignal,
  validate: () => Promise<void> = async () => {},
  sandboxPolicy?: SandboxExecutionPolicy,
): Promise<PublishOutcome> {
  const transaction = await safety.begin(
    planned.map(entry => entry.target),
    { signal, ...sandboxPolicy === undefined ? {} : { sandboxPolicy } },
  )
  const files: AstReplaceFile[] = []
  const observed = new Map<string, { target: FsTarget; version: FsVersion }>()
  try {
    for (const entry of planned) {
      const outcome = await sink.writeBytes(
        entry.target,
        entry.after,
        { kind: 'replaceIfVersion', version: entry.version },
        signal,
        sandboxPolicy,
      )
      files.push({ path: entry.path, rewrites: entry.rewrites, lineDelta: lineDelta(entry.before, entry.after) })
      // A preview leaves the pre-write version in place, so that is what the
      // observation policy must record; an applied write records its own result.
      observed.set(String(entry.target.targetKey), {
        target: entry.target,
        version: preview ? entry.version : outcome.version,
      })
    }
    await validate()
  } catch (error: unknown) {
    return await rollbackAndRethrow(transaction, error)
  }
  if (preview) await transaction.rollback()
  else transaction.commit()
  return { files, observed }
}

/**
 * Publish a rewrite plan as one tool call does: inside the execution-safety transaction,
 * with the edit-validation checks run before it commits, then record every written file
 * as observed so the next edit is not refused as stale.
 * @param ctx - plugin context with `fs`, `executionSafety`, and `editValidation`.
 * @param exec - the calling tool execution: its signal, its session's sandbox policy, and the observed events' actor.
 * @param planned - the files to write, each with the bytes it was planned from.
 * @param preview - roll the transaction back after the checks instead of committing it.
 * @returns the per-file results and the versions recorded as observed.
 * @throws Error when a write or a check fails; the transaction is rolled back first.
 */
export async function publishValidatedRewrites(
  ctx: Context,
  exec: ToolExecution,
  planned: readonly PlannedRewrite[],
  preview: boolean,
): Promise<PublishOutcome> {
  const outcome = await publishRewrites(
    ctx.fs,
    ctx.executionSafety,
    planned,
    preview,
    exec.signal,
    async () => {
      const validation = await ctx.editValidation.verify(exec.signal)
      if (!validation.ok) throw new Error(formatValidationFailure(validation))
    },
    await ctx.executionSafety.standingPolicy(exec.agent?.session),
  )
  for (const entry of outcome.observed.values()) {
    ctx.emit('fs/observed', entry.target, { kind: 'present', version: entry.version }, exec)
  }
  return outcome
}

/**
 * Plan one structural rewrite, then publish it inside an `executionSafety`
 * transaction unless the caller asked for a preview.
 *
 * ast-grep is asked for rewrites but never to apply them: the command runs
 * without `--update-all`, so the matches and their replacement text come back as
 * data and every byte reaching a file passes through `ctx.fs` under a version
 * guard and a snapshot. Publication is `writeBytes`, not `writeText`, because a
 * byte range from ast-grep is exact and line-ending normalization would
 * invalidate it.
 *
 * @param ctx - the plugin context.
 * @param exec - the tool-execution context supplying cancellation.
 * @param pattern - the ast-grep pattern.
 * @param rewrite - the ast-grep rewrite template.
 * @param lang - the language grammar.
 * @param paths - the model-supplied paths.
 * @param preview - when true, plan and validate everything, then roll back.
 * @param config - the resolved plugin configuration.
 * @returns the run's per-file result value.
 */
async function runReplace(
  ctx: Context,
  exec: ToolExecution,
  pattern: string,
  rewrite: string,
  lang: string,
  paths: readonly string[],
  preview: boolean,
  config: ResolvedConfig,
): Promise<ReturnType<typeof buildReplaceValue>> {
  validateSearchArgs(pattern, lang, paths)
  validateRewrite(rewrite)
  const mode = preview ? 'preview' : 'apply'
  const root = await workspaceTarget(ctx, exec)
  const rootPath = ctx.fs.processPath(root)
  const searchPaths = await resolveSearchPaths(ctx, exec, root, paths)
  const stdout = await runAstGrep(ctx, exec, [
    'run',
    '--pattern', pattern,
    '--rewrite', rewrite,
    '--lang', lang,
    '--json=stream',
    '--color', 'never',
    ...searchPaths,
  ], rootPath, 'ast_replace', config)

  const rewrites = parseAstRewriteStream(stdout, rootPath)
  if (rewrites.length === 0) return buildReplaceValue([], mode)
  // A truncated plan would leave the tree in a state the model never described,
  // so the cap fails the call instead of applying part of it.
  if (rewrites.length > config.maxRewrites) {
    throw new Error(`ast_replace: the pattern matched ${String(rewrites.length)} nodes, over the ${String(config.maxRewrites)}-rewrite limit; narrow the pattern or the paths, or raise maxRewrites`)
  }

  const planned: PlannedRewrite[] = []
  for (const [file, group] of groupRewritesByFile(rewrites)) {
    const target = await ctx.fs.resolve(file, { cwd: rootPath, signal: exec.signal })
    if (!ctx.fs.contains(root, target)) {
      throw new Error(`ast_replace: path is outside the workspace: ${target.displayPath}`)
    }
    const info = await ctx.fs.stat(target, exec.signal)
    if (info?.type !== 'file') {
      throw new Error(`ast_replace: target is not a regular file: ${target.displayPath}`)
    }
    const before = await ctx.fs.readBytes(target, exec.signal, config.maxOutputBytes)
    const after = applyRewrites(before, group)
    // A rewrite that reproduces the matched text would publish a new version and
    // re-notify every observer without changing anything.
    if (equalBytes(before, after)) continue
    planned.push({
      target,
      path: group[0]?.path ?? target.displayPath,
      version: info.version,
      before,
      after,
      rewrites: group.length,
    })
  }
  if (planned.length === 0) return buildReplaceValue([], mode)

  const outcome = await publishValidatedRewrites(ctx, exec, planned, preview)
  if (!preview) return buildReplaceValue(outcome.files, mode)
  // A preview shows what would change, so the model can check the rewrite before applying it.
  const decoder = new TextDecoder()
  const diff = boundedPatch(planned.map(entry => ({
    path: entry.path,
    before: decoder.decode(entry.before),
    after: decoder.decode(entry.after),
  })))
  return buildReplaceValue(outcome.files, mode, diff)
}

/** Model arguments for `ast_replace`. */
interface AstReplaceArgs {
  readonly pattern: string
  readonly rewrite: string
  readonly lang: string
  readonly paths: readonly string[]
  readonly preview?: boolean
}

/**
 * Register the structural `ast_search` and `ast_replace` tools with their prompt guidance.
 * @param ctx - the plugin context (must inject `tools`, `systemPrompt`, `subprocess`, `fs`, `executionSafety`).
 * @param config - the resolved plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  assertPositive('maxMatches', resolved.maxMatches)
  assertPositive('maxRewrites', resolved.maxRewrites)
  assertPositive('maxOutputBytes', resolved.maxOutputBytes)
  assertPositive('timeoutMs', resolved.timeoutMs)
  assertPositive('graceMs', resolved.graceMs)
  if (resolved.timeoutMs > MAX_TIMER_DELAY_MS || resolved.graceMs > MAX_TIMER_DELAY_MS) {
    throw new Error(`tool-ast-grep: timer values must be no greater than ${String(MAX_TIMER_DELAY_MS)}`)
  }

  ctx.systemPrompt.section({
    name: 'tool:ast-grep',
    order: ctx.systemPrompt.getSectionOrder('TOOL_LSP'),
    text: 'Use ast_search to find or verify code by syntax structure instead of text, so comments, strings, and same-named identifiers cannot produce false matches. Supply a pattern, a language grammar, and explicit workspace paths; results are workspace-relative positions with their metavariable bindings. Use ast_replace to rewrite matched nodes by structure, passing a pattern and a rewrite template that reuse the same metavariables; it reports what it changed and rolls back whole if any file fails. Run ast_replace with preview first when the pattern is new: it validates and reports the same plan without touching a file. Both are bounded — a plan over the rewrite limit fails instead of applying partially.',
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

  ctx.tools.register(defineTool({
    name: 'ast_replace',
    description: 'Rewrite source code by AST pattern with ast-grep, reusing the pattern\'s metavariables in a rewrite template. Transactional: all files change together or none do. Use preview: true first to validate and report the plan without modifying files.',
    parameters: {
      pattern: { type: 'string', required: true, description: 'ast-grep pattern whose matched nodes are replaced, with optional metavariables, for example fetch($URL).' },
      rewrite: { type: 'string', required: true, description: 'Replacement template reusing the pattern metavariables, for example request($URL).' },
      lang: { type: 'string', required: true, description: 'Language grammar, for example ts, javascript, python, rust, go.' },
      paths: { type: 'array', required: true, items: { type: 'string' }, description: 'Workspace-relative files or directories to rewrite; each must exist and stay inside the workspace.' },
      preview: { type: 'boolean', description: 'When true, plan and validate every rewrite, then roll back and report them without changing a file.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', required: true, enum: ['apply', 'preview'] },
          changedFiles: { type: 'number', required: true },
          totalRewrites: { type: 'number', required: true },
          files: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                rewrites: { type: 'number', required: true },
                lineDelta: { type: 'number', required: true },
              },
            },
          },
          diff: { type: 'string' },
        },
      },
      render: (args, value) => [{ type: 'text', text: formatReplace(value, args.pattern, args.rewrite) }],
    },
    timeoutMs: resolved.timeoutMs,
    async execute(args: AstReplaceArgs, exec) {
      return runReplace(ctx, exec, args.pattern, args.rewrite, args.lang, args.paths, args.preview === true, resolved)
    },
    presentCall(args): GenericCallView {
      const verb = args.preview === true ? 'Preview AST' : 'AST'
      return {
        card: 'generic',
        kind: 'edit',
        title: `${verb} ${args.pattern} → ${args.rewrite} (${args.lang})`,
        locations: args.paths.map(path => ({ path })),
      }
    },
  }))
}

export const Config: z<Config> = z.object({
  maxMatches: z.number().default(DEFAULT_MAX_MATCHES),
  maxRewrites: z.number().default(DEFAULT_MAX_REWRITES),
  maxOutputBytes: z.number().default(DEFAULT_MAX_OUTPUT_BYTES),
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS),
  graceMs: z.number().default(DEFAULT_GRACE_MS),
})
