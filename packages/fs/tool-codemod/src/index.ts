/**
 * Model-facing `codemod`: a sequence of ast-grep and regular-expression rewrites run
 * over the files under the given paths, each step on the result of the one before.
 * A call without `apply` only previews: it validates the writes, rolls them back, and
 * returns the diff with a preview id. A call with that id applies exactly the
 * previewed change inside one `executionSafety` transaction, so every file changes
 * or none does; if any file changed since the preview, nothing is applied and the
 * new preview is returned instead.
 * @module @eddym06/traceagent-tool-codemod
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView, ToolExecution } from '@eddym06/traceagent-tools'
import type { FsTarget, FsVersion } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-execution-safety'
import type {} from '@eddym06/traceagent-system-prompt'
import type {} from '@eddym06/traceagent-edit-validation'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import {
  applyRewrites,
  equalBytes,
  groupRewritesByFile,
  lineDelta,
  parseAstRewriteStream,
  publishValidatedRewrites,
  resolveAstGrepPath,
  workspaceTarget,
} from '@eddym06/traceagent-tool-ast-grep'
import type { PlannedRewrite } from '@eddym06/traceagent-tool-ast-grep'
import { resolveRgPath } from '@eddym06/traceagent-tool-fs-search'
import { boundedPatch } from '@eddym06/traceagent-util-unified-patch'
import { describeStep, parseSteps, previewId, runRegexStep } from './steps.ts'
import type { AstStep, CodemodStep, RegexInput, RegexStep } from './steps.ts'

export { MAX_STEPS, describeStep, parseSteps, previewId, runRegexStep } from './steps.ts'
export type { AstStep, CodemodStep, PreviewBasis, RegexInput, RegexOutput, RegexStep } from './steps.ts'

export const name = 'tool-codemod'
export const inject = ['tools', 'systemPrompt', 'subprocess', 'fs', 'executionSafety', 'editValidation']

/** Configuration for `codemod`. */
export interface Config {
  /** Most files the paths and globs may select; a larger set fails and asks for narrower paths. */
  maxFiles?: number
  /** Most files one codemod may change; a larger plan fails instead of applying part of it. */
  maxChangedFiles?: number
  /** Files larger than this many bytes are skipped and counted in the result. */
  maxFileBytes?: number
  /** Most stdout bytes kept from one ast-grep or ripgrep run. */
  maxOutputBytes?: number
  /** How long one regex step may run over all files, in milliseconds. */
  regexTimeoutMs?: number
  /** Time limit of one call, in milliseconds. */
  timeoutMs?: number
  /** Grace before a stopped ast-grep or ripgrep process is killed, in milliseconds. */
  graceMs?: number
  /** Most diff lines a preview shows. */
  diffLines?: number
}

export const Config: z<Config> = z.object({
  maxFiles: z.natural().min(1).default(5000),
  maxChangedFiles: z.natural().min(1).default(500),
  maxFileBytes: z.natural().min(1).default(1024 * 1024),
  maxOutputBytes: z.natural().min(1).default(20 * 1024 * 1024),
  regexTimeoutMs: z.natural().min(1).default(10_000),
  timeoutMs: z.natural().min(1).default(120_000),
  graceMs: z.natural().min(1).default(2_000),
  diffLines: z.natural().min(1).default(200),
})

type Settings = Required<Config>

/** Files handed to one ast-grep run. */
const AST_CHUNK = 200
/** Files listed by name in a result before the rest are counted. */
const LISTED_FILES = 30

/** Model arguments for `codemod`. */
export interface CodemodArgs {
  steps: unknown
  paths: string[]
  globs?: string[]
  apply?: string
}

/** The tool's result value. */
export interface CodemodValue {
  /** Whether the files were written (`apply`) or only checked (`preview`). */
  mode: 'preview' | 'apply'
  /** The id to pass as `apply`; set on a preview that would change something. */
  previewId?: string
  /** Files the codemod changes. */
  changedFiles: number
  /** The model-facing summary. */
  text: string
}

/** One searched file as read for the first time. */
interface Original {
  readonly target: FsTarget
  readonly path: string
  readonly version: FsVersion
  readonly before: Uint8Array
}

/** What one step did. */
interface StepStats {
  changes: number
  files: number
}

/** The state of one planning pass. */
interface Plan {
  readonly searched: number
  readonly stats: StepStats[]
  readonly changed: PlannedRewrite[]
  readonly tooLarge: number
  readonly notText: number
}

/**
 * Check the arguments other than the steps.
 * @param args - the model's arguments.
 * @returns the paths and the globs.
 * @throws Error when either is not a list of non-empty strings, or `apply` is not a string.
 */
