/**
 * Advisory finish gate. When a turn is about to end after the agent changed
 * files and ran no verification command since the last change, it steers one
 * more step that asks for a check, or for an honest statement that none ran.
 * Configuration and semantics live in the package README.
 * @module @eddym06/traceagent-verify-before-finish
 */

import { basename, join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent, PreStepDecision } from '@eddym06/traceagent-agent'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { ContentBlock, MessageSource } from '@eddym06/traceagent-llm'
// Type-only: the `tools/*` events this gate listens to merge into the cordis `Events` map.
import type {} from '@eddym06/traceagent-tools'
// Type-only: the optional `ctx.fs` service the gate reads project manifests through.
import type {} from '@eddym06/traceagent-fs'

export const name = 'verify-before-finish'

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
  /** Changed paths matching any of these need no verification (default: prose documents). */
  ignoredPaths?: string[]
  /** Reminders per user turn before the turn is allowed to end (default 1). */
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
  ignoredPaths: z.array(z.string()).default(DEFAULT_IGNORED_PATHS),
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

/** What one agent changed since its last user message, and whether a check ran after the last change. */
interface TurnState {
  /** Paths changed this turn that need verification. */
  paths: Set<string>
  /** True once a verification command ran after the most recent change. */
  verified: boolean
  /** Reminders already delivered this turn. */
  reminders: number
}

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
 * @returns case-insensitive expressions in source order.
 */
function compilePatterns(key: string, sources: string[]): RegExp[] {
  return sources.map((source) => {
    try {
      return new RegExp(source, 'i')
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
  const ignoredPaths = compilePatterns('ignoredPaths', config.ignoredPaths as string[])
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
      state = { paths: new Set(), verified: false, reminders: 0 }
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
    const state = stateOf(agent)
    for (const path of relevant) state.paths.add(path)
    state.verified = false
  }

  /** Record a shell call; a command matching a verification pattern marks the changes verified. */
  function recordShell(agent: Agent, args: unknown): void {
    const command = stringProperty(args, 'command')
    if (command === undefined || !verificationPatterns.some(pattern => pattern.test(command))) return
    stateOf(agent).verified = true
  }

  // Observe only: delegate first so a later listener can still block or replace the result.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const agent = exec.agent
    if (agent === undefined) return decision
    if (mutatingTools.has(exec.name)) {
      if (!result.isError) recordMutation(agent, exec.name, exec.arguments)
    } else if (shellTools.has(exec.name)) {
      // A failing check still ran; only a denied or blocked call (an error with no exit code) did not.
      const ran = !result.isError || /\[exit code: -?\d+\]/.test(resultText(result.content))
      if (ran) recordShell(agent, exec.arguments)
    } else if (verificationTools.has(exec.name) && !result.isError) {
      // A test run that reports failing tests is still a result; only a call that errored did not run.
      stateOf(agent).verified = true
    }
    return decision
  })

  // A user message starts a new turn; earlier changes were already answered for.
  ctx.on('agent/pre-step', ({ agent, messages }, next): Promise<PreStepDecision> => {
    if (messages.some(message => message.source.kind === 'user')) states.delete(agent)
    return next()
  })

  ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
    const state = states.get(agent)
    if (state === undefined || state.paths.size === 0 || state.verified || state.reminders >= maxReminders) return
    // A project with nothing to run gives the reminder nothing to ask for; the model's own answer says what it ran.
    if (onlyWithProjectChecks && !(await projectHasChecks(agent, signal))) return
    state.reminders++
    const listed = [...state.paths].slice(0, maxListedPaths)
    const omitted = state.paths.size - listed.length
    const changed = omitted > 0 ? `${listed.join(', ')} and ${omitted} more` : listed.join(', ')
    const text = 'Verification reminder: you changed '
      + `${changed} this turn and have not run a check since. `
      + 'Before you finish, run the project\'s own checks (tests, type check, lint or build, whichever this project uses) and fix what fails. '
      + 'If you already verified the change another way, say what you ran. '
      + 'If no check exists or you cannot run one, say so in your answer instead of implying the change was verified.'
      + ' Your last reply is already shown, so add only what the check changed instead of repeating it.'
      + ' If you offered next steps with propose_next_actions this turn, offer them again as your very last call after the checks: that offer is hidden once more work follows it.'
      + (hint === '' ? '' : ` ${hint}`)
    agent.steer(createUserMessage({
      content: [{ type: 'text', text }],
      source: { ...PLUGIN_SOURCE, form: 'notice', summary: `${state.paths.size} unverified change${state.paths.size === 1 ? '' : 's'}` },
    }))
  })
}
