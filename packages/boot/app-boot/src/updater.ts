/**
 * Startup update checker and incremental workspace builder for TraceAgent.
 *
 * Queries the Vercel updater endpoint (`/api/version.json`) and triggers an
 * incremental update only when the repository's `UPDATE*.md` release file is
 * renamed to a new version (e.g. `UPDATE.md` -> `UPDATEv1.0.md`).
 */
import { execFile as execFileCallback } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFile = promisify(execFileCallback)

/** Default production origin for the Actualizador de TraceAgent service. */
export const DEFAULT_UPDATER_ORIGIN = 'https://actualizador-de-traceagent.vercel.app'

const DEFAULT_CHECK_TIMEOUT_MS = 4000
const DEFAULT_GIT_TIMEOUT_MS = 20_000
const DEFAULT_BUILD_TIMEOUT_MS = 180_000
const UPDATE_FILE_RE = /^UPDATE(?:v?(.+))?\.md$/i
/** `name` of the TraceAgent monorepo's root `package.json`; only that checkout is ever updated. */
const TRACEAGENT_ROOT_PACKAGE = '@eddym06/traceagent-root'
/** Branch the updater fast-forwards; a checkout on any other branch is left alone. */
const UPDATE_BRANCH = 'main'

/** Release notes payload queued to display in the UI island after an update. */
export interface PendingReleaseNotes {
  /** Release filename (e.g. `UPDATEv1.0.md`). */
  file: string
  /** Extracted version label (e.g. `1.0`). */
  version: string
  /** Raw Markdown content of the `UPDATE*.md` file. */
  markdown: string
  /** ISO-8601 timestamp when the update was applied. */
  updatedAt: string
}

/** Persisted user preferences and release-notes state for TraceAgent updates. */
export interface UpdaterPreferences {
  /** Whether TraceAgent automatically pulls and applies updates on startup. */
  autoUpdate: boolean
  /** Last `UPDATE*.md` filename seen or dismissed by the user. */
  lastSeenUpdateFile?: string
  /** Pending release notes to show in the Update Island until dismissed. */
  pendingReleaseNotes?: PendingReleaseNotes | null
}

/** Local `UPDATE*.md` file metadata at the repository root. */
export interface LocalUpdateFile {
  /** Filename (e.g. `UPDATE.md` or `UPDATEv1.0.md`). */
  file: string
  /** Extracted version string, or empty if unversioned `UPDATE.md`. */
  version: string
  /** Markdown content of the release file. */
  markdown: string
}

/** Payload returned by `/api/version.json` on the updater service. */
export interface RemoteVersionInfo {
  /** Full Git commit SHA published by the updater deployment. */
  commitSha?: string
  /** Abbreviated Git commit SHA. */
  shortSha?: string
  /** Abbreviated Git commit SHA returned by `/api/version.json`. */
  commitShort?: string
  /** Semantic version string from root `package.json`. */
  version?: string
  /** ISO-8601 timestamp of the published commit or deployment. */
  updatedAt?: string
  /** Subject line of the published commit. */
  commitMessage?: string
  /** Repository URL or updater portal URL. */
  url?: string
  /** Active `UPDATE*.md` filename on `main` (e.g. `UPDATEv1.0.md`). */
  updateFile?: string
  /** Version label extracted from `updateFile`. */
  updateVersion?: string
  /** Markdown release notes inside `updateFile`. */
  updateMarkdown?: string
}

/** Affected build targets computed from a list of repository-relative paths. */
export interface ChangedWorkspacePlan {
  /** Workspace package names (from each package's `package.json`) to rebuild. */
  changedPackages: string[]
  /** Whether any client/web bundle file changed and `build:web` should run. */
  needsWebBuild: boolean
  /** Whether any desktop app/host file changed and desktop build should run. */
  needsDesktopBuild: boolean
  /** Whether `package.json` or `pnpm-lock.yaml` changed and install is needed. */
  needsInstall: boolean
}

