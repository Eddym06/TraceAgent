/**
 * Watch-build for the web dev loop: rebuilds every artifact the browser reads
 * from a source edit. Reload signaling is not this script's business — the host
 * webserver stat-polls the bundles it serves and broadcasts `rebuilt` frames
 * itself (`traceagent web`), so any process that rewrites `lib/client.js` files
 * triggers reloads; this script is merely the convenient way to keep them all
 * rebuilt on source change.
 *
 * Three stages, because the compile shell links built lib products rather than
 * sources: `tsc -b tsconfig.client.json` emits `lib/types` (the tsdown lib
 * entries are that emit, not `src`), tsdown bundles `lib/index.js` and
 * `lib/client.js`, and `vite build` rewrites `apps/web/dist`, which `traceagent web`
 * serves. A missing stage does not fail — it silently shows the previous
 * artifact, so an edit appears to do nothing.
 *
 * MUST NOT run concurrently with `pnpm run build`: both write the same
 * `lib/` and `apps/web/dist/` trees.
 *
 * Usage: `pnpm exec tsx scripts/dev-web.ts [--poll[=ms]]`. Requires one prior
 * `pnpm run build`: every stage is incremental over the previous stage's output
 * and none of them bootstraps a missing tree. `--poll` switches the source
 * watchers to polling (default 500ms): network mounts (weka) deliver no inotify
 * events, so native watching sees the initial build only and never a source
 * change. Polling has to reach tsc too — a native-watching tsc never re-emits
 * `lib/types`, which strands the other two stages on stale input.
 *
 * Each package keeps its own tsdown.config.ts untouched: this script layers
 * `watch` through API-level inline config (tsdown workspace mode fills inline
 * keys under each package's file config, and no package config defines it).
 */
import { globSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveTaNamespace } from '@eddym06/traceagent-package-manifest'
import { execa } from 'execa'
import { build } from 'tsdown'
import type { TsdownBundle } from 'tsdown'
import {
  CLIENT_BUILD_PROFILE_SELECTOR,
  clientBuildProcessEnvironment,
  repositoryClientBuildEnvironment,
} from './client-build-environment.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

/** Client-face type emit feeding every tsdown lib entry in the watch set. */
const CLIENT_TYPE_PROGRAM = 'tsconfig.client.json'

/** Compile-shell workspace whose dist `traceagent web` serves. */
const SHELL_PACKAGE = '@eddym06/traceagent-web-frontend'

/**
 * Exit code a client watcher uses when it hits its memory ceiling. The parent
 * `traceagent dev` restarts the watcher on this code instead of ending the loop.
 */
export const WATCH_MEMORY_RESTART_CODE = 75

/** Default memory the client watcher may add after its first build, in megabytes. */
export const DEFAULT_WATCH_MAX_RSS_MB = 2048

/** Source files whose change rebuilds the package that owns them. */
const SOURCE_EXTENSIONS = /\.(?:ts|tsx|mts|cts|css|json|ya?ml)$/u

/**
 * Test infrastructure builds through the client preset but never enters the
 * shell's module graph, so it is not a dev-loop artifact.
 */
const TEST_INFRASTRUCTURE_PREFIX = 'packages/test-support/'

/**
 * Sample one local public environment for every long-lived watcher stage.
 * @param root - repository root supplying version and Git metadata.
 * @param environment - watcher launch environment supplying public extensions.
 * @returns process environment shared by tsdown and spawned watcher stages.
 */
export function devWebBuildEnvironment(
  root: string,
  environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return clientBuildProcessEnvironment(environment, repositoryClientBuildEnvironment(root, environment))
}

/**
 * Discover the watch workspace by declaration: every packages/<group>/<name>
 * whose package.json carries `ta.client` with platform "web" is a client
 * plugin bundle emitter. Scanned once at startup — a package added while
 * watching means restarting this script.
 * @param root - repository root containing the grouped package directories.
 * @returns workspace-relative plugin package directories.
 */
