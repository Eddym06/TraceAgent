/**
 * Post-edit diagnostics guard. It remembers which files the file-editing tools touched during a
 * turn and, when the model is about to stop, checks them for errors the edits introduced: syntax
 * errors found by in-process parsers, imports that no longer resolve, exports the edit removed while
 * other files in the package still import them, and type errors from the mounted language server.
 * New errors return to the model as one logged steer message, so it fixes them in the same turn
 * instead of leaving a broken file for the next one. Configuration and limits live in the package
 * README.
 * @module @eddym06/traceagent-edit-diagnostics
 */

import { tmpdir } from 'node:os'
import { basename, extname } from 'node:path'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent } from '@eddym06/traceagent-agent'
import { currentFsMutationActor, runWithFsMutationActor } from '@eddym06/traceagent-fs'
import type { FsMutationKind, FsTarget } from '@eddym06/traceagent-fs'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { LspDiagnostic } from '@eddym06/traceagent-lsp'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessSpawnSpec } from '@eddym06/traceagent-subprocess'
import type { PostToolDecision, ToolExecution } from '@eddym06/traceagent-tools'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { changedLines, collectPaths, formatReport, inRegion } from './check.ts'
import {
  analyzeModule,
  exportChanges,
  findImporters,
  listScripts,
  localNamesUsedBy,
  packageRoot,
  staleUses,
  unresolvedImports,
} from './graph.ts'
import type { FsPort, Importer, ScanLimits } from './graph.ts'
import { loadTypescript, syntaxIssues } from './parsers.ts'
import type { Issue, ParserTools, Runner } from './types.ts'

export { changedLines, collectPaths, formatReport } from './check.ts'
export { analyzeModule, exportChanges, findImporters, resolveRelative, staleUses } from './graph.ts'
export { cssIssues, syntaxIssues } from './parsers.ts'
export type { Issue } from './types.ts'

export const name = 'edit-diagnostics'
export const inject = ['tools', 'fs']

/** Plugin configuration; every limit is validated at load. */
export interface Config {
  /** Tools whose `file_path` (or `edits[].file_path`) arguments name files to check. */
  tools?: string[]
  /** Most files checked per turn; extra files are skipped. */
  maxFiles?: number
  /** Most diagnostics quoted in one steer message. */
  maxDiagnostics?: number
  /** Largest file read for checking, in bytes; a bigger file is skipped. */
  maxFileBytes?: number
  /** Total time the language-server queries of one check may take, in milliseconds. */
  lspBudgetMs?: number
  /** Most consecutive steers one agent receives before it may stop with errors unresolved. */
  maxContinuations?: number
  /** Check the files that import an edited module, and the edited module's own imports. */
  crossFile?: boolean
  /** Most importing files whose language-server diagnostics are read per edited module. */
  maxImporters?: number
  /** Most script files listed when looking for the importers of an edited module. */
  maxScanFiles?: number
  /** Total time the importer search of one check may take, in milliseconds. */
  scanBudgetMs?: number
  /** Also check the files of each watched call right after it returns, and attach new errors to its result. */
  afterEachEdit?: boolean
  /** Total time the check after one call may take, in milliseconds. */
  afterEditBudgetMs?: number
}

export const Config: z<Config> = z.object({
  tools: z.array(z.string()).default([
    'edit', 'write', 'replace_lines', 'multi_file_edit', 'patch', 'ast_replace', 'codemod', 'lsp_rename', 'lsp_code_action',
  ]),
  maxFiles: z.number().default(8),
  maxDiagnostics: z.number().default(10),
  maxFileBytes: z.number().default(1_000_000),
  lspBudgetMs: z.number().default(4000),
  maxContinuations: z.number().default(2),
  crossFile: z.boolean().default(true),
  maxImporters: z.number().default(6),
  maxScanFiles: z.number().default(2000),
  scanBudgetMs: z.number().default(1500),
  afterEachEdit: z.boolean().default(true),
  afterEditBudgetMs: z.number().default(3000),
})

/** Lines around an edit within which a first-seen language-server error counts as caused by it. */
const REGION_MARGIN = 3
const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
const RUN_OUTPUT_BYTES = 64_000
/** First line of the report attached to a call's result. */
const AFTER_EDIT_HEADING = 'This edit introduced errors that were not in these files before. Fix them before you continue:'