/** Result of checking the remote updater service against the local checkout. */
export interface UpdateCheckResult {
  /** True when the remote `UPDATE*.md` filename differs from the local one. */
  available: boolean
  /** Local `HEAD` commit SHA, or `null` outside a git checkout. */
  currentSha: string | null
  /** Version this installation runs, the same number npm and the `UPDATEv<version>.md` file carry; `null` when unreadable. */
  currentVersion: string | null
  /** Local `UPDATE*.md` filename, or `null` if none exists. */
  localUpdateFile: string | null
  /** Remote version metadata, or `null` if the check failed. */
  remote: RemoteVersionInfo | null
  /** Repository-relative paths changed between `HEAD` and `origin/main`. */
  changedFiles: string[]
  /** Workspace package names to rebuild incrementally. */
  changedPackages: string[]
  /** Whether `build:web` is needed. */
  needsWebBuild: boolean
  /** Whether desktop build is needed. */
  needsDesktopBuild: boolean
  /** Whether `pnpm install` is needed. */
  needsInstall: boolean
  /** ISO-8601 timestamp when the check completed. */
  checkedAt: string
  /** Non-fatal error message when the check could not complete. */
  error?: string
}

/** Outcome of applying an incremental update from `origin/main`. */
export interface ApplyUpdateResult {
  /** True when git fast-forwarded and all affected targets rebuilt cleanly. */
  updated: boolean
  /** Machine-readable reason when `updated` is false or succeeded. */
  reason:
    | 'updated'
    | 'up-to-date'
    | 'dirty-worktree'
    | 'not-on-main'
    | 'not-git-repo'
    | 'check-failed'
    | 'apply-failed'
  /** Workspace packages that were rebuilt. */
  rebuiltPackages: string[]
  /** Whether the web bundle was rebuilt. */
  rebuiltWeb: boolean
  /** Whether the desktop bundle was rebuilt. */
  rebuiltDesktop: boolean
  /** Human-readable summary or error message. */
  message: string
  /** Newly applied release notes, if available. */
  releaseNotes?: PendingReleaseNotes | null
}

/** Options for {@link checkForTraceAgentUpdate} and {@link applyIncrementalUpdate}. */
export interface UpdaterOptions {
  /**
   * Directory inside the TraceAgent checkout. Defaults to the directory of this module, so the
   * updater finds TraceAgent's own source checkout and never the project the user launched it from.
   */
  cwd?: string
  /** Environment variables map (defaults to `process.env`). */
  env?: NodeJS.ProcessEnv
  /** Custom fetch implementation for testing. */
  fetchFn?: typeof fetch
  /** Request timeout in milliseconds for `/api/version.json`. */
  timeoutMs?: number
  /** Optional logger for startup progress messages. */
  log?: (message: string) => void
}

/**
 * Resolve the updater base URL from `TA_UPDATER_URL` or the default Vercel origin.
 *
 * @param env - Environment variable map to inspect.
 * @returns Normalized origin URL without a trailing slash.
 */
export function resolveUpdaterOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.TA_UPDATER_URL?.trim()
  if (!raw) return DEFAULT_UPDATER_ORIGIN
  return raw.replace(/\/+$/, '')
}

/**
 * Resolve the TraceAgent home directory (`TA_HOME` or `~/.ta`).
 *
 * @param env - Environment variable map to inspect.
 * @returns Absolute path to the TraceAgent state directory.
 */
export function resolveTraceAgentHome(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.TA_HOME?.trim()
  if (custom) return resolve(custom)
  return join(homedir(), '.ta')
}

function getPreferencesPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(resolveTraceAgentHome(env), 'updater.json')
}

/**
 * Read persisted updater preferences, defaulting `autoUpdate` to `true`.
 *
 * @param env - Environment variable map used to locate `TA_HOME`.
 * @returns Normalized {@link UpdaterPreferences} object.
 */
export function readUpdaterPreferences(env: NodeJS.ProcessEnv = process.env): UpdaterPreferences {
  const filePath = getPreferencesPath(env)
  if (!existsSync(filePath)) {
    return { autoUpdate: true, pendingReleaseNotes: null }
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<UpdaterPreferences>
    return {
      autoUpdate: typeof parsed.autoUpdate === 'boolean' ? parsed.autoUpdate : true,
      ...(typeof parsed.lastSeenUpdateFile === 'string'
        ? { lastSeenUpdateFile: parsed.lastSeenUpdateFile }
        : {}),
      pendingReleaseNotes: parsed.pendingReleaseNotes ?? null,
    }
  } catch {
    // Corrupt preferences file falls back to the safe default.
    return { autoUpdate: true, pendingReleaseNotes: null }
  }
}

/**
 * Persist updater preferences to `~/.ta/updater.json`.
 *
 * @param prefs - Partial or full preference values to merge and save.
 * @param env - Environment variable map used to locate `TA_HOME`.
 * @returns The saved {@link UpdaterPreferences} object.
 */
