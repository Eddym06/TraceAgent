/**
 * `traceagent dev`: the whole development loop from one command, for a source checkout.
 *
 * Three things run together and stay in step:
 * - the client watchers (`scripts/dev-web.ts`): every plugin and library the browser reads is rebuilt on a source
 *   edit, and the web server notices the new bundles and tells the open page to reload itself;
 * - the web server itself, started from source;
 * - a watcher for the server-side halves of packages: an edit to one rebuilds that package alone (a type emit and
 *   a bundle, a couple of seconds) and restarts the server. The browser's signed cookie outlives a restart, so
 *   the open tab reconnects by itself.
 *
 * A missing first build is made once, because every watcher is incremental over a previous build and none of them
 * bootstraps a missing tree.
 *
 * @module @eddym06/traceagent/dev
 */

import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The flags `dev` reads itself; everything else goes to the web app. */
export interface DevOptions {
  /** Rebuild everything before starting, even if a build exists. */
  readonly rebuild: boolean
  /** Do not build anything first; fail later if a build is missing. */
  readonly skipBuild: boolean
  /** Client watcher memory ceiling, as the `--max-rss=<mb>` flag it came from. */
  readonly maxRss?: string
  /** Arguments for the web app (`--port`, ...). */
  readonly webArgs: readonly string[]
}

/**
 * Split `dev`'s own flags from the arguments meant for the web app.
 * @param args - what followed `traceagent dev`.
 * @returns the options.
 */
export function parseDevArgs(args: readonly string[]): DevOptions {
  const webArgs: string[] = []
  let rebuild = false
  let skipBuild = false
  let maxRss: string | undefined
  for (const arg of args) {
    if (arg === '--rebuild') rebuild = true
    else if (arg === '--no-build') skipBuild = true
    else if (arg.startsWith('--max-rss=')) maxRss = arg
    else webArgs.push(arg)
  }
  return {
    rebuild,
    skipBuild,
    ...(maxRss === undefined ? {} : { maxRss }),
    webArgs,
  }
}

/**
 * Find the checkout this command runs from.
 * @param from - a directory inside it (this file's own).
 * @returns the repository root, or `undefined` outside a source checkout.
 */