export function discoverPluginDirs(root = repoRoot): string[] {
  const dirs: string[] = []
  for (const manifestPath of globSync('packages/*/*/package.json', { cwd: root }).sort()) {
    const manifest = JSON.parse(readFileSync(join(root, manifestPath), 'utf8')) as {
      ta?: { client?: { platform?: unknown } }
    }
    if (resolveTaNamespace(manifest)?.client?.platform === 'web') dirs.push(dirname(manifestPath).split(sep).join('/'))
  }
  return dirs
}

/**
 * Discover the statically linked library packages: the other half of the same
 * partition {@link discoverPluginDirs} takes. A package that builds through the
 * client preset without declaring `ta.client` has no loader-delivered browser
 * half, so the compile shell links its `lib/index.js` instead — and an edit to
 * its source reaches the browser only once that bundle is rewritten. Deriving
 * the set from the build preset rather than a hand list keeps it correct when
 * dependency sections move around; deriving it from `dependencies` would not,
 * because client packages declare their build inputs as devDependencies.
 * @param root - repository root containing the grouped package directories.
 * @returns workspace-relative library package directories.
 */
export function discoverLibraryDirs(root = repoRoot): string[] {
  const dirs: string[] = []
  for (const configPath of globSync('packages/*/*/tsdown.config.ts', { cwd: root }).sort()) {
    const dir = dirname(configPath).split(sep).join('/')
    if (dir.startsWith(TEST_INFRASTRUCTURE_PREFIX)) continue
    if (!readFileSync(join(root, configPath), 'utf8').includes('tsdown.client.ts')) continue
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
      ta?: { client?: unknown }
    }
    if (resolveTaNamespace(manifest)?.client === undefined) dirs.push(dir)
  }
  return dirs
}

/**
 * Newest source modification under one package, used as its rebuild trigger.
 * `lib` is skipped: it is build output, not an input.
 * @param root - repository root.
 * @param dir - workspace-relative package directory.
 * @returns Unix milliseconds of the newest tracked file, or 0 when none exist.
 */