/** Whether a call only plans its change and rolls it back. */
function isPreview(name: string, args: unknown): boolean {
  if (typeof args !== 'object' || args === null) return false
  const record = args as { preview?: unknown; apply?: unknown }
  return record.preview === true || (name === 'codemod' && record.apply === undefined)
}

/** State of one file touched during the current turn. */
interface Touched {
  /** Workspace root the file is checked and queried under. */
  readonly root: string
  /** Text before the first edit of the turn; empty for a file that did not exist. */
  readonly before: string
}

/** Per-session bookkeeping. */
interface SessionState {
  readonly touched: Map<string, Touched>
  /** Error fingerprints the language server reported for a file at its last check. */
  readonly reported: Map<string, Set<string>>
  /** Error fingerprints the language server reported for a file at its last check after a call. */
  readonly shown: Map<string, Set<string>>
  continuations: number
}

/** The files one watched call is changing, with their text from just before the call changed them. */
interface CallFiles {
  readonly root: string
  readonly state: SessionState
  readonly before: Map<string, string>
}

/** Memoized work shared by the files of one check. */
interface CheckCache {
  readonly texts: Map<string, Promise<string | undefined>>
  readonly scans: Map<string, Promise<string[]>>
  readonly deadline: number
}

function positiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) throw new Error(`edit-diagnostics: \`${label}\` must be a positive integer`)
}

function fingerprint(diagnostic: LspDiagnostic): string {
  return `${diagnostic.code ?? ''}|${diagnostic.message}`
}

/**
 * The errors to show for a file: at its first check only those near the lines that changed, later
 * only those that were not there at its last check. Records this check's errors for the next one.
 * @param path - the file the errors are in.
 * @param diagnostics - the language server's errors for the file now.
 * @param seen - error fingerprints per file at its last check; updated for this one.
 * @param before - the file's text before the change.
 * @param after - the file's text now.
 * @returns the errors as issues with 1-based positions.
 */
