/**
 * Ready-made chains: the state of the repository, the project's own checks, and a commit.
 * @module @eddym06/traceagent-tool-run-chain/src/recipes
 */

import type { ChainStep } from './chain.ts'
import { quoteArg } from './git.ts'
import type { ShellKind } from './git.ts'

/** The recipes the tool knows. */
export const RECIPES = ['git_status', 'verify', 'commit'] as const

/** One recipe name. */
export type RecipeName = typeof RECIPES[number]

/** Reads one file at the workspace root; undefined when it does not exist. */
export type RootReader = (name: string) => Promise<string | undefined>

/**
 * The steps of `git_status`; the first one's output is the status the result lists.
 * @returns the chain steps the recipe runs.
 */
export function gitStatusSteps(): ChainStep[] {
  return [
    { command: 'git status --porcelain=v2 --branch', description: 'Read the working tree status' },
    { command: 'git log -1 --format=%h%x09%s', description: 'Show the last commit', parallel: true },
  ]
}

/**
 * The steps of `commit`: stage the named paths when there are any, commit, then show the commit.
 * @param shell - the shell that quotes the arguments.
 * @param message - the commit message.
 * @param paths - paths to stage first; none commits what is already staged.
 * @returns the steps.
 */
export function commitSteps(shell: ShellKind, message: string, paths: readonly string[]): ChainStep[] {
  const steps: ChainStep[] = []
  if (paths.length > 0) {
    steps.push({ command: `git add -- ${paths.map(path => quoteArg(shell, path)).join(' ')}`, description: 'Stage the named paths' })
  }
  steps.push(
    { command: `git commit -m ${quoteArg(shell, message)}`, description: 'Commit the staged changes' },
    { command: 'git log -1 --format=%H%x09%s', description: 'Show the new commit' },
    { command: 'git show --stat --format= HEAD', description: 'List the files in the commit', parallel: true },
  )
  return steps
}

const TYPECHECK_SCRIPTS = ['typecheck', 'type-check', 'check-types', 'tsc']

/** The package manager the lockfile names. */
async function scriptRunner(read: RootReader): Promise<(script: string) => string> {
  if (await read('pnpm-lock.yaml') !== undefined) return script => `pnpm run ${script}`
  if (await read('yarn.lock') !== undefined) return script => `yarn ${script}`
  if (await read('bun.lock') !== undefined || await read('bun.lockb') !== undefined) return script => `bun run ${script}`
  return script => `npm run ${script}`
}

/** The `scripts` table of package.json, or an empty one when it has none or does not parse. */
function scriptsOf(packageJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(packageJson)
    const scripts = (parsed as { scripts?: unknown } | null)?.scripts
    return typeof scripts === 'object' && scripts !== null ? scripts as Record<string, unknown> : {}
  } catch {
    // A package.json that does not parse names no checks; the other manifests may still.
    return {}
  }
}

/**
 * Work out the project's own checks from the manifests at the workspace root: package.json scripts
 * (type check, lint, test), pyproject.toml, Cargo.toml, and go.mod. The type check and the lint run
 * together; the tests run after them either way, so one result reports all three.
 * @param read - reads one file at the root.
 * @returns the steps, or none when the root names no checks.
 */
export async function verifySteps(read: RootReader): Promise<ChainStep[]> {
  const fast: ChainStep[] = []
  const slow: ChainStep[] = []
  const packageJson = await read('package.json')
  if (packageJson !== undefined) {
    const scripts = scriptsOf(packageJson)
    const run = await scriptRunner(read)
    const typecheck = TYPECHECK_SCRIPTS.find(name => typeof scripts[name] === 'string')
    if (typecheck !== undefined) fast.push({ command: run(typecheck), description: 'Type-check the project' })
    if (typeof scripts.lint === 'string') fast.push({ command: run('lint'), description: 'Lint the project' })
    const test = scripts.test
    if (typeof test === 'string' && !test.includes('no test specified')) slow.push({ command: run('test'), description: 'Run the tests' })
  }
  const pyproject = await read('pyproject.toml')
  if (pyproject !== undefined) {
    if (/\bruff\b/.test(pyproject)) fast.push({ command: 'ruff check .', description: 'Lint the Python code' })
    if (/\bmypy\b/.test(pyproject)) fast.push({ command: 'mypy .', description: 'Type-check the Python code' })
    if (/\bpytest\b/.test(pyproject)) slow.push({ command: 'python -m pytest -q', description: 'Run the Python tests' })
  }
  if (await read('Cargo.toml') !== undefined) {
    fast.push({ command: 'cargo check', description: 'Check the Rust code' })
    slow.push({ command: 'cargo test', description: 'Run the Rust tests' })
  }
  if (await read('go.mod') !== undefined) {
    fast.push({ command: 'go vet ./...', description: 'Vet the Go code' })
    slow.push({ command: 'go test ./...', description: 'Run the Go tests' })
  }
  return [
    ...fast.map((step, index): ChainStep => ({ ...step, run: 'always', ...index > 0 ? { parallel: true } : {} })),
    ...slow.map((step): ChainStep => ({ ...step, run: 'always' })),
  ]
}
