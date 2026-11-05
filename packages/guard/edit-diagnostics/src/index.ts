/**
 * Post-edit diagnostics guard. It remembers which files the file-editing tools touched during a
 * turn and, when the model is about to stop, checks them for errors the edits introduced: syntax
 * errors found by an in-process parser, and type errors from the mounted language server. New errors
 * return to the model as one logged steer message, so it fixes them in the same turn instead of
 * leaving a broken file for the next one. Configuration and limits live in the package README.
 * @module @eddym06/traceagent-edit-diagnostics
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent } from '@eddym06/traceagent-agent'
import type {} from '@eddym06/traceagent-fs'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { LspDiagnostic } from '@eddym06/traceagent-lsp'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { changedLines, collectPaths, formatReport, inRegion, syntaxIssues } from './check.ts'
import type { Issue } from './check.ts'

export { changedLines, collectPaths, formatReport, syntaxIssues } from './check.ts'
export type { Issue } from './check.ts'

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
}

export const Config: z<Config> = z.object({
  tools: z.array(z.string()).default(['edit', 'write', 'replace_lines', 'multi_file_edit']),
  maxFiles: z.number().default(8),
  maxDiagnostics: z.number().default(10),
  maxFileBytes: z.number().default(1_000_000),
  lspBudgetMs: z.number().default(4000),
  maxContinuations: z.number().default(2),
})

/** Lines around an edit within which a first-seen language-server error counts as caused by it. */
const REGION_MARGIN = 3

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
  continuations: number
}

function positiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) throw new Error(`edit-diagnostics: \`${label}\` must be a positive integer`)
}

function fingerprint(diagnostic: LspDiagnostic): string {
  return `${diagnostic.code ?? ''}|${diagnostic.message}`
}

/**
 * Register the guard.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = Config(config) as Required<Config>
  for (const key of ['maxFiles', 'maxDiagnostics', 'maxFileBytes', 'lspBudgetMs', 'maxContinuations'] as const) positiveInteger(settings[key], key)
  const watched = new Set(settings.tools)
  const sessions = new Map<string, SessionState>()
  const stateOf = (id: string): SessionState => {
    let state = sessions.get(id)
    if (state === undefined) {
      state = { touched: new Map(), reported: new Map(), continuations: 0 }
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

  // Snapshot each file before its first edit of the turn, so the end-of-turn check can tell
  // the errors the edit introduced from the ones the file already had.
  ctx.on('tools/pre-execute', async (exec, next) => {
    const id = exec.agent?.session.id
    if (id !== undefined && watched.has(exec.name)) {
      const state = stateOf(String(id))
      try {
        const root = await sessionRoot(exec)
        for (const requested of collectPaths(exec.arguments)) {
          const target = await ctx.fs.resolve(requested, { cwd: root, signal: exec.signal })
          const path = ctx.fs.processPath(target)
          if (state.touched.has(path) || state.touched.size >= settings.maxFiles) continue
          state.touched.set(path, { root, before: await readText(path, exec.signal) ?? '' })
        }
      } catch (error: unknown) {
        ctx.logger.warn(`edit-diagnostics: snapshot skipped: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return next()
  })

  async function semanticIssues(state: SessionState, path: string, touched: Touched, after: string, signal: AbortSignal): Promise<Issue[]> {
    const lsp = ctx.get('lsp')
    if (lsp === undefined) return []
    let diagnostics: readonly LspDiagnostic[]
    try {
      const result = await lsp.query({ operation: 'getDiagnostics', filePath: path, workspaceRoot: touched.root }, signal)
      if (result.kind !== 'diagnostics') return []
      diagnostics = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
    } catch {
      // No language server handles this file, or it timed out or failed: this check is
      // advisory, so the file simply gets no semantic diagnostics.
      return []
    }
    const previous = state.reported.get(path)
    state.reported.set(path, new Set(diagnostics.map(fingerprint)))
    const region = changedLines(touched.before, after)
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

  async function check(state: SessionState, signal: AbortSignal): Promise<Issue[]> {
    const files = [...state.touched.entries()]
    state.touched.clear()
    const budget = AbortSignal.any([signal, AbortSignal.timeout(settings.lspBudgetMs)])
    const perFile = await Promise.all(files.map(async ([path, touched]): Promise<Issue[]> => {
      let after: string | undefined
      try {
        after = await readText(path, signal)
      } catch (error: unknown) {
        ctx.logger.warn(`edit-diagnostics: ${path} skipped: ${error instanceof Error ? error.message : String(error)}`)
        return []
      }
      if (after === undefined) return []
      const known = new Set((await syntaxIssues(path, touched.before)).map(issue => issue.message))
      const syntax = (await syntaxIssues(path, after)).filter(issue => !known.has(issue.message))
      if (syntax.length > 0) return syntax
      return await semanticIssues(state, path, touched, after, budget)
    }))
    return perFile.flat()
  }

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