export function findRepoRoot(from: string): string | undefined {
  let dir = resolve(from)
  for (;;) {
    if (existsSync(join(dir, 'scripts', 'dev-web.ts')) && existsSync(join(dir, 'tsconfig.client.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/** The package directory (`packages/<group>/<name>`) a changed file belongs to, and where in it the file sits. */
export function packageOfChange(root: string, file: string): { readonly dir: string; readonly inner: string } | undefined {
  const parts = relative(root, file).split(sep)
  if (parts[0] !== 'packages' || parts.length < 4) return undefined
  return { dir: parts.slice(0, 3).join('/'), inner: parts.slice(3).join('/') }
}

/**
 * Whether an edit calls for rebuilding a package's server half: a TypeScript source under `src/`, outside the
 * browser half, which the client watchers already cover.
 * @param inner - the path inside the package.
 * @returns `true` when the server half should be rebuilt.
 */
export function isServerSource(inner: string): boolean {
  if (!/^src\/.+\.(?:ts|mts|json|ya?ml)$/u.test(inner)) return false
  return !inner.startsWith('src/client/')
}

/**
 * Whether a package has a server half this loop rebuilds: its bundle config does not use the browser preset.
 * @param root - repository root.
 * @param dir - package directory, workspace-relative.
 * @returns `true` for a package built for the server.
 */
export function hasServerHalf(root: string, dir: string): boolean {
  const config = join(root, dir, 'tsdown.config.ts')
  return existsSync(config) && !readFileSync(config, 'utf8').includes('tsdown.client.ts')
}

/**
 * Whether the person running the command reads Spanish: `TRACEAGENT_LANG` decides when set, otherwise the usual
 * locale variables, otherwise the system locale.
 * @param env - the process environment.
 * @param system - the system locale, for when no variable says.
 */
export function prefersSpanish(env: NodeJS.ProcessEnv, system: string): boolean {
  const named = env.TRACEAGENT_LANG ?? env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG
  return /^es/iu.test(named !== undefined && named !== '' ? named : system)
}

const spanish = prefersSpanish(process.env, Intl.DateTimeFormat().resolvedOptions().locale)

/** One message in the reader's language. */
const say = (english: string, castellano: string): string => (spanish ? castellano : english)

/**
 * Whether a file really changed after a moment. Windows reports directory events for files nobody wrote, and an
 * unchanged file must not cost a rebuild and a restart.
 * @param file - the file the watcher named.
 * @param since - the moment to compare against, in milliseconds.
 * @param seen - the modification times already acted on, so one save is one rebuild.
 * @returns `true` when the file was written after `since` and this write has not been acted on.
 */
export function editedSince(file: string, since: number, seen: Map<string, number>): boolean {
  let modified: number
  try {
    modified = statSync(file).mtimeMs
  } catch {
    // A file that is gone was deleted or renamed; its package is rebuilt by the edit that follows.
    return false
  }
  if (modified <= since || seen.get(file) === modified) return false
  seen.set(file, modified)
  return true
}

/** Exit code the client watcher uses to ask for a restart with a clean heap. */
const CLIENT_MEMORY_RESTART_CODE = 75

/** How many times one session may restart the client watchers on that signal. */
const CLIENT_RESTART_LIMIT = 3
const children = new Set<ChildProcess>()

function stopTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') {
    // A shell and the processes under it only end together through the tree.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  } else {
    child.kill('SIGTERM')
  }
}

function prefixed(label: string, stream: NodeJS.ReadableStream | null): void {
  let pending = ''
  stream?.on('data', (chunk: Buffer) => {
    pending += chunk.toString('utf8')
    const lines = pending.split(/\r?\n/u)
    pending = lines.pop() ?? ''
    for (const line of lines) if (line !== '') console.log(`[${label}] ${line}`)
  })
  stream?.on('end', () => { if (pending !== '') console.log(`[${label}] ${pending}`) })
}

function run(label: string, command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): ChildProcess {
  const child = spawn(command, [...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    // `pnpm` is a script shim on Windows, which only a shell starts.
    shell: process.platform === 'win32' && command === 'pnpm',
    windowsHide: true,
  })
  children.add(child)
  child.once('exit', () => { children.delete(child) })
  prefixed(label, child.stdout)
  prefixed(label, child.stderr)
  return child
}

function finished(child: ChildProcess): Promise<number> {
  return new Promise((resolveExit) => {
    child.once('exit', (code) => { resolveExit(code ?? 1) })
    child.once('error', () => { resolveExit(1) })
  })
}

/** Build what the watchers expect to find. */
async function firstBuild(root: string, options: DevOptions): Promise<boolean> {
  const built = existsSync(join(root, 'apps', 'web', 'dist', 'index.html'))
    && existsSync(join(root, 'packages', 'client', 'ui-chat', 'lib', 'client.js'))
    && existsSync(join(root, 'packages', 'api', 'workspace-git', 'lib', 'index.js'))
  if (options.skipBuild || (built && !options.rebuild)) return true
  console.log(built
    ? say('[dev] rebuilding everything first (--rebuild)…', '[dev] reconstruyendo todo antes de empezar (--rebuild)…')
    : say('[dev] no build found: building everything once; this takes a while…', '[dev] no hay compilación: se compila todo una vez; tarda un rato…'))
  for (const script of ['build:lib', 'build:web']) {
    if (await finished(run('build', 'pnpm', ['run', script], root)) !== 0) {
      console.error(say(`[dev] pnpm run ${script} failed`, `[dev] falló pnpm run ${script}`))
      return false
    }
  }
  return true
}

/**
 * Run the development loop until interrupted.
 * @param args - what followed `traceagent dev`.
 * @returns the process exit code.
 */
export async function runDev(args: readonly string[]): Promise<number> {
  const options = parseDevArgs(args)
  const root = findRepoRoot(dirname(fileURLToPath(import.meta.url)))
  if (root === undefined) {
    console.error(say(
      'traceagent dev: this command runs from a source checkout of TraceAgent (no scripts/dev-web.ts found above this install)',
      'traceagent dev: este comando se ejecuta desde una copia del código fuente de TraceAgent (no se encontró scripts/dev-web.ts por encima de esta instalación)',
    ))
    return 1
  }
  if (!await firstBuild(root, options)) return 1

  const stopAll = (): void => { for (const child of children) stopTree(child) }
  process.once('SIGINT', () => { stopAll(); process.exit(0) })
  process.once('SIGTERM', () => { stopAll(); process.exit(0) })

  // The browser half: rebuilt on every edit; the web server tells the open page.
  const clientArgs = [
    'exec', 'tsx', 'scripts/dev-web.ts',
    ...(options.maxRss === undefined ? [] : [options.maxRss]),
  ]
  let client = run('client', 'pnpm', clientArgs, root)

  let server: ChildProcess | undefined
  let opened = false
  const startServer = (): void => {
    // The page opens once; a restart reconnects the tab that is already there.
    const flags = opened || options.webArgs.includes('--no-open') ? ['--no-open'] : []
    opened = true
    server = run('server', process.execPath, ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', ...flags, ...options.webArgs], root)
    server.once('exit', () => { server = undefined })
  }
  startServer()

  // The server half: rebuild the one package that changed, then restart.
  const dirty = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let building = false
  const rebuildDirty = async (): Promise<void> => {
    if (building) return
    building = true
    try {
      while (dirty.size > 0) {
        const dirs = [...dirty]
        dirty.clear()
        let ok = true
        for (const dir of dirs) {
          console.log(say(`[dev] ${dir}: rebuilding the server half…`, `[dev] ${dir}: reconstruyendo la parte del servidor…`))
          const emit = await finished(run('build', 'pnpm', ['exec', 'tsc', '-b', `${dir}/tsconfig.json`], root))
          const bundle = emit === 0
            ? await finished(run('build', 'pnpm', ['exec', 'tsdown', '--env.DSH_BUILD_FACE', 'host'], join(root, dir)))
            : emit
          if (bundle !== 0) { console.error(say(`[dev] ${dir}: build failed; keeping the running server`, `[dev] ${dir}: falló la compilación; el servidor en marcha se mantiene`)); ok = false }
        }
        if (ok) {
          console.log(say('[dev] restarting the server…', '[dev] reiniciando el servidor…'))
          if (server !== undefined) {
            const previous = server
            stopTree(previous)
            await finished(previous)
          }
          startServer()
        }
      }
    } finally {
      building = false
    }
  }
  const startedAt = Date.now()
  const handled = new Map<string, number>()
  const watcher = watch(join(root, 'packages'), { recursive: true }, (_event, name) => {
    if (name === null || name.includes('node_modules')) return
    const changed = join(root, 'packages', name)
    const change = packageOfChange(root, changed)
    if (change === undefined || !isServerSource(change.inner) || !hasServerHalf(root, change.dir)) return
    if (!editedSince(changed, startedAt, handled)) return
    console.log(say(`[dev] ${change.dir}: ${change.inner} changed`, `[dev] ${change.dir}: cambió ${change.inner}`))
    dirty.add(change.dir)
    clearTimeout(timer)
    timer = setTimeout(() => { void rebuildDirty() }, 800)
  })

  console.log(say(
    '[dev] watching: browser plugins and libraries (reload on change), server packages (rebuild and restart). Ctrl+C stops everything.',
    '[dev] vigilando: plugins y librerías del navegador (la página se recarga sola) y paquetes del servidor (se reconstruyen y reinician). Ctrl+C detiene todo.',
  ))
  // The loop ends when the client watchers do: they exit on failure, which leaves the artifacts stale.
  // A memory-ceiling exit is the one exception: restart them with a clean heap a few times before giving up.
  let restarts = 0
  let clientCode = await finished(client)
  while (clientCode === CLIENT_MEMORY_RESTART_CODE && restarts < CLIENT_RESTART_LIMIT) {
    restarts += 1
    console.error(say(
      '[dev] the client watchers reached their memory ceiling; restarting them…',
      '[dev] los vigilantes del cliente alcanzaron su tope de memoria; reiniciándolos…',
    ))
    client = run('client', 'pnpm', clientArgs, root)
    clientCode = await finished(client)
  }
  watcher.close()
  stopAll()
  console.error(say('[dev] the client watchers stopped; ending', '[dev] los vigilantes del cliente se detuvieron; terminando'))
  return clientCode === 0 ? 1 : clientCode
}