function freshIssues(
  path: string,
  diagnostics: readonly LspDiagnostic[],
  seen: Map<string, Set<string>>,
  before: string,
  after: string,
): Issue[] {
  const previous = seen.get(path)
  seen.set(path, new Set(diagnostics.map(fingerprint)))
  const region = changedLines(before, after)
  return diagnostics
    .filter(diagnostic => previous === undefined
      ? inRegion(region, diagnostic.range.start.line + 1, REGION_MARGIN)
      : !previous.has(fingerprint(diagnostic)))
    .map(diagnostic => ({
      path,
      line: diagnostic.range.start.line + 1,
      column: diagnostic.range.start.character + 1,
      message: `${diagnostic.message}${diagnostic.code === undefined ? '' : ` (${diagnostic.code})`}`,
    }))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/**
 * Register the guard.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = Config(config) as Required<Config>
  for (const key of ['maxFiles', 'maxDiagnostics', 'maxFileBytes', 'lspBudgetMs', 'maxContinuations', 'maxImporters', 'maxScanFiles', 'scanBudgetMs', 'afterEditBudgetMs'] as const) {
    positiveInteger(settings[key], key)
  }
  const watched = new Set(settings.tools)
  const sessions = new Map<string, SessionState>()
  const stateOf = (id: string): SessionState => {
    let state = sessions.get(id)
    if (state === undefined) {
      state = { touched: new Map(), reported: new Map(), shown: new Map(), continuations: 0 }
      sessions.set(id, state)
    }
    return state
  }

  async function sessionRoot(exec: ToolExecution): Promise<string> {
    const cwd = exec.agent?.session.header.cwd
    const id = exec.agent?.session.id
    const isolated = id === undefined ? undefined : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), id, cwd)
    return ctx.fs.processPath(await ctx.fs.resolve(isolated ?? (cwd === undefined || cwd.length === 0 ? '.' : cwd), { signal: exec.signal }))
  }

  async function readText(path: string, signal: AbortSignal): Promise<string | undefined> {
    const target = await ctx.fs.resolve(path, { signal })
    const info = await ctx.fs.stat(target, signal)
    if (info?.type !== 'file') return undefined
    const bytes = await ctx.fs.readBytes(target, signal, settings.maxFileBytes + 1)
    return bytes.byteLength > settings.maxFileBytes ? undefined : new TextDecoder().decode(bytes)
  }

  function fsPort(signal: AbortSignal, cache: CheckCache): FsPort {
    return {
      async list(directory) {
        const entries = await ctx.fs.listDir(await ctx.fs.resolve(directory, { signal }), signal)
        return entries.map(entry => ({
          name: entry.name,
          type: entry.type,
          path: ctx.fs.processPath(entry.target),
          ...entry.size === undefined ? {} : { size: entry.size },
        }))
      },
      read(path) {
        let pending = cache.texts.get(path)
        if (pending === undefined) {
          // A file that vanished or cannot be read contributes nothing to the cross-file checks.
          pending = readText(path, signal).catch(() => undefined)
          cache.texts.set(path, pending)
        }
        return pending
      },
      async isFile(path) {
        try {
          return (await ctx.fs.stat(await ctx.fs.resolve(path, { signal }), signal))?.type === 'file'
        } catch {
          // A path outside what the file system seam allows does not resolve, so it is not a file.
          return false
        }
      },
    }
  }

  function runner(signal: AbortSignal): Runner | undefined {
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined) return undefined
    return async (argv, timeoutMs) => {
      const controller = new AbortController()
      const timer = setTimeout(() => { controller.abort() }, timeoutMs)
      const onAbort = (): void => { controller.abort() }
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        const spec: SubprocessSpawnSpec = {
          argv,
          cwd: tmpdir(),
          stdio: { stdin: 'ignore', stdout: { maxBytes: RUN_OUTPUT_BYTES }, stderr: { maxBytes: RUN_OUTPUT_BYTES } },
          graceMs: 1000,
          ...hostBinaryContainment(),
          signal: controller.signal,
        }
        const handle = subprocess.spawn(spec)
        const outcome = await handle.done
        return {
          exitCode: outcome.exitCode,
          stdout: handle.collected.stdout?.readFrom(0).text ?? '',
          stderr: handle.collected.stderr?.readFrom(0).text ?? '',
        }
      } catch {
        // The executable is not installed or was stopped by the time limit: the language is not checked.
        return undefined
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
      }
    }
  }

  /** The calls in flight whose files are tracked, keyed by the execution that is also their mutation actor. */
  const calls = new WeakMap<object, CallFiles>()

  /** Read a file for the check after a call; a file that cannot be read is reported as missing. */
  async function readForCall(path: string, signal: AbortSignal): Promise<string | undefined> {
    try {
      return await readText(path, signal)
    } catch (error: unknown) {
      ctx.logger.warn(`edit-diagnostics: ${path} not read: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  /** Remember a file's text before a call changes it, for the turn and for the call. */
  async function remember(call: CallFiles, path: string, signal: AbortSignal): Promise<void> {
    if (call.before.has(path) || call.before.size >= settings.maxFiles) return
    const text = await readForCall(path, signal) ?? ''
    call.before.set(path, text)
    if (!call.state.touched.has(path) && call.state.touched.size < settings.maxFiles) {
      call.state.touched.set(path, { root: call.root, before: text })
    }
  }

  // Snapshot each file before its first edit of the turn, so the end-of-turn check can tell
  // the errors the edit introduced from the ones the file already had.
  ctx.on('tools/pre-execute', async (exec, next) => {
    const id = exec.agent?.session.id
    if (id !== undefined && watched.has(exec.name) && !isPreview(exec.name, exec.arguments)) {
      const state = stateOf(String(id))
      try {
        const root = await sessionRoot(exec)
        const call: CallFiles = { root, state, before: new Map() }
        calls.set(exec, call)
        for (const requested of collectPaths(exec.arguments)) {
          const target = await ctx.fs.resolve(requested, { cwd: root, signal: exec.signal })
          await remember(call, ctx.fs.processPath(target), exec.signal)
        }
      } catch (error: unknown) {
        ctx.logger.warn(`edit-diagnostics: snapshot skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return next()
  })

  // Name the call as the actor of its writes, so a tool whose arguments do not name the files it
  // changes (a directory given to `ast_replace`) is still checked. A wrapper that already set an
  // actor keeps it.
  ctx.on('tools/execute', (exec, next) => {
    if (!calls.has(exec) || currentFsMutationActor() !== undefined) return next()
    return runWithFsMutationActor(exec, () => next())
  })

  ctx.on('fs/before-mutate', async (target: FsTarget, kind: FsMutationKind, actor: object | undefined) => {
    const call = actor === undefined ? undefined : calls.get(actor)
    if (call === undefined || kind === 'remove') return
    await remember(call, ctx.fs.processPath(target), (actor as ToolExecution).signal)
  })

  async function queryErrors(path: string, root: string, signal: AbortSignal): Promise<readonly LspDiagnostic[] | undefined> {
    const lsp = ctx.get('lsp')
    if (lsp === undefined) return undefined
    try {
      const result = await lsp.query({ operation: 'getDiagnostics', filePath: path, workspaceRoot: root }, signal)
      return result.kind === 'diagnostics' ? result.diagnostics.filter(diagnostic => diagnostic.severity === 'error') : undefined
    } catch {
      // No language server handles this file, or it timed out or failed: this check is
      // advisory, so the file simply gets no semantic diagnostics.
      return undefined
    }
  }

  async function semanticIssues(state: SessionState, path: string, touched: Touched, after: string, signal: AbortSignal): Promise<Issue[]> {
    const diagnostics = await queryErrors(path, touched.root, signal)
    if (diagnostics === undefined) return []
    return freshIssues(path, diagnostics, state.reported, touched.before, after)
  }

  function limits(cache: CheckCache): ScanLimits {
    return { maxFiles: settings.maxScanFiles, budgetMs: Math.max(0, cache.deadline - Date.now()), maxFileBytes: settings.maxFileBytes }
  }

  /** Errors an edit caused in other files, and in the edited file's own imports. */
  async function crossFileIssues(
    path: string,
    touched: Touched,
    after: string,
    port: FsPort,
    cache: CheckCache,
    signal: AbortSignal,
  ): Promise<Issue[]> {
    if (!settings.crossFile || !SCRIPT_EXTENSIONS.has(extname(path).toLowerCase())) return []
    const ts = await loadTypescript()
    const before = analyzeModule(ts, path, touched.before)
    const next = analyzeModule(ts, path, after)
    const issues = await unresolvedImports(path, before, next, port.isFile)
    const { removed, changed } = exportChanges(before, next)
    if (removed.length === 0 && changed.length === 0) return issues
    const root = await packageRoot(path, touched.root, port.isFile)
    let scan = cache.scans.get(root)
    if (scan === undefined) {
      scan = listScripts(port, root, limits(cache))
      cache.scans.set(root, scan)
    }
    const importers = await findImporters(ts, port, await scan, path, limits(cache))
    issues.push(...staleUses(importers, removed))
    if (changed.length > 0) issues.push(...await importerTypeErrors(importers, changed, path, touched.root, signal))
    return issues
  }

  /** Language-server errors in importers, on the lines that use an export whose signature changed. */
  async function importerTypeErrors(
    importers: readonly Importer[],
    changed: readonly string[],
    path: string,
    root: string,
    signal: AbortSignal,
  ): Promise<Issue[]> {
    const affected = importers
      .map(importer => ({ importer, names: localNamesUsedBy(importer, changed) }))
      .filter(entry => entry.names.length > 0)
      .slice(0, settings.maxImporters)
    const found = await Promise.all(affected.map(async ({ importer, names }): Promise<Issue[]> => {
      const diagnostics = await queryErrors(importer.path, root, signal)
      if (diagnostics === undefined) return []
      const uses = new RegExp(`\\b(${names.map(escapeRegExp).join('|')})\\b`)
      const lines = importer.text.split('\n')
      return diagnostics
        .filter(diagnostic => uses.test(lines[diagnostic.range.start.line] ?? ''))
        .map(diagnostic => ({
          path: importer.path,
          line: diagnostic.range.start.line + 1,
          column: diagnostic.range.start.character + 1,
          message: `${diagnostic.message}${diagnostic.code === undefined ? '' : ` (${diagnostic.code})`} — ${basename(path)} changed an export used here`,
        }))
    }))
    return found.flat()
  }

  async function check(state: SessionState, signal: AbortSignal): Promise<Issue[]> {
    const files = [...state.touched.entries()]
    state.touched.clear()
    const budget = AbortSignal.any([signal, AbortSignal.timeout(settings.lspBudgetMs)])
    const cache: CheckCache = { texts: new Map(), scans: new Map(), deadline: Date.now() + settings.scanBudgetMs }
    const port = fsPort(signal, cache)
    const run = runner(signal)
    const tools: ParserTools = run === undefined ? {} : { run }
    const perFile = await Promise.all(files.map(async ([path, touched]): Promise<Issue[]> => {
      let after: string | undefined
      try {
        after = await readText(path, signal)
      } catch (error: unknown) {
        ctx.logger.warn(`edit-diagnostics: ${path} skipped: ${error instanceof Error ? error.message : String(error)}`)
        return []
      }
      if (after === undefined) return []
      const known = new Set((await syntaxIssues(path, touched.before, tools)).map(issue => issue.message))
      const syntax = (await syntaxIssues(path, after, tools)).filter(issue => !known.has(issue.message))
      if (syntax.length > 0) return syntax
      try {
        const [semantic, crossFile] = await Promise.all([
          semanticIssues(state, path, touched, after, budget),
          crossFileIssues(path, touched, after, port, cache, budget),
        ])
        return [...semantic, ...crossFile]
      } catch (error: unknown) {
        ctx.logger.warn(`edit-diagnostics: ${path} cross-file check skipped: ${error instanceof Error ? error.message : String(error)}`)
        return []
      }
    }))
    const seen = new Set<string>()
    return perFile.flat().filter((issue) => {
      const key = `${issue.path}:${String(issue.line)}:${issue.message}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  /** Errors one call introduced in the files it changed: syntax first, then the language server's. */
  async function callIssues(call: CallFiles, signal: AbortSignal): Promise<Issue[]> {
    const run = runner(signal)
    const tools: ParserTools = run === undefined ? {} : { run }
    const perFile = await Promise.all([...call.before.entries()].map(async ([path, before]): Promise<Issue[]> => {
      const after = await readForCall(path, signal)
      // A file the call left as it was (a rolled-back write) has nothing new to report.
      if (after === undefined || after === before) return []
      const known = new Set((await syntaxIssues(path, before, tools)).map(issue => issue.message))
      const syntax = (await syntaxIssues(path, after, tools)).filter(issue => !known.has(issue.message))
      if (syntax.length > 0) return syntax
      const diagnostics = await queryErrors(path, call.root, signal)
      if (diagnostics === undefined) return []
      return freshIssues(path, diagnostics, call.state.shown, before, after)
    }))
    return perFile.flat()
  }

  // Check the files a call changed as soon as it returns, so the model sees an error it just made
  // before its next edit builds on it. The end-of-turn check still runs over every touched file.
  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const call = calls.get(exec)
    calls.delete(exec)
    const downstream = await next()
    if (!settings.afterEachEdit || call === undefined || call.before.size === 0) return downstream
    if (result.isError || downstream.kind === 'block' || exec.parent !== undefined || exec.signal.aborted) return downstream
    const budget = AbortSignal.any([exec.signal, AbortSignal.timeout(settings.afterEditBudgetMs)])
    // Reads, parsers, and language-server queries each contain their own failures, so the check
    // cannot turn a successful edit into a failed call.
    const issues = await callIssues(call, budget)
    if (issues.length === 0) return downstream
    const notice = createUserMessage({
      content: [{ type: 'text', text: formatReport(issues, settings.maxDiagnostics, AFTER_EDIT_HEADING) }],
      source: { kind: 'plugin', plugin: 'edit-diagnostics', form: 'notice', summary: `${String(issues.length)} new error${issues.length === 1 ? '' : 's'} after ${exec.name}` },
    })
    return { ...downstream, additionalContexts: [...downstream.additionalContexts ?? [], notice] }
  })

  ctx.on('agent/turn-stopping', async ({ agent, signal }: { agent: Agent; signal: AbortSignal }): Promise<void> => {
    const state = sessions.get(String(agent.session.id))
    if (state === undefined || state.touched.size === 0) {
      if (state !== undefined) state.continuations = 0
      return
    }
    const issues = await check(state, signal)
    if (issues.length === 0 || state.continuations >= settings.maxContinuations) {
      state.continuations = 0
      return
    }
    state.continuations += 1
    const report = formatReport(issues, settings.maxDiagnostics)
    agent.steer(createUserMessage({
      content: [{ type: 'text', text: report }],
      source: { kind: 'plugin', plugin: 'edit-diagnostics', form: 'notice', summary: `${String(issues.length)} new error${issues.length === 1 ? '' : 's'}` },
    }))
  })

  ctx.effect(() => () => { sessions.clear() })
}