export function validateArgs(args: CodemodArgs): { paths: string[]; globs: string[] } {
  const strings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(item => typeof item === 'string' && item.trim().length > 0)
  if (!strings(args.paths) || args.paths.length === 0) throw new Error('codemod: paths must be a non-empty list of workspace paths')
  const globs = args.globs ?? []
  if (!strings(globs)) throw new Error('codemod: globs must be a list of non-empty glob patterns')
  if (args.apply !== undefined && (typeof args.apply !== 'string' || args.apply.length === 0)) {
    throw new Error('codemod: apply must be the preview id from an earlier codemod call')
  }
  return { paths: args.paths, globs }
}

/**
 * Spawn one bounded helper binary and return its stdout.
 * @param ctx - the plugin context.
 * @param exec - the tool execution, for cancellation.
 * @param argv - the full argv, executable first.
 * @param cwd - the working directory.
 * @param settings - the resolved configuration.
 * @returns stdout, or an empty string when the binary exits 1 (nothing found).
 * @throws Error when it fails, is cancelled, or prints more than `maxOutputBytes`.
 */
async function runBinary(ctx: Context, exec: ToolExecution, argv: string[], cwd: string, settings: Settings): Promise<string> {
  const handle = ctx.subprocess.spawn({
    argv,
    cwd,
    stdio: { stdin: 'ignore', stdout: { maxBytes: settings.maxOutputBytes }, stderr: { maxBytes: 64 * 1024 } },
    graceMs: settings.graceMs,
    ...hostBinaryContainment(),
    signal: exec.signal,
  })
  const outcome = await handle.done
  if (exec.signal.aborted) throw new Error('codemod was cancelled')
  const stdout = handle.collected.stdout?.readFrom(0)
  const stderr = handle.collected.stderr?.readFrom(0)
  const tool = argv[1] === '--no-config' ? 'ripgrep' : 'ast-grep'
  if (outcome.exitCode === 1) return ''
  if (outcome.exitCode !== 0) {
    const detail = [stderr?.text, stdout?.text].map(text => text?.trim()).find(text => text !== undefined && text.length > 0)
    throw new Error(`codemod: ${tool} failed with exit code ${String(outcome.exitCode)}: ${detail ?? 'it printed nothing'}`)
  }
  if (stdout === undefined) throw new Error(`codemod: ${tool} gave no output stream`)
  if (stdout.lossy) {
    throw new Error(`codemod: ${tool} printed more than ${String(settings.maxOutputBytes)} bytes; narrow the paths, the globs, or the pattern`)
  }
  return stdout.text
}

/**
 * Plan the codemod: list the files, run every step on their current text, and
 * collect the files whose final bytes differ from what is on disk.
 */
