/**
 * Advisory finish gate. When a turn is about to end after the agent or one of
 * its subagents changed files, it steers one more step if no check ran since the
 * last change or if the last run of a check failed, and it can suggest a review
 * of a large change that passed.
 * Configuration and semantics live in the package README.
 * @module @eddym06/traceagent-verify-before-finish
 */

import { basename, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent, PreStepDecision } from '@eddym06/traceagent-agent'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { ContentBlock, MessageSource } from '@eddym06/traceagent-llm'
// Type-only: also merges the `tools/*` events this gate listens to into the cordis `Events` map.
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
// Type-only: the optional `ctx.fs` service the gate reads project manifests through.
import type {} from '@eddym06/traceagent-fs'
// Type-only: the optional `ctx.jobs` service that knows how a background check ended.
import type { JobId } from '@eddym06/traceagent-jobs'

export const name = 'verify-before-finish'
export const inject = ['tools']

/**
 * Plugin config. Every pattern is a regular expression source tested
 * case-insensitively; an invalid expression, an empty `mutatingTools` or
 * `shellTools` list, or a non-integer count throws at plugin load, never a
 * silent fall-back.
 */
export interface Config {
  /** Tools whose successful calls change workspace files (default: the file-mutation tools). */
  mutatingTools?: string[]
  /** Shell tools whose `command` argument can run a verification (default `bash`, `pwsh`). */
  shellTools?: string[]
  /** Tools whose successful call is itself a verification run, such as the test runner (default `run_tests`; may be empty). */
  verificationTools?: string[]
  /** Shell commands matching any of these count as a verification run (default: common test, type-check, lint and build commands). */
  verificationPatterns?: string[]
  /**
   * Output of a verification command that shows failures although the command exited with 0 (default: the failure
   * lines of common tools). Tested line by line, and only when the command joins others with a pipe, a semicolon, or
   * a new line, because then the exit code may belong to another program.
   */
  failurePatterns?: string[]
  /** Browser tools whose result shows a page (default `browser_navigate`, `browser_observe`, `browser_screenshot`; may be empty). */
  browserTools?: string[]
  /** Page addresses that can show the project's own work (default: this computer and local files). */
  browserPages?: string[]
  /** Changed paths that looking at such a page verifies (default: markup, styles, and browser scripts). */
  browserPaths?: string[]
  /** Changed paths matching any of these need no verification (default: prose documents). */
  ignoredPaths?: string[]
  /**
   * Changed files from which a top-level agent is offered a review once its checks are settled; 0 (the default)
   * never offers one. The offer needs `reviewTool` to be visible to the agent.
   */
  reviewAfterFiles?: number
  /** Tool that starts the reviewer (default `subagent_review`). */
  reviewTool?: string
  /** Reminders of each kind, missing check and failed check, per user turn before the turn may end (default 1). */
  maxReminders?: number
  /** Changed paths named in the reminder before it summarizes the rest (default 5). */
  maxListedPaths?: number
  /** Deployment text appended to the reminder, for example the exact check commands of a repository. */
  hint?: string
  /**
   * Whether the reminder fires only in a workspace that shows a way to check (default true). When the workspace
   * root has none of the `checkMarkers`, there is nothing to ask the model to run, so the turn ends quietly.
   * Without a filesystem service or a session folder the gate cannot look and reminds as before.
   */
  onlyWithProjectChecks?: boolean
  /**
   * Files in the workspace root whose presence means the project can be checked (default: common manifests). A
   * `package.json` counts only when its `scripts` define a test, lint, type-check or build step.
   */
  checkMarkers?: string[]
}

const DEFAULT_MUTATING_TOOLS = ['write', 'edit', 'replace_lines', 'delete', 'multi_file_edit', 'patch', 'ast_replace', 'codemod', 'move_file', 'copy_file']

const DEFAULT_VERIFICATION_TOOLS = ['run_tests']