export function newestSourceChange(root: string, dir: string): number {
  let newest = 0
  const walk = (relative: string): void => {
    let entries
    try {
      entries = readdirSync(join(root, relative), { withFileTypes: true })
    } catch {
      // A package without a source folder has nothing to watch.
      return
    }
    for (const entry of entries) {
      const child = `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== 'lib' && entry.name !== 'dist' && entry.name !== '.git') {
          walk(child)
        }
        continue
      }
      if (!SOURCE_EXTENSIONS.test(entry.name)) continue
      try {
        newest = Math.max(newest, statSync(join(root, child)).mtimeMs)
      } catch {
        // The file vanished between listing and stat; the next poll sees the write.
      }
    }
  }
  walk(dir)
  return newest
}

/**
 * Rebuild only the packages whose sources changed.
 *
 * The previous implementation kept one tsdown watcher alive per package — 64
 * bundler contexts living in this process held every module graph and cache
 * for the whole session, which reached several gigabytes. Here the initial
 * build is one-shot and each later edit rebuilds only the packages that
 * changed, in one batch, so a build's memory is released between edits.
 * @param root - repository or fixture root passed to tsdown.
 * @param dirs - workspace-relative package directories to watch.
 * @param pollInterval - how often to look for source changes, in milliseconds.
 * @returns the bundles produced by the initial build.
 */
export async function watchClientPlugins(
  root: string,
  dirs: readonly string[],
  pollInterval = 500,
): Promise<TsdownBundle[]> {
  const bundles = await build({ cwd: root, workspace: [...dirs] })
  const seen = new Map(dirs.map(dir => [dir, newestSourceChange(root, dir)]))
  let building = false
  const timer = setInterval(() => {
    if (building) return
    const changed = dirs.filter(dir => newestSourceChange(root, dir) > (seen.get(dir) ?? 0))
    if (changed.length === 0) return
    building = true
    for (const dir of changed) seen.set(dir, newestSourceChange(root, dir))
    void build({ cwd: root, workspace: changed })
      .catch((error: unknown) => { console.error('dev-web: scoped rebuild failed', error) })
      .finally(() => { building = false })
  }, pollInterval)
  timer.unref()
  return bundles
}

/**
 * Resolve how far the watcher's memory may grow past its first build.
 * @param env - process environment carrying `TA_DEV_MAX_RSS_MB`.
 * @param override - value named by `--max-rss`, when present.
 * @returns the allowed growth in megabytes.
 */
export function watchMemoryLimitMb(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  if (override !== undefined) return override
  const raw = env.TA_DEV_MAX_RSS_MB
  const parsed = raw === undefined ? Number.NaN : Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_WATCH_MAX_RSS_MB
}

/**
 * Stop the watcher before it exhausts the machine, so the supervisor can start
 * a fresh one instead of the operating system killing the whole session.
 *
 * The ceiling counts growth past the level the watcher reaches once its first
 * build is done, not total memory: that first build of every client package
 * already leaves about 2 GB resident (mostly native bundler memory the process
 * keeps after the JS heap shrinks), so a total-memory ceiling near that level
 * stopped the watcher on the first edit, and a restart only rebuilt back to it.
 * @param limitMb - allowed growth in megabytes.
 * @param sample - reads resident set size in bytes; injectable for tests.
 * @param stop - tears down the child stages.
 * @returns the sampling interval.
 */
export function startMemoryGuard(
  limitMb: number,
  sample: () => number = () => process.memoryUsage.rss(),
  stop: () => void = () => {},
): NodeJS.Timeout {
  const baselineMb = sample() / (1024 * 1024)
  const timer = setInterval(() => {
    const usedMb = sample() / (1024 * 1024)
    if (usedMb - baselineMb < limitMb) return
    console.error(
      `dev-web: ${usedMb.toFixed(0)} MB is ${String(limitMb)} MB or more above the ${baselineMb.toFixed(0)} MB`
      + ' left by the first build; restarting the client watchers',
    )
    stop()
    process.exit(WATCH_MEMORY_RESTART_CODE)
  }, 5_000)
  timer.unref()
  return timer
}

/**
 * Live watcher processes to terminate when this script is interrupted. Stages
 * register themselves as they start, so the set is complete from the first
 * spawn: an interrupt during a later stage's startup still tears down the
 * earlier ones instead of orphaning them.
 */
const stages: StageHandle[] = []

/**
 * Spawn one watcher stage, inheriting stdio, registering it for teardown, and
 * failing loud if it ever exits: a dead stage leaves the artifact chain silently
 * stale, which reads as "my edit did nothing" — the one failure this script
 * exists to prevent.
 * @param stage - command label used in the exit diagnostic.
 * @param command - executable, resolved from the workspace bin when local.
 * @param args - command arguments.
 * @param local - whether to resolve `command` from the workspace's installed bins.
 */
function spawnStage(stage: string, command: string, args: readonly string[], local: boolean): void {
  const child = execa(command, [...args], {
    cwd: repoRoot,
    stdio: 'inherit',
    preferLocal: local,
    reject: false,
  })
  stages.push({ kill: () => { child.kill() } })
  void child.then((result) => {
    console.error(`dev-web: ${stage} exited (code ${String(result.exitCode)}); the artifact chain is now stale`)
    process.exit(1)
  })
}

/** The only capability this script needs from a live watcher process. */
interface StageHandle {
  readonly kill: () => void
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  const buildEnvironment = devWebBuildEnvironment(repoRoot, process.env)
  for (const name of Object.keys(process.env)) {
    if (name === CLIENT_BUILD_PROFILE_SELECTOR || name.startsWith('TA_CLIENT_')) {
      Reflect.deleteProperty(process.env, name)
    }
  }
  for (const [name, value] of Object.entries(buildEnvironment)) {
    if (name.startsWith('TA_CLIENT_') && value !== undefined) process.env[name] = value
  }

  const pluginDirs = discoverPluginDirs()
  const libraryDirs = discoverLibraryDirs()
  if (pluginDirs.length === 0) {
    console.error('dev-web: no ta.client (platform "web") packages found under packages/')
    process.exit(1)
  }
  if (libraryDirs.length === 0) {
    console.error('dev-web: no client-preset library packages found under packages/ — the compile shell links their lib products, so an empty set means the discovery predicate is stale')
    process.exit(1)
  }

  const args = process.argv.slice(2)
  const pollArg = args.find(a => a === '--poll' || a.startsWith('--poll='))
  const rssArg = args.find(a => a.startsWith('--max-rss='))
  if (args.some(a => a !== pollArg && a !== rssArg)) {
    console.error('dev-web: usage: tsx scripts/dev-web.ts [--poll[=ms]] [--max-rss=<mb>]')
    process.exit(1)
  }
  const pollInterval = pollArg === undefined ? undefined : Number(pollArg.split('=')[1] ?? '500')
  if (pollInterval !== undefined && (!Number.isInteger(pollInterval) || pollInterval <= 0)) {
    console.error(`dev-web: invalid --poll interval "${pollArg ?? ''}"`)
    process.exit(1)
  }
  const rssOverride = rssArg === undefined ? undefined : Number(rssArg.split('=')[1])
  if (rssOverride !== undefined && (!Number.isInteger(rssOverride) || rssOverride <= 0)) {
    console.error(`dev-web: invalid --max-rss "${rssArg ?? ''}"`)
    process.exit(1)
  }

  // Registered before any stage starts: `stages` is read at signal time, so an
  // interrupt during tsdown's initial builds still kills whatever is running.
  const stop = (): void => { for (const stage of stages) stage.kill() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  // tsc has no polling interval flag, so `--poll` selects its fixed-interval
  // watchers rather than an interval. Dropping that translation leaves tsc
  // natively watching on a network mount where inotify never fires: it stops
  // re-emitting lib/types, and the two later stages then rebuild forever from
  // stale input without printing anything.
  spawnStage(`tsc -b ${CLIENT_TYPE_PROGRAM} --watch`, 'tsc', [
    '-b', CLIENT_TYPE_PROGRAM, '--watch', '--preserveWatchOutput',
    ...pollInterval !== undefined
      ? ['--watchFile', 'fixedPollingInterval', '--watchDirectory', 'fixedPollingInterval']
      : [],
  ], true)

  // tsdown's initial builds are awaited before the dist watcher starts so vite's
  // first build reads current lib bundles rather than whatever the last full
  // build left. Its own watch then covers later lib rewrites — those files are
  // in its module graph.
  await watchClientPlugins(repoRoot, [...pluginDirs, ...libraryDirs], pollInterval)
  // Through the shell's own `watch` script rather than vite's API: vite is not a
  // repository-root dependency, and more importantly the vite root is its
  // working directory — `resolve.dedupe` resolves react from that root, so
  // running vite from anywhere but apps/web silently switches which react copy
  // the bundle gets.
  spawnStage('vite build --watch', 'pnpm', ['--filter', SHELL_PACKAGE, 'run', 'watch'], false)

  // A long editing session used to grow until the OS killed the whole loop.
  // Stop before that: the supervisor restarts this watcher with a clean heap.
  // Started after the first build so the guard measures growth from there.
  startMemoryGuard(watchMemoryLimitMb(process.env, rssOverride), undefined, stop)

  console.log(
    `dev-web: watching ${String(pluginDirs.length)} ta.client plugin packages`
    + ` and ${String(libraryDirs.length)} statically linked library packages`
    + (pollInterval !== undefined ? ` (polling ${String(pollInterval)}ms)` : '')
    + `, plus tsc -b ${CLIENT_TYPE_PROGRAM} and the ${SHELL_PACKAGE} dist build:\n  `
    + [...pluginDirs, ...libraryDirs].join('\n  '),
  )
}