export function writeUpdaterPreferences(
  prefs: Partial<UpdaterPreferences>,
  env: NodeJS.ProcessEnv = process.env,
): UpdaterPreferences {
  const current = readUpdaterPreferences(env)
  const filePath = getPreferencesPath(env)
  mkdirSync(dirname(filePath), { recursive: true })
  const normalized: UpdaterPreferences = {
    autoUpdate: typeof prefs.autoUpdate === 'boolean' ? prefs.autoUpdate : current.autoUpdate,
    ...(prefs.lastSeenUpdateFile !== undefined
      ? { lastSeenUpdateFile: prefs.lastSeenUpdateFile }
      : (current.lastSeenUpdateFile !== undefined ? { lastSeenUpdateFile: current.lastSeenUpdateFile } : {})),
    pendingReleaseNotes: prefs.pendingReleaseNotes !== undefined
      ? prefs.pendingReleaseNotes
      : (current.pendingReleaseNotes ?? null),
  }
  writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return normalized
}

/**
 * Mark pending release notes as dismissed so the Update Island closes and stays hidden
 * until a newer `UPDATE*.md` version is installed.
 *
 * @param env - Environment variable map used to locate `TA_HOME`.
 * @returns Updated {@link UpdaterPreferences} with `pendingReleaseNotes` cleared.
 */
export function dismissReleaseNotes(env: NodeJS.ProcessEnv = process.env): UpdaterPreferences {
  const current = readUpdaterPreferences(env)
  const seenFile = current.pendingReleaseNotes?.file ?? current.lastSeenUpdateFile
  return writeUpdaterPreferences(
    {
      ...(seenFile !== undefined ? { lastSeenUpdateFile: seenFile } : {}),
      pendingReleaseNotes: null,
    },
    env,
  )
}

/**
 * Read the version this installation runs: the checkout's root manifest, else this package's own manifest, which
 * carries the same version because every package in the release moves together.
 *
 * @param repoRoot - Absolute path to the TraceAgent repository root, or `null` outside a checkout.
 * @returns The version such as `0.1.9`, or `null` when no manifest can be read.
 */
export function readInstalledVersion(repoRoot: string | null): string | null {
  const manifests = [
    ...repoRoot === null ? [] : [join(repoRoot, 'package.json')],
    fileURLToPath(new URL('../package.json', import.meta.url)),
  ]
  for (const manifest of manifests) {
    try {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version !== '') return parsed.version
    } catch {
      // A missing or malformed manifest only means this candidate has no version; the next one is tried.
    }
  }
  return null
}

const RELEASE_VERSION_RE = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

/**
 * Read the release version that an `UPDATE*.md` filename carries.
 *
 * @param file - Release filename such as `UPDATEv0.1.10.md`.
 * @returns The version text (`0.1.10`), or `null` for `UPDATE.md` or a name that is not a release file.
 */
export function updateFileVersion(file: string): string | null {
  const version = UPDATE_FILE_RE.exec(file.trim())?.[1]?.trim()
  return version === undefined || version === '' ? null : version
}