const DEFAULT_VERIFICATION_PATTERNS = [
  String.raw`\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|tests|check|lint|typecheck|type-check|build|verify|ci)\b`,
  String.raw`\b(npx|bunx|pnpm\s+exec|pnpm\s+dlx)\s+(vitest|jest|mocha|tsc|eslint|oxlint|biome|playwright)\b`,
  String.raw`\b(vitest|jest|mocha|pytest|tox|nox|tsc|eslint|oxlint|ruff|mypy|pyright|flake8|rubocop|phpunit)\b`,
  String.raw`\bnode\s+(\S+\s+)*--test\b`,
  String.raw`\bpython3?\s+-m\s+(pytest|unittest|mypy|ruff|pyright)\b`,
  // Syntax-only checks: cheap, and the only ones a loose script has.
  String.raw`\bnode\s+(\S+\s+)*--check\b`,
  String.raw`\bpython3?\s+-m\s+(py_compile|compileall)\b`,
  String.raw`\bcargo\s+(test|check|build|clippy|nextest)\b`,
  String.raw`\bgo\s+(test|vet|build)\b`,
  String.raw`\b(dotnet|mvn|gradle|gradlew)\s+(test|build|verify|check)\b`,
  String.raw`\bmake\s+(test|check|lint|build|ci|verify)\b`,
  String.raw`\bdeno\s+(test|check|lint)\b`,
]

const DEFAULT_FAILURE_PATTERNS = [
  // Vitest and Jest totals, then pytest's closing line.
  String.raw`^\s*(Test Files|Test Suites:|Tests:?)\s.*\b[1-9]\d* failed\b`,
  String.raw`^=+ .*\b[1-9]\d* (failed|errors?)\b.*=+$`,
  // node:test in both reporters, Go, and Cargo.
  String.raw`^(#|ℹ) fail [1-9]`,
  String.raw`^(--- FAIL:|FAIL\t)`,
  String.raw`^test result: FAILED`,
  // TypeScript, ESLint, and a failing package script.
  String.raw`\berror TS\d+:`,
  String.raw`✖ \d+ problems? \([1-9]\d* error`,
  String.raw`\bELIFECYCLE\b|^npm (ERR!|error) `,
]

const DEFAULT_BROWSER_TOOLS = ['browser_navigate', 'browser_observe', 'browser_screenshot']

const DEFAULT_BROWSER_PAGES = [
  String.raw`^https?://(localhost|[\w-]+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])(:\d+)?(/|$)`,
  String.raw`^file:`,
]

const DEFAULT_BROWSER_PATHS = [String.raw`\.(html?|css|scss|sass|less|m?jsx?|tsx|vue|svelte|astro|svg)$`]

const DEFAULT_IGNORED_PATHS = [String.raw`\.(md|mdx|markdown|txt|rst|adoc)$`]

const DEFAULT_CHECK_MARKERS = [
  'package.json', 'pyproject.toml', 'pytest.ini', 'tox.ini', 'noxfile.py', 'setup.cfg', 'Cargo.toml', 'go.mod',
  'Makefile', 'deno.json', 'deno.jsonc', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Gemfile',
]

/** The `package.json` scripts that count as a check. */
const CHECK_SCRIPT = /^(test|tests|lint|typecheck|type-check|check|build|verify|ci)(:|$)/i
/** The placeholder `npm init` writes as the test script; it checks nothing. */
const PLACEHOLDER_TEST = /no test specified/i

export const Config: z<Config> = z.object({
  mutatingTools: z.array(z.string()).default(DEFAULT_MUTATING_TOOLS),
  shellTools: z.array(z.string()).default(['bash', 'pwsh']),
  verificationTools: z.array(z.string()).default(DEFAULT_VERIFICATION_TOOLS),
  verificationPatterns: z.array(z.string()).default(DEFAULT_VERIFICATION_PATTERNS),
  failurePatterns: z.array(z.string()).default(DEFAULT_FAILURE_PATTERNS),
  browserTools: z.array(z.string()).default(DEFAULT_BROWSER_TOOLS),
  browserPages: z.array(z.string()).default(DEFAULT_BROWSER_PAGES),
  browserPaths: z.array(z.string()).default(DEFAULT_BROWSER_PATHS),
  ignoredPaths: z.array(z.string()).default(DEFAULT_IGNORED_PATHS),
  reviewAfterFiles: z.number().default(0),
  reviewTool: z.string().default('subagent_review'),
  maxReminders: z.number().default(1),
  maxListedPaths: z.number().default(5),
  hint: z.string().default(''),
  onlyWithProjectChecks: z.boolean().default(true),
  checkMarkers: z.array(z.string()).default(DEFAULT_CHECK_MARKERS),
})