async function planCodemod(
  ctx: Context,
  exec: ToolExecution,
  steps: readonly CodemodStep[],
  paths: readonly string[],
  globs: readonly string[],
  settings: Settings,
): Promise<Plan> {
  const root = await workspaceTarget(ctx, exec)
  const rootPath = ctx.fs.processPath(root)
  if (ctx.fs.processPathFromHostPath(rootPath) === undefined) {
    throw new Error('codemod requires a filesystem whose execution world is readable by the harness host')
  }
  const searchPaths: string[] = []
  for (const path of paths) {
    const target = await ctx.fs.resolve(path, { cwd: rootPath, signal: exec.signal })
    if (!ctx.fs.contains(root, target)) throw new Error(`codemod: path is outside the workspace: ${target.displayPath}`)
    if (await ctx.fs.stat(target, exec.signal) === undefined) throw new Error(`codemod: path does not exist: ${target.displayPath}`)
    searchPaths.push(ctx.fs.processPath(target))
  }
  const listing = await runBinary(ctx, exec, [
    await resolveRgPath(), '--no-config', '--files', '--color', 'never',
    ...globs.flatMap(glob => ['--glob', glob]),
    '--', ...searchPaths,
  ], rootPath, settings)
  const files = [...new Set(listing.split('\n').filter(line => line.length > 0).map(line => resolve(rootPath, line)))].sort()
  if (files.length > settings.maxFiles) {
    throw new Error(`codemod: the paths and globs select ${String(files.length)} files, over the ${String(settings.maxFiles)}-file limit; narrow them`)
  }

  const originals = new Map<string, Original | null>()
  const current = new Map<string, Uint8Array>()
  const counts = new Map<string, number>()
  const notText = new Set<string>()
  const original = async (file: string): Promise<Original | null> => {
    const known = originals.get(file)
    if (known !== undefined) return known
    const target = await ctx.fs.resolve(file, { cwd: rootPath, signal: exec.signal })
    const info = await ctx.fs.stat(target, exec.signal)
    let entry: Original | null = null
    if (info?.type === 'file' && ctx.fs.contains(root, target) && (info.size ?? 0) <= settings.maxFileBytes) {
      const before = await ctx.fs.readBytes(target, exec.signal, settings.maxFileBytes)
      entry = { target, path: relativeTo(rootPath, file), version: info.version, before }
    }
    originals.set(file, entry)
    return entry
  }
  const bytesOf = async (file: string): Promise<Uint8Array | undefined> => current.get(file) ?? (await original(file))?.before
  const record = (stats: StepStats, file: string, before: Uint8Array, after: Uint8Array, changes: number): void => {
    if (equalBytes(before, after)) return
    current.set(file, after)
    counts.set(file, (counts.get(file) ?? 0) + changes)
    stats.changes += changes
    stats.files += 1
    if (current.size > settings.maxChangedFiles) {
      throw new Error(`codemod: the steps change more than ${count(settings.maxChangedFiles, 'file')}; narrow the paths, the globs, or the steps`)
    }
  }

  const mirror = { dir: undefined as string | undefined, back: new Map<string, string>() }
  const stats: StepStats[] = []
  try {
    for (const step of steps) {
      const stepStats = { changes: 0, files: 0 }
      stats.push(stepStats)
      if (step.kind === 'regex') await regexStep(step, files, bytesOf, record, stepStats, notText, settings, exec.signal)
      else await astStep(ctx, exec, step, files, rootPath, mirror, current, bytesOf, record, stepStats, settings)
    }
  } finally {
    if (mirror.dir !== undefined) await rm(mirror.dir, { recursive: true, force: true })
  }

  const changed: PlannedRewrite[] = []
  for (const file of [...current.keys()].sort()) {
    const after = current.get(file) as Uint8Array
    const entry = originals.get(file) as Original
    if (equalBytes(entry.before, after)) continue
    changed.push({
      target: entry.target, path: entry.path, version: entry.version, before: entry.before, after, rewrites: counts.get(file) as number,
    })
  }
  const tooLarge = [...originals.values()].filter(entry => entry === null).length
  return { searched: files.length, stats, changed, tooLarge, notText: notText.size }
}

/**
 * A workspace-relative POSIX path.
 * @param rootPath - the workspace root.
 * @param file - a path under it.
 * @returns the path relative to the root, or the normalized input when it is outside.
 */
export function relativeTo(rootPath: string, file: string): string {
  const normalized = file.replaceAll('\\', '/')
  const prefix = `${rootPath.replaceAll('\\', '/').replace(/\/$/, '')}/`
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
}

type BytesOf = (file: string) => Promise<Uint8Array | undefined>
type Record_ = (stats: StepStats, file: string, before: Uint8Array, after: Uint8Array, changes: number) => void

/** Run one regex step over every text file, in worker chunks. */
async function regexStep(
  step: RegexStep,
  files: readonly string[],
  bytesOf: BytesOf,
  record: Record_,
  stats: StepStats,
  notText: Set<string>,
  settings: Settings,
  signal: AbortSignal,
): Promise<void> {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const encoder = new TextEncoder()
  const before = new Map<string, Uint8Array>()
  const chunkChars = settings.maxFileBytes * 32
  let chunk: RegexInput[] = []
  const chunks: RegexInput[][] = [chunk]
  let size = 0
  for (const file of files) {
    const bytes = await bytesOf(file)
    if (bytes === undefined) continue
    let text: string
    try {
      text = decoder.decode(bytes)
    } catch {
      notText.add(file)
      continue
    }
    if (text.includes('\0')) {
      notText.add(file)
      continue
    }
    if (size + text.length > chunkChars) {
      chunk = []
      chunks.push(chunk)
      size = 0
    }
    chunk.push({ key: file, text })
    size += text.length
    before.set(file, bytes)
  }
  for (const inputs of chunks) {
    if (inputs.length === 0) continue
    for (const output of await runRegexStep(step, inputs, settings.regexTimeoutMs, signal)) {
      record(stats, output.key, before.get(output.key) as Uint8Array, encoder.encode(output.text), output.count)
    }
  }
}