function comparePrereleaseIdentifiers(a: string, b: string): number {
  const left = a.split('.')
  const right = b.split('.')
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const x = left[index]
    const y = right[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) {
      const difference = Number(x) - Number(y)
      if (difference !== 0) return difference
    } else if (xNumeric !== yNumeric) {
      return xNumeric ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

/**
 * Order two release versions the way semver does: numeric parts compare as numbers
 * (`0.1.10` is newer than `0.1.9`), missing parts count as zero, and a prerelease
 * (`1.0-rc.1`) sorts before its release (`1.0`).
 *
 * @param a - First version, with or without a leading `v`.
 * @param b - Second version, with or without a leading `v`.
 * @returns A negative number when `a` is older, positive when newer, `0` when equal,
 *   or `null` when either value is not a dotted numeric version.
 */
export function compareReleaseVersions(a: string, b: string): number | null {
  const left = RELEASE_VERSION_RE.exec(a.trim())
  const right = RELEASE_VERSION_RE.exec(b.trim())
  if (!left || !right) return null
  const leftParts = String(left[1]).split('.').map(Number)
  const rightParts = String(right[1]).split('.').map(Number)
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
    if (difference !== 0) return difference
  }
  const leftPre = left[2]
  const rightPre = right[2]
  if (leftPre === undefined || rightPre === undefined) {
    return leftPre === rightPre ? 0 : (leftPre === undefined ? 1 : -1)
  }
  return comparePrereleaseIdentifiers(leftPre, rightPre)
}

/**
 * Pick the newest release file among `UPDATE*.md` names. Versioned names win over an
 * unversioned `UPDATE.md`; names whose versions cannot be ordered fall back to text order.
 *
 * @param files - Candidate release filenames.
 * @returns The newest filename, or `undefined` when the list is empty.
 */
export function newestUpdateFile(files: readonly string[]): string | undefined {
  return [...files].sort((a, b) => {
    const order = compareReleaseVersions(updateFileVersion(a) ?? '', updateFileVersion(b) ?? '')
    if (order !== null) return order
    const aVersioned = updateFileVersion(a) !== null
    const bVersioned = updateFileVersion(b) !== null
    if (aVersioned !== bVersioned) return aVersioned ? 1 : -1
    return a < b ? -1 : (a > b ? 1 : 0)
  }).at(-1)
}

/**
 * Decide whether the published release file is newer than the one already known.
 * When both names carry orderable versions only a higher remote version counts, so an
 * older or equal release is never offered; otherwise any different name counts.
 *
 * @param remote - Release filename the updater service publishes.
 * @param known - Local release filename, or the last one the user saw; `null` when none.
 * @returns `true` when the remote release should be offered as an update.
 */
export function isNewerUpdateFile(remote: string, known: string | null): boolean {
  if (known === null) return true
  const order = compareReleaseVersions(updateFileVersion(remote) ?? '', updateFileVersion(known) ?? '')
  return order === null ? remote !== known : order > 0
}

/**
 * Locate and read the `UPDATE*.md` release file in the repository root.
 *
 * @param repoRoot - Absolute path to the TraceAgent repository root.
 * @returns Parsed {@link LocalUpdateFile}, or `null` if no `UPDATE*.md` file exists.
 */
export function findLocalUpdateFile(repoRoot: string): LocalUpdateFile | null {
  try {
    const file = newestUpdateFile(readdirSync(repoRoot).filter(name => UPDATE_FILE_RE.test(name)))
    if (!file) return null
    const match = UPDATE_FILE_RE.exec(file)
    const markdown = readFileSync(join(repoRoot, file), 'utf8')
    return {
      file,
      version: match?.[1]?.trim() ?? '',
      markdown,
    }
  } catch {
    return null
  }
}

async function runGit(args: string[], cwd: string, timeout = DEFAULT_GIT_TIMEOUT_MS): Promise<string> {
  const { stdout } = await execFile('git', args, {
    cwd,
    timeout,
    windowsHide: true,
  })
  return stdout.trim()
}

async function runPnpm(args: string[], cwd: string, timeout = DEFAULT_BUILD_TIMEOUT_MS): Promise<void> {
  const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  await execFile(command, args, {
    cwd,
    timeout,
    windowsHide: true,
    shell: process.platform === 'win32',
  })
}

/**
 * Directory the updater searches from when no `cwd` is given: the folder of this module.
 * In a source checkout that folder sits inside TraceAgent's own repository; in a packaged
 * build or an npm install it is outside any git checkout, so nothing is pulled.
 *
 * @returns Absolute path of the directory holding this module.
 */
export function defaultCheckoutDir(): string {
  try {
    return dirname(fileURLToPath(import.meta.url))
  } catch {
    // A bundle without a file URL has no checkout of its own; search from a directory outside any repo.
    return tmpdir()
  }
}

/**
 * Tell whether a directory is the root of the TraceAgent monorepo, by its root
 * `package.json` name and its `pnpm-workspace.yaml`.
 *
 * @param root - Candidate repository root.
 * @returns `true` only for a TraceAgent checkout; any other pnpm workspace returns `false`.
 */
export function isTraceAgentCheckout(root: string): boolean {
  if (!existsSync(join(root, 'pnpm-workspace.yaml'))) return false
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: unknown }
    return manifest.name === TRACEAGENT_ROOT_PACKAGE
  } catch {
    return false
  }
}

/**
 * Locate the enclosing TraceAgent git repository root, if any.
 *
 * @param cwd - Starting directory; defaults to {@link defaultCheckoutDir}.
 * @returns Repository root path, or `null` if `cwd` is not inside a TraceAgent checkout
 *   (another project's repository, a packaged app, or a directory outside git).
 */
export async function findRepoRoot(cwd: string = defaultCheckoutDir()): Promise<string | null> {
  try {
    const root = await runGit(['rev-parse', '--show-toplevel'], cwd, 5000)
    if (!root || !isTraceAgentCheckout(root)) {
      return null
    }
    return root
  } catch {
    // Not inside a git checkout (e.g. packaged desktop or standalone binary).
    return null
  }
}