/**
 * The `{kind:'plugin'}` source stamped on every reminder this gate injects; an
 * unlabeled context would render as a user prompt in derived history.
 */
const PLUGIN_SOURCE: MessageSource = { kind: 'plugin', plugin: 'verify-before-finish' }

/** A check still running as a background job. */
interface PendingCheck {
  readonly jobId: JobId
  readonly checks: readonly string[]
  /** The record's `changes` count when the check started: a later change makes its pass stale. */
  readonly changes: number
}

/** What one agent and its subagents changed since its last user message, and how the checks stand. */
interface TurnState {
  /** Every path changed this turn that needs verification. */
  paths: Set<string>
  /** The changed paths no check has covered since their last change. */
  unverified: Set<string>
  /** Checks whose last run failed. */
  failed: Set<string>
  /** Checks running in the background. */
  pending: PendingCheck[]
  /** How many changes were recorded. */
  changes: number
  /** Whether a subagent made some of the changes. */
  delegated: boolean
  /** Whether a reviewer was started or offered. */
  reviewed: boolean
  /** Reminders already delivered this turn, by kind. */
  reminders: { missing: number; failed: number }
}

/** How a check ended: it did not run, it passed, it failed, or it continues as a job. */
type CheckOutcome = 'not-run' | 'passed' | 'failed' | { readonly jobId: JobId }

/** The fields of a shell result the gate reads; the shell tools own the complete value. */
interface ShellValue {
  readonly kind?: string
  readonly jobId?: JobId
  readonly service?: boolean
  readonly exitCode?: number | null
  readonly aborted?: boolean
  readonly timedOut?: boolean
}

/** Longest check named in a reminder, in characters. */
const CHECK_LABEL_CHARS = 120

/** Placeholder for a mutation whose arguments name no path. */
const UNKNOWN_PATH = '(unknown path)'

/** Largest `package.json` read, in bytes; a larger one is read truncated and counts as defining checks. */
const MANIFEST_BYTES = 256 * 1024

/**
 * Whether a `package.json` defines at least one real check script.
 * @param text - the manifest's text.
 * @returns false for a manifest with no scripts, only non-check scripts, or only the `npm init` test placeholder;
 *   true when the text does not parse, because an unreadable manifest tells nothing.
 */
function packageDefinesChecks(text: string): boolean {
  let manifest: unknown
  try {
    manifest = JSON.parse(text)
  } catch {
    // Unparsable JSON: the manifest says nothing about checks, so the gate keeps reminding.
    return true
  }
  const scripts = (manifest as { scripts?: unknown } | null)?.scripts
  if (typeof scripts !== 'object' || scripts === null) return false
  return Object.entries(scripts).some(([name, command]) =>
    CHECK_SCRIPT.test(name) && !(typeof command === 'string' && PLACEHOLDER_TEST.test(command)))
}

/**
 * Compile every pattern, naming the config key and the pattern when one is invalid.
 * @param key - config key the patterns came from.
 * @param sources - regular expression sources.
 * @param flags - regular expression flags.
 * @returns case-insensitive expressions in source order.
 */
function compilePatterns(key: string, sources: string[], flags = 'i'): RegExp[] {
  return sources.map((source) => {
    try {
      return new RegExp(source, flags)
    } catch (error) {
      throw new Error(`verify-before-finish: invalid ${key} pattern ${JSON.stringify(source)}: ${(error as Error).message}`)
    }
  })
}

/**
 * Require a non-empty tool list.
 * @param key - config key being validated.
 * @param values - configured tool names.
 * @returns the names as a set.
 */
function toolSet(key: string, values: string[]): Set<string> {
  if (values.length === 0) throw new Error(`verify-before-finish: \`${key}\` must not be empty`)
  return new Set(values)
}

/**
 * Require an integer of at least 1.
 * @param key - config key being validated.
 * @param value - configured number.
 * @returns the number.
 */