/** Run one ast-grep step: files already changed by an earlier step are read from a temporary copy. */
async function astStep(
  ctx: Context,
  exec: ToolExecution,
  step: AstStep,
  files: readonly string[],
  rootPath: string,
  mirror: { dir: string | undefined; back: Map<string, string> },
  current: ReadonlyMap<string, Uint8Array>,
  bytesOf: BytesOf,
  record: Record_,
  stats: StepStats,
  settings: Settings,
): Promise<void> {
  const inputs: string[] = []
  for (const file of files) {
    const changed = current.get(file)
    if (changed === undefined) {
      inputs.push(file)
      continue
    }
    mirror.dir ??= await mkdtemp(join(tmpdir(), 'ta-codemod-'))
    const copy = join(mirror.dir, relativeTo(rootPath, file))
    await mkdir(dirname(copy), { recursive: true })
    await writeFile(copy, changed)
    mirror.back.set(resolve(copy), file)
    inputs.push(copy)
  }
  const executable = await resolveAstGrepPath()
  for (let start = 0; start < inputs.length; start += AST_CHUNK) {
    const stdout = await runBinary(ctx, exec, [
      executable, 'run', '--pattern', step.pattern, '--rewrite', step.rewrite, '--lang', step.lang,
      '--json=stream', '--color', 'never', ...inputs.slice(start, start + AST_CHUNK),
    ], rootPath, settings)
    for (const [reported, group] of groupRewritesByFile(parseAstRewriteStream(stdout, rootPath))) {
      const absolute = resolve(rootPath, reported)
      const file = mirror.back.get(absolute) ?? absolute
      const bytes = await bytesOf(file)
      if (bytes === undefined) continue
      const decoder = new TextDecoder()
      for (const rewrite of group) {
        if (decoder.decode(bytes.subarray(rewrite.startByte, rewrite.endByte)) !== rewrite.text) {
          throw new Error(`codemod: ${relativeTo(rootPath, file)} changed while the codemod was planned; run it again`)
        }
      }
      record(stats, file, bytes, applyRewrites(bytes, group), group.length)
    }
  }
}

/** Plural helper. */
function count(value: number, word: string, plural = `${word}s`): string {
  return `${String(value)} ${value === 1 ? word : plural}`
}

/**
 * Write the model-facing text of a plan.
 * @param plan - what planning found.
 * @param steps - the steps, for their descriptions.
 * @param mode - whether the plan was applied or only previewed.
 * @param id - the preview id, on a preview.
 * @param diff - the bounded diff, on a preview.
 * @returns the result text.
 */
export function formatPlan(
  plan: Pick<Plan, 'searched' | 'stats' | 'tooLarge' | 'notText'> & { changed: ReadonlyArray<Pick<PlannedRewrite, 'path' | 'rewrites' | 'before' | 'after'>> },
  steps: readonly CodemodStep[],
  mode: 'preview' | 'apply',
  id?: string,
  diff?: string,
): string {
  const lines: string[] = []
  const stepWord = steps.length === 1 ? 'the step' : `the ${String(steps.length)} steps`
  if (plan.changed.length === 0) {
    lines.push(`codemod: ${stepWord} changed nothing in ${count(plan.searched, 'searched file')}; nothing was written.`)
  } else if (mode === 'apply') {
    lines.push(`codemod applied: ${stepWord} changed ${count(plan.changed.length, 'file')}.`)
  } else {
    lines.push(`codemod preview: ${stepWord} would change ${String(plan.changed.length)} of ${count(plan.searched, 'searched file')}. Nothing was written.`)
  }
  lines.push('', 'Steps:')
  for (const [index, step] of steps.entries()) {
    const stats = plan.stats[index] as StepStats
    lines.push(`${String(index + 1)}. ${describeStep(step)}: ${count(stats.changes, 'change')} in ${count(stats.files, 'file')}`)
  }
  if (plan.changed.length > 0) {
    lines.push('', 'Files:')
    for (const file of plan.changed.slice(0, LISTED_FILES)) {
      const delta = lineDelta(file.before, file.after)
      lines.push(`- ${file.path}: ${count(file.rewrites, 'change')}, ${delta >= 0 ? '+' : '-'}${count(Math.abs(delta), 'line')}`)
    }
    if (plan.changed.length > LISTED_FILES) lines.push(`- … and ${count(plan.changed.length - LISTED_FILES, 'more file')}`)
  }
  const skipped = [
    plan.tooLarge > 0 ? `${count(plan.tooLarge, 'file')} over the size limit` : '',
    plan.notText > 0 ? `${count(plan.notText, 'file')} that ${plan.notText === 1 ? 'is' : 'are'} not UTF-8 text (regex steps only)` : '',
  ].filter(part => part.length > 0)
  if (skipped.length > 0) lines.push('', `Skipped: ${skipped.join('; ')}.`)
  if (diff !== undefined) lines.push('', diff)
  if (id !== undefined) {
    lines.push('', `To apply exactly this change, call codemod again with the same steps, paths, and globs, and apply: "${id}".`)
  }
  return lines.join('\n')
}