/**
 * Map repository-relative changed file paths to the minimal set of packages and
 * app bundles that need rebuilding.
 *
 * @param changedFiles - Repository-relative file paths from `git diff --name-only`.
 * @param repoRoot - Absolute path to the TraceAgent repository root.
 * @returns Incremental build plan listing only affected workspaces and bundles.
 */
export function resolveChangedWorkspaces(
  changedFiles: readonly string[],
  repoRoot: string,
): ChangedWorkspacePlan {
  const packageNames = new Set<string>()
  let needsWebBuild = false
  let needsDesktopBuild = false
  let needsInstall = false

  for (const rawFile of changedFiles) {
    const file = rawFile.replace(/\\/g, '/').replace(/^\.\//, '')
    if (!file) continue

    if (file === 'package.json' || file === 'pnpm-lock.yaml' || file === 'pnpm-workspace.yaml') {
      needsInstall = true
    }

    if (file.startsWith('apps/web/') || file.startsWith('packages/client/') || file.includes('/src/client/')) {
      needsWebBuild = true
    }

    if (file.startsWith('apps/desktop/') || file.startsWith('apps/desktop-host/')) {
      needsDesktopBuild = true
    }

    const pkgMatch = /^packages\/([^/]+)\/([^/]+)\//.exec(file)
    if (pkgMatch?.[1] && pkgMatch[2]) {
      const pkgJsonPath = join(repoRoot, 'packages', pkgMatch[1], pkgMatch[2], 'package.json')
      if (existsSync(pkgJsonPath)) {
        try {
          const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
            name?: string
            scripts?: Record<string, string>
          }
          if (pkgJson.name && pkgJson.scripts?.build) {
            packageNames.add(pkgJson.name)
          }
        } catch {
          // Ignore malformed package.json during diff inspection.
        }
      }
    }
  }

  return {
    changedPackages: [...packageNames].sort(),
    needsWebBuild,
    needsDesktopBuild,
    needsInstall,
  }
}

/**
 * Query the Vercel updater endpoint for the active `UPDATE*.md` release filename
 * and compare it with the local checkout's `UPDATE*.md` filename.
 *
 * @param options - Optional checkout directory, env, fetch, and timeout settings.
 * @returns Detailed {@link UpdateCheckResult} describing whether an update is available.
 */
export async function checkForTraceAgentUpdate(
  options: UpdaterOptions = {},
): Promise<UpdateCheckResult> {
  const env = options.env ?? process.env
  const cwd = options.cwd ?? defaultCheckoutDir()
  const fetchFn = options.fetchFn ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS
  const checkedAt = new Date().toISOString()

  const repoRoot = await findRepoRoot(cwd)
  const currentVersion = readInstalledVersion(repoRoot)
  let currentSha: string | null = null
  let localUpdateFile: string | null = null
  if (repoRoot) {
    try {
      currentSha = await runGit(['rev-parse', 'HEAD'], repoRoot, 5000)
    } catch {
      currentSha = null
    }
    localUpdateFile = findLocalUpdateFile(repoRoot)?.file ?? null
  }

  const origin = resolveUpdaterOrigin(env)
  let remote: RemoteVersionInfo
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, timeoutMs)
    try {
      const response = await fetchFn(`${origin}/api/version.json`, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      })
      if (!response.ok) {
        return {
          available: false,
          currentSha,
          currentVersion,
          localUpdateFile,
          remote: null,
          changedFiles: [],
          changedPackages: [],
          needsWebBuild: false,
          needsDesktopBuild: false,
          needsInstall: false,
          checkedAt,
          error: `HTTP ${response.status} from ${origin}/api/version.json`,
        }
      }
      remote = (await response.json()) as RemoteVersionInfo
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    return {
      available: false,
      currentSha,
      currentVersion,
      localUpdateFile,
      remote: null,
      changedFiles: [],
      changedPackages: [],
      needsWebBuild: false,
      needsDesktopBuild: false,
      needsInstall: false,
      checkedAt,
      error: error instanceof Error ? error.message : String(error),
    }
  }

  const remoteUpdateFile = remote.updateFile?.trim() || null
  const remoteSha = remote.commitSha?.trim() || null
  const lastSeen = readUpdaterPreferences(env).lastSeenUpdateFile ?? null
  const available = remoteUpdateFile
    ? isNewerUpdateFile(remoteUpdateFile, localUpdateFile ?? lastSeen)
    : Boolean(remoteSha && currentSha && remoteSha !== currentSha)

  if (!available || !repoRoot) {
    return {
      available,
      currentSha,
      currentVersion,
      localUpdateFile,
      remote,
      changedFiles: [],
      changedPackages: [],
      needsWebBuild: false,
      needsDesktopBuild: false,
      needsInstall: false,
      checkedAt,
    }
  }

  let changedFiles: string[] = []
  try {
    await runGit(['fetch', 'origin', 'main', '--quiet'], repoRoot, DEFAULT_GIT_TIMEOUT_MS)
    const diffOutput = await runGit(['diff', '--name-only', 'HEAD..origin/main'], repoRoot, 10_000)
    changedFiles = diffOutput
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
  } catch {
    // Offline or shallow clone without origin/main: still report update availability.
    changedFiles = []
  }

  const plan = resolveChangedWorkspaces(changedFiles, repoRoot)

  return {
    available,
    currentSha,
    currentVersion,
    localUpdateFile,
    remote,
    changedFiles,
    changedPackages: plan.changedPackages,
    needsWebBuild: plan.needsWebBuild,
    needsDesktopBuild: plan.needsDesktopBuild,
    needsInstall: plan.needsInstall,
    checkedAt,
  }
}