function positiveInteger(key: string, value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`verify-before-finish: invalid ${key} ${value} — must be an integer >= 1`)
  }
  return value
}

/**
 * Read a string-valued property of an arguments object, when present. Only a call
 * that passed its tool's schema validation reaches this, so `args` is an object.
 */
function stringProperty(args: unknown, key: string): string | undefined {
  const value = (args as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : undefined
}

/**
 * The paths a successful mutating call changed, read from the argument shapes of
 * the file tools: `file_path`, `to` (the destination of `move_file` and `copy_file`), `edits[].file_path`,
 * `operations[].file_path` and `paths[]`.
 * @param args - parsed tool arguments.
 * @returns the named paths; empty when the arguments name none.
 */
function mutatedPaths(args: unknown): string[] {
  const single = stringProperty(args, 'file_path')
  if (single !== undefined) return [single]
  const destination = stringProperty(args, 'to')
  if (destination !== undefined) return [destination]
  const record = args as Record<string, unknown>
  const found: string[] = []
  for (const key of ['edits', 'operations']) {
    const list = record[key]
    if (!Array.isArray(list)) continue
    for (const edit of list) {
      const path = stringProperty(edit, 'file_path')
      if (path !== undefined) found.push(path)
    }
  }
  if (Array.isArray(record['paths'])) {
    for (const path of record['paths']) if (typeof path === 'string') found.push(path)
  }
  return found
}

/**
 * Whether a call only previews its change: `multi_file_edit`, `patch`, and `ast_replace` accept
 * `preview: true`, and `codemod` previews whenever it has no `apply` id.
 */
function isPreview(name: string, args: unknown): boolean {
  const record = args as Record<string, unknown>
  return record['preview'] === true || (name === 'codemod' && record['apply'] === undefined)
}

/** Concatenated text of a result's text blocks. */
function resultText(content: ContentBlock[]): string {
  return content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

/** The exit code a shell call reports in its value or, for a shell that keeps only text, in its closing marker. */
function exitCodeOf(value: ShellValue | undefined, text: string): number | undefined {
  if (typeof value?.exitCode === 'number') return value.exitCode
  const marker = /\[(?:exit code:|Command finished with exit code) (-?\d+)\]/.exec(text)
  return marker === null ? undefined : Number(marker[1])
}

/** Whether a command's exit code may belong to a program other than the check. */
function hidesExitCode(command: string): boolean {
  return /[|;\n]/.test(command)
}

/** A changed-path list cut to the configured length. */
function listed(paths: ReadonlySet<string>, limit: number): string {
  const shown = [...paths].slice(0, limit).join(', ')
  return paths.size > limit ? `${shown} and ${String(paths.size - limit)} more` : shown
}

/** Closing sentences every reminder shares. */
const REMINDER_END = ' Your last reply is already shown, so add only what the check changed instead of repeating it.'
  + ' If you offered next steps with propose_next_actions this turn, offer them again as your very last call after the checks: that offer is hidden once more work follows it.'

/**
 * Install the gate's listeners.
 * @param ctx - plugin context; listeners are scoped to it and disposed with it.
 * @param config - validated {@link Config}; every field is re-checked fail-loud here.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery's .default() guarantees the fields are set after validation.
  const mutatingTools = toolSet('mutatingTools', config.mutatingTools as string[])
  const shellTools = toolSet('shellTools', config.shellTools as string[])
  const verificationTools = new Set(config.verificationTools as string[])
  const verificationPatterns = compilePatterns('verificationPatterns', config.verificationPatterns as string[])
  const failurePatterns = compilePatterns('failurePatterns', config.failurePatterns as string[], 'im')
  const browserTools = new Set(config.browserTools as string[])
  const browserPages = compilePatterns('browserPages', config.browserPages as string[])
  const browserPaths = compilePatterns('browserPaths', config.browserPaths as string[])
  const ignoredPaths = compilePatterns('ignoredPaths', config.ignoredPaths as string[])
  const reviewAfterFiles = config.reviewAfterFiles as number
  if (!Number.isInteger(reviewAfterFiles) || reviewAfterFiles < 0) {
    throw new Error(`verify-before-finish: invalid reviewAfterFiles ${reviewAfterFiles} — must be an integer >= 0`)
  }
  const reviewTool = config.reviewTool as string
  const maxReminders = positiveInteger('maxReminders', config.maxReminders as number)
  const maxListedPaths = positiveInteger('maxListedPaths', config.maxListedPaths as number)
  const hint = (config.hint as string).trim()
  const onlyWithProjectChecks = config.onlyWithProjectChecks as boolean
  const checkMarkers = config.checkMarkers as string[]
  if (onlyWithProjectChecks && checkMarkers.length === 0) {
    throw new Error('verify-before-finish: `checkMarkers` must not be empty while `onlyWithProjectChecks` is on')
  }

  const states = new WeakMap<Agent, TurnState>()

  /**
   * Whether the agent's workspace shows a way to check. Unknown counts as yes, so the gate behaves as it did
   * before when it cannot look (no filesystem service, no session folder, an unreadable folder).
   */
  async function projectHasChecks(agent: Agent, signal: AbortSignal): Promise<boolean> {
    const fs = ctx.get('fs')
    const cwd = agent.session.header.cwd
    if (fs === undefined || cwd === undefined || cwd.length === 0) return true
    try {
      for (const marker of checkMarkers) {
        const target = await fs.resolve(join(cwd, marker), { signal })
        const info = await fs.stat(target, signal)
        if (info?.type !== 'file') continue
        if (basename(marker) !== 'package.json') return true
        const bytes = await fs.readBytes(target, signal, MANIFEST_BYTES)
        if (packageDefinesChecks(new TextDecoder().decode(bytes))) return true
      }
      return false
    } catch {
      // An unreadable folder or manifest tells nothing about the project; reminding is the safe answer.
      return true
    }
  }

  /** The agent's state for the current user turn, created on first use. */
  function stateOf(agent: Agent): TurnState {
    let state = states.get(agent)
    if (state === undefined) {
      state = {
        paths: new Set(),
        unverified: new Set(),
        failed: new Set(),
        pending: [],
        changes: 0,
        delegated: false,
        reviewed: false,
        reminders: { missing: 0, failed: 0 },
      }
      states.set(agent, state)
    }
    return state
  }

  /** Record the files a successful mutating call changed. */
  function recordMutation(agent: Agent, name: string, args: unknown): void {
    if (isPreview(name, args)) return
    const named = mutatedPaths(args)
    const relevant = (named.length === 0 ? [UNKNOWN_PATH] : named).filter(path => !ignoredPaths.some(pattern => pattern.test(path)))
    if (relevant.length === 0) return
    addChanges(stateOf(agent), relevant)
  }

  /** Add changed paths; checks that ran before them no longer cover them. */
  function addChanges(state: TurnState, paths: Iterable<string>): void {
    for (const path of paths) {
      state.paths.add(path)
      state.unverified.add(path)
    }
    state.changes++
  }

  /**
   * The checks a shell command runs: each part of it that matches a verification pattern, without its output
   * redirections, so a later run piped through another program still counts as the same check.
   */
  function checksIn(command: string): string[] {
    const isCheck = (text: string): boolean => verificationPatterns.some(pattern => pattern.test(text))
    const parts = command.split(/&&|[|;\n]+/).filter(isCheck)
    // A configured pattern may span a separator, so only the whole command matches it.
    return (parts.length === 0 && isCheck(command) ? [command] : parts)
      .map(part => part.replace(/\s\d?>+\s*\S+/g, ' ').replace(/\s+/g, ' ').trim())
  }

  /** Record how checks ended. A pass also settles failed narrower runs of the same command. */
  function recordChecks(state: TurnState, checks: readonly string[], passed: boolean): void {
    if (!passed) {
      for (const check of checks) state.failed.add(check)
      return
    }
    for (const failed of [...state.failed]) {
      if (checks.some(check => failed === check || failed.startsWith(`${check} `))) state.failed.delete(failed)
    }
  }

  /** How a shell call that names a check ended. */
  function shellOutcome(command: string, result: Readonly<ToolExecutionResult>): CheckOutcome {
    const value = result.isError ? undefined : result.value as unknown as ShellValue | undefined
    // A service stays up; it never reports a check's result.
    if (value?.kind === 'background') return value.jobId === undefined || value.service === true ? 'not-run' : { jobId: value.jobId }
    if (value?.aborted === true) return 'not-run'
    if (value?.timedOut === true) return 'failed'
    const text = resultText(result.content)
    const exitCode = exitCodeOf(value, text)
    // An error with no exit code is a denied or blocked call.
    if (exitCode === undefined && result.isError) return 'not-run'
    if (exitCode !== undefined && exitCode !== 0) return 'failed'
    const output = stripVTControlCharacters(text)
    return hidesExitCode(command) && failurePatterns.some(pattern => pattern.test(output)) ? 'failed' : 'passed'
  }

  /** Record a shell call when its command runs a check. */
  function recordShell(agent: Agent, args: unknown, result: Readonly<ToolExecutionResult>): void {
    const command = stringProperty(args, 'command')
    if (command === undefined) return
    const checks = checksIn(command)
    if (checks.length === 0) return
    const outcome = shellOutcome(command, result)
    if (outcome === 'not-run') return
    const state = stateOf(agent)
    if (typeof outcome === 'object') {
      state.pending.push({ jobId: outcome.jobId, checks, changes: state.changes })
      return
    }
    state.unverified.clear()
    recordChecks(state, checks, outcome === 'passed')
  }

  /** Record a test-runner call; its `passed` field, when it has one, is the verdict. */
  function recordVerificationTool(agent: Agent, name: string, args: unknown, value: unknown): void {
    const filter = stringProperty(args, 'filter')
    const state = stateOf(agent)
    state.unverified.clear()
    recordChecks(state, [filter === undefined ? name : `${name} ${filter}`], (value as { passed?: unknown } | undefined)?.passed !== false)
  }

  /**
   * Looking at the project's own page covers the changes a browser can show, unless the page answered with an error.
   * A subagent's look also covers what the agents that lead it changed before it.
   */
  function recordBrowser(agent: Agent, text: string): void {
    const url = /^URL: (\S+)/m.exec(text)?.[1]
    if (url === undefined || /^HTTP [45]\d\d/.test(text) || !browserPages.some(pattern => pattern.test(url))) return
    let viewer: Agent | undefined = agent
    while (viewer !== undefined) {
      const unverified = states.get(viewer)?.unverified ?? new Set<string>()
      for (const path of [...unverified]) if (browserPaths.some(pattern => pattern.test(path))) unverified.delete(path)
      const { origin, parentSession }: Agent['session']['header'] = viewer.session.header
      viewer = origin === 'subagent' && parentSession !== undefined ? ctx.get('agents')?.get(parentSession) : undefined
    }
  }

  /**
   * Settle the background checks that ended.
   * @returns whether one is still running; its completion notice starts another turn, which decides then.
   */
  function settlePending(agent: Agent, state: TurnState): boolean {
    const jobs = ctx.get('jobs')
    const running: PendingCheck[] = []
    for (const check of state.pending) {
      let job: ReturnType<NonNullable<typeof jobs>['get']> | undefined
      try {
        job = jobs?.get(check.jobId, agent)
      } catch {
        // The registry forgot the job, so its result is unknown and the check counts as not run.
        continue
      }
      if (job?.status === 'running' || job?.status === 'stopping') running.push(check)
      if (job?.status !== 'completed') continue
      const exitCode = /^exit code: (-?\d+)$/.exec(job.detail ?? '')?.[1]
      recordChecks(state, check.checks, exitCode === '0')
      if (check.changes === state.changes) state.unverified.clear()
    }
    state.pending = running
    return running.length > 0
  }

  // Observe only: delegate first so a later listener can still block or replace the result.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const agent = exec.agent
    if (agent === undefined) return decision
    if (mutatingTools.has(exec.name)) {
      if (!result.isError) recordMutation(agent, exec.name, exec.arguments)
    } else if (shellTools.has(exec.name)) {
      recordShell(agent, exec.arguments, result)
    } else if (result.isError) {
      return decision
    } else if (verificationTools.has(exec.name)) {
      recordVerificationTool(agent, exec.name, exec.arguments, result.value)
    } else if (browserTools.has(exec.name)) {
      recordBrowser(agent, resultText(result.content))
    } else if (exec.name === reviewTool) {
      stateOf(agent).reviewed = true
    }
    return decision
  })

  // A user message starts a new turn; earlier changes were already answered for.
  ctx.on('agent/pre-step', ({ agent, messages }, next): Promise<PreStepDecision> => {
    if (messages.some(message => message.source.kind === 'user')) states.delete(agent)
    return next()
  })

  // The lead answers for what its subagents changed: their changes arrive unverified, with the checks they left failing.
  ctx.on('agent/status', ({ agent, status }) => {
    const { origin, parentSession } = agent.session.header
    if (status !== 'idle' || origin !== 'subagent' || parentSession === undefined) return
    const state = states.get(agent)
    if (state === undefined || state.paths.size === 0) return
    const parent = ctx.get('agents')?.get(parentSession)
    if (parent === undefined) return
    settlePending(agent, state)
    const parentState = stateOf(parent)
    addChanges(parentState, state.paths)
    parentState.delegated = true
    recordChecks(parentState, [...state.failed], false)
    states.delete(agent)
  })

  /** Steer one more step with a notice. */
  function steer(agent: Agent, text: string, summary: string): void {
    agent.steer(createUserMessage({
      content: [{ type: 'text', text }],
      source: { ...PLUGIN_SOURCE, form: 'notice', summary },
    }))
  }

  const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? '' : 's'}`

  ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
    const state = states.get(agent)
    if (state === undefined || state.paths.size === 0 || settlePending(agent, state)) return
    const who = state.delegated ? 'you or your subagents' : 'you'
    if (state.failed.size > 0) {
      if (state.reminders.failed >= maxReminders) return
      state.reminders.failed++
      const checks = [...state.failed].slice(0, maxListedPaths).map(check => `\`${check.slice(0, CHECK_LABEL_CHARS)}\``).join(', ')
      steer(agent, `Verification reminder: ${who} changed files this turn, and the last run of ${checks} failed. `
      + (state.unverified.size === 0 ? '' : `No check has run since the change to ${listed(state.unverified, maxListedPaths)}. `)
      + 'The work is not done while a check fails: fix the cause and run it again. '
      + 'If it already failed before the change, or you cannot fix it, say so plainly in your answer and do not present the work as finished.'
      + REMINDER_END
      + (hint === '' ? '' : ` ${hint}`), plural(state.failed.size, 'failed check'))
      return
    }
    // A project with nothing to run gives the reminder nothing to ask for; the model's own answer says what it ran.
    if (state.unverified.size > 0 && (!onlyWithProjectChecks || await projectHasChecks(agent, signal))) {
      if (state.reminders.missing >= maxReminders) return
      state.reminders.missing++
      const ran = state.delegated ? 'you have not run a check yourself since' : 'have not run a check since'
      steer(agent, `Verification reminder: ${who} changed ${listed(state.unverified, maxListedPaths)} this turn and ${ran}. `
      + 'Before you finish, run the project\'s own checks (tests, type check, lint or build, whichever this project uses) and fix what fails. '
      + 'If you already verified the change another way, say what you ran. '
      + 'If no check exists or you cannot run one, say so in your answer instead of implying the change was verified.'
      + REMINDER_END
      + (hint === '' ? '' : ` ${hint}`), plural(state.unverified.size, 'unverified change'))
      return
    }
    if (reviewAfterFiles === 0 || state.reviewed || state.paths.size < reviewAfterFiles) return
    if (agent.session.header.origin === 'subagent' || ctx.tools.get(reviewTool, agent) === undefined) return
    state.reviewed = true
    steer(agent, `Review suggestion: ${who} changed ${plural(state.paths.size, 'file')} this turn and nobody has reviewed the result. `
    + `If this completes a piece of work, start ${reviewTool} now with what was asked, what changed and how you checked it. `
    + 'If the work is not complete or a review would add nothing, finish without mentioning this message.', plural(state.paths.size, 'unreviewed change'))
  })
}