/**
 * Run one codemod call.
 * @param ctx - the plugin context.
 * @param exec - the tool execution.
 * @param args - the model's arguments.
 * @param settings - the resolved configuration.
 * @returns the result value.
 */
export async function runCodemod(ctx: Context, exec: ToolExecution, args: CodemodArgs, settings: Settings): Promise<CodemodValue> {
  const steps = parseSteps(args.steps)
  const { paths, globs } = validateArgs(args)
  const plan = await planCodemod(ctx, exec, steps, paths, globs, settings)
  if (plan.changed.length === 0) {
    return { mode: 'preview', changedFiles: 0, text: formatPlan(plan, steps, 'preview') }
  }
  const id = previewId({ steps, paths, globs, files: plan.changed })
  const applying = args.apply === id
  await publishValidatedRewrites(ctx, exec, plan.changed, !applying)
  if (applying) return { mode: 'apply', changedFiles: plan.changed.length, text: formatPlan(plan, steps, 'apply') }
  const decoder = new TextDecoder()
  const diff = boundedPatch(plan.changed.map(entry => ({
    path: entry.path,
    before: decoder.decode(entry.before),
    after: decoder.decode(entry.after),
  })), settings.diffLines)
  const text = formatPlan(plan, steps, 'preview', id, diff)
  const stale = args.apply === undefined
    ? ''
    : `The files or the arguments changed since preview "${args.apply}", so nothing was applied. This is the new preview.\n\n`
  return { mode: 'preview', previewId: id, changedFiles: plan.changed.length, text: stale + text }
}

const SECTION = `## codemod\n${[
  'Use codemod for one change across many files: a sequence of steps, each an ast-grep `pattern` with a `rewrite` and a `lang`, or a JavaScript regex `find` with a `replace`, run in order over the files under `paths` (filtered by `globs`, and skipping files git ignores).',
  'A call without `apply` only previews: it returns the diff and a preview id, and writes nothing. Read the diff, then call again with the same arguments and `apply` set to that id;',
  'every file then changes together or none does, and if any file changed since the preview you get a new preview instead.',
  'For one pattern in a few files, ast_replace or patch is enough.',
].join(' ')}`

/**
 * Register `codemod` and its guidance.
 * @param ctx - the plugin context.
 * @param config - the plugin configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Settings

  ctx.systemPrompt.section({
    name: 'tool:codemod',
    order: ctx.systemPrompt.getSectionOrder('TOOL_CODEMOD'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'codemod',
    description: 'Preview, then apply, a sequence of ast-grep and regex rewrites across the files under some paths. Without apply it only returns the diff and a preview id; with apply set to that id it writes every file or none.',
    parameters: {
      steps: {
        type: 'array',
        required: true,
        description: 'The rewrites, run in order, each on the result of the one before. Give each step either pattern, rewrite, and lang, or find and replace.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            pattern: { type: 'string', description: 'ast-grep pattern with optional metavariables, for example fetch($URL).' },
            rewrite: { type: 'string', description: 'Replacement template reusing the metavariables, for example request($URL).' },
            lang: { type: 'string', description: 'Language grammar for an ast-grep step, for example ts, tsx, javascript, python, rust, go. Files of other languages are left alone.' },
            find: { type: 'string', description: 'JavaScript regular expression for a text step.' },
            replace: { type: 'string', description: 'Replacement for find; $1, $<name>, and $& work as in String.replace.' },
            flags: { type: 'string', description: 'Extra regex flags out of i, m, s, and u; g is always on.' },
          },
        },
      },
      paths: { type: 'array', required: true, items: { type: 'string' }, description: 'Workspace-relative files or folders to rewrite.' },
      globs: { type: 'array', items: { type: 'string' }, description: 'Optional ripgrep globs that filter the files, for example *.ts or !**/*.test.ts.' },
      apply: { type: 'string', description: 'The preview id from an earlier codemod call with the same arguments. Leave out to preview.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', required: true, enum: ['preview', 'apply'] },
          previewId: { type: 'string' },
          changedFiles: { type: 'number', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs: settings.timeoutMs,
    async execute(args: CodemodArgs, exec) {
      return await runCodemod(ctx, exec, args, settings)
    },
    presentCall(args: CodemodArgs): GenericCallView {
      return {
        card: 'generic',
        kind: 'edit',
        title: `${args.apply === undefined ? 'Preview codemod' : 'Codemod'}: ${count((args.steps as unknown[]).length, 'step')}`,
        locations: args.paths.map(path => ({ path })),
      }
    },
  }))
}