/**
 * Fast-forward `main` from `origin/main` in TraceAgent's own checkout, rebuild only the modified packages
 * and affected app bundles, and queue the new `UPDATE*.md` release notes.
 *
 * @param options - Optional checkout directory, env, fetch, and logger settings.
 * @returns {@link ApplyUpdateResult} describing what was rebuilt.
 */
export async function applyIncrementalUpdate(
  options: UpdaterOptions = {},
): Promise<ApplyUpdateResult> {
  const env = options.env ?? process.env
  const cwd = options.cwd ?? defaultCheckoutDir()
  const log = options.log ?? (() => {})
  const repoRoot = await findRepoRoot(cwd)

  if (!repoRoot) {
    const check = await checkForTraceAgentUpdate(options)
    if (check.error) {
      return {
        updated: false,
        reason: 'check-failed',
        rebuiltPackages: [],
        rebuiltWeb: false,
        rebuiltDesktop: false,
        message: check.error,
      }
    }
    if (!check.available || !check.remote?.updateFile) {
      return {
        updated: false,
        reason: 'up-to-date',
        rebuiltPackages: [],
        rebuiltWeb: false,
        rebuiltDesktop: false,
        message: 'TraceAgent is already up to date.',
      }
    }
    const releaseNotes: PendingReleaseNotes = {
      file: check.remote.updateFile,
      version: check.remote.updateVersion || check.remote.version || 'latest',
      markdown: check.remote.updateMarkdown ?? '',
      updatedAt: new Date().toISOString(),
    }
    writeUpdaterPreferences({
      lastSeenUpdateFile: releaseNotes.file,
      pendingReleaseNotes: releaseNotes,
    }, env)
    return {
      updated: true,
      reason: 'updated',
      rebuiltPackages: [],
      rebuiltWeb: false,
      rebuiltDesktop: false,
      message: `Updated to ${releaseNotes.file}.`,
      releaseNotes,
    }
  }

  const check = await checkForTraceAgentUpdate({ ...options, cwd: repoRoot })
  if (check.error) {
    return {
      updated: false,
      reason: 'check-failed',
      rebuiltPackages: [],
      rebuiltWeb: false,
      rebuiltDesktop: false,
      message: check.error,
    }
  }

  if (!check.available) {
    return {
      updated: false,
      reason: 'up-to-date',
      rebuiltPackages: [],
      rebuiltWeb: false,
      rebuiltDesktop: false,
      message: 'TraceAgent is already up to date.',
    }
  }

  try {
    const status = await runGit(['status', '--porcelain'], repoRoot, 5000)
    if (status.length > 0) {
      return {
        updated: false,
        reason: 'dirty-worktree',
        rebuiltPackages: [],
        rebuiltWeb: false,
        rebuiltDesktop: false,
        message: 'Uncommitted local changes detected; skipping automatic pull to preserve work.',
      }
    }

    let branch = ''
    try {
      branch = await runGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], repoRoot, 5000)
    } catch {
      // A detached HEAD has no symbolic ref; it is treated like any other branch than main.
      branch = ''
    }
    if (branch !== UPDATE_BRANCH) {
      return {
        updated: false,
        reason: 'not-on-main',
        rebuiltPackages: [],
        rebuiltWeb: false,
        rebuiltDesktop: false,
        message: `The TraceAgent checkout is on ${branch === '' ? 'a detached HEAD' : `branch ${branch}`}, not ${UPDATE_BRANCH}; skipping automatic pull to preserve work.`,
      }
    }

    const versionTag = check.remote?.updateVersion || check.remote?.commitShort || check.remote?.shortSha || 'latest'
    log(`[updater] Pulling origin/main (${versionTag})...`)
    await runGit(['pull', '--ff-only', 'origin', 'main'], repoRoot, DEFAULT_GIT_TIMEOUT_MS)

    if (check.needsInstall) {
      log('[updater] Installing updated workspace dependencies...')
      await runPnpm(['install', '--frozen-lockfile'], repoRoot)
    }

    for (const pkg of check.changedPackages) {
      log(`[updater] Rebuilding modified package ${pkg}...`)
      await runPnpm(['--filter', pkg, 'run', 'build'], repoRoot)
    }

    if (check.needsWebBuild) {
      log('[updater] Rebuilding client plugins and web bundle...')
      await runPnpm(['run', 'build:lib:client'], repoRoot)
      await runPnpm(['run', 'build:web'], repoRoot)
    }

    if (check.needsDesktopBuild) {
      log('[updater] Rebuilding desktop bundle...')
      await runPnpm(['--filter', '@eddym06/traceagent-desktop', 'run', 'build'], repoRoot)
    }

    const localAfter = findLocalUpdateFile(repoRoot)
    const releaseNotes: PendingReleaseNotes | null = localAfter
      ? {
        file: localAfter.file,
        version: localAfter.version || check.remote?.updateVersion || check.remote?.version || 'latest',
        markdown: localAfter.markdown,
        updatedAt: new Date().toISOString(),
      }
      : (check.remote?.updateFile
        ? {
          file: check.remote.updateFile,
          version: check.remote.updateVersion || check.remote.version || 'latest',
          markdown: check.remote.updateMarkdown ?? '',
          updatedAt: new Date().toISOString(),
        }
        : null)

    if (releaseNotes && releaseNotes.file !== readUpdaterPreferences(env).lastSeenUpdateFile) {
      writeUpdaterPreferences({ pendingReleaseNotes: releaseNotes }, env)
    }

    return {
      updated: true,
      reason: 'updated',
      rebuiltPackages: check.changedPackages,
      rebuiltWeb: check.needsWebBuild,
      rebuiltDesktop: check.needsDesktopBuild,
      message: `Updated to ${releaseNotes?.file ?? versionTag} (${check.changedPackages.length} package(s) rebuilt).`,
      releaseNotes,
    }
  } catch (error) {
    return {
      updated: false,
      reason: 'apply-failed',
      rebuiltPackages: [],
      rebuiltWeb: false,
      rebuiltDesktop: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Check for updates and pre-fetch `origin/main` Git objects in the background
 * without modifying any working-tree files of the running application.
 *
 * @param options - Optional checkout directory, env, fetch, and timeout settings.
 * @returns The {@link UpdateCheckResult} and whether Git objects were prefetched.
 */
export async function prefetchTraceAgentUpdate(
  options: UpdaterOptions = {},
): Promise<{ check: UpdateCheckResult; prefetched: boolean }> {
  const check = await checkForTraceAgentUpdate(options)
  return {
    check,
    prefetched: check.available && !check.error,
  }
}

/** Controller for `/_ta/updater` HTTP endpoints and background polling. */
export interface UpdaterController {
  /** Handle a Web `Request` for `/_ta/updater` and return a Web `Response`. */
  handleWebRequest: (request: Request) => Promise<Response>
  /** Handle a parsed HTTP action (`GET` or `POST` JSON body) and return `{ status, body }`. */
  handleAction: (
    method: string,
    urlStr: string,
    body?: Record<string, unknown>,
  ) => Promise<{ status: number; body: unknown }>
  /** Start the 30-minute `.unref()` background check/prefetch loop; returns a stop disposer. */
  startBackgroundCheck: () => () => void
}

/**
 * Create a shared `/_ta/updater` controller used by both Web (`open-in-app`) and
 * Electron Desktop (`desktop-host`).
 *
 * @param options - Optional checkout directory, env, fetch, and timeout settings.
 * @returns {@link UpdaterController} instance.
 */
export function createUpdaterController(options: UpdaterOptions = {}): UpdaterController {
  let lastCheck: UpdateCheckResult | null = null
  let prefetched = false
  const env = options.env ?? process.env

  const handleAction: UpdaterController['handleAction'] = async (method, urlStr, body) => {
    try {
      const url = new URL(urlStr || '/_ta/updater', 'http://localhost')
      const repoRoot = await findRepoRoot(options.cwd ?? defaultCheckoutDir())
      const currentRelease = repoRoot ? findLocalUpdateFile(repoRoot) : null

      if (method === 'GET') {
        if (url.searchParams.get('check') === '1' || lastCheck === null) {
          lastCheck = await checkForTraceAgentUpdate(options)
        }
        return {
          status: 200,
          body: { ...readUpdaterPreferences(env), currentRelease, prefetched, check: lastCheck },
        }
      }

      if (method === 'POST') {
        const action = body?.action
        if (action === 'setAutoUpdate') {
          const updated = writeUpdaterPreferences({ autoUpdate: Boolean(body?.autoUpdate) }, env)
          return {
            status: 200,
            body: { ...updated, currentRelease, prefetched, check: lastCheck },
          }
        }
        if (action === 'dismissNotes') {
          const updated = dismissReleaseNotes(env)
          return {
            status: 200,
            body: { ...updated, currentRelease, prefetched, check: lastCheck },
          }
        }
        if (action === 'check') {
          lastCheck = await checkForTraceAgentUpdate(options)
          return {
            status: 200,
            body: { ...readUpdaterPreferences(env), currentRelease, prefetched, check: lastCheck },
          }
        }
        if (action === 'apply') {
          const applyResult = await applyIncrementalUpdate(options)
          lastCheck = await checkForTraceAgentUpdate(options)
          const afterRoot = await findRepoRoot(options.cwd ?? defaultCheckoutDir())
          const afterRelease = afterRoot ? findLocalUpdateFile(afterRoot) : currentRelease
          return {
            status: 200,
            body: {
              ...readUpdaterPreferences(env),
              currentRelease: afterRelease,
              prefetched: false,
              apply: applyResult,
              check: lastCheck,
            },
          }
        }
        return { status: 400, body: { code: 'bad-request', message: 'Unsupported updater action' } }
      }

      return { status: 405, body: { code: 'method-not-allowed', message: 'Method not allowed' } }
    } catch (error) {
      return {
        status: 500,
        body: { code: 'updater-error', message: error instanceof Error ? error.message : String(error) },
      }
    }
  }

  const handleWebRequest: UpdaterController['handleWebRequest'] = async (request) => {
    let body: Record<string, unknown> | undefined
    if (request.method === 'POST') {
      const text = (await request.text()).trim()
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    }
    const result = await handleAction(request.method, request.url, body)
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  }

  const startBackgroundCheck: UpdaterController['startBackgroundCheck'] = () => {
    const timer = setInterval(() => {
      if (env.TA_SKIP_AUTO_UPDATE === '1' || env.NODE_ENV === 'test' || Boolean(env.VITEST)) {
        return
      }
      if (!readUpdaterPreferences(env).autoUpdate) return
      void prefetchTraceAgentUpdate(options).then((result) => {
        lastCheck = result.check
        prefetched = result.prefetched
      }).catch(() => {
        // Background check is best-effort and never interrupts the host.
      })
    }, 30 * 60_000)
    timer.unref()
    return () => { clearInterval(timer) }
  }

  return { handleWebRequest, handleAction, startBackgroundCheck }
}

/**
 * Run the startup update check/apply flow across TraceAgent entrypoints.
 * Never throws so offline or restricted environments continue booting normally.
 *
 * @param options - Optional checkout directory, env, fetch, and logger settings.
 * @returns Result of the check or apply operation, or `null` when skipped.
 */
export async function ensureStartupAutoUpdate(
  options: UpdaterOptions = {},
): Promise<ApplyUpdateResult | UpdateCheckResult | null> {
  const env = options.env ?? process.env
  if (
    env.TA_SKIP_AUTO_UPDATE === '1'
    || env.NODE_ENV === 'test'
    || Boolean(env.VITEST)
  ) {
    return null
  }

  const prefs = readUpdaterPreferences(env)
  if (!prefs.autoUpdate) {
    return checkForTraceAgentUpdate(options)
  }

  const result = await applyIncrementalUpdate(options)
  if (result.updated) {
    options.log?.(`[updater] ${result.message}`)
  }
  return result
}
