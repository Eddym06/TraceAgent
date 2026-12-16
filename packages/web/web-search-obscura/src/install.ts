/**
 * Locate, download, verify, and unpack the pinned Obscura release. The archive's SHA-256 is
 * checked against a digest compiled into this package BEFORE anything is extracted or run;
 * a mismatch deletes the download and throws. Extraction is Node-only (PowerShell
 * `Expand-Archive` for the Windows zip, `tar` for the unix tarballs) into a scratch
 * directory that is renamed into place only when complete.
 * @module @eddym06/traceagent-web-search-obscura/install
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { arch, platform } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { WebError } from '@eddym06/traceagent-web'

/** The Obscura release this package is pinned to. */
export const OBSCURA_VERSION = '0.2.4'

/** Where release assets are served from. Overridable only through {@link ReleaseSpec.baseUrl} (tests). */
export const OBSCURA_RELEASE_BASE_URL = `https://github.com/h4ckf0r0day/obscura/releases/download/v${OBSCURA_VERSION}`

/** One downloadable asset and its pinned digest. */
export interface ReleaseAsset {
  readonly name: string
  /** Lowercase hex SHA-256 of the archive. */
  readonly sha256: string
  readonly kind: 'zip' | 'tar.gz'
}

/** A pinned release: version, origin, and one asset per `<os>-<arch>` key. */
export interface ReleaseSpec {
  readonly version: string
  readonly baseUrl: string
  readonly assets: Readonly<Record<string, ReleaseAsset>>
}

/** Digests copied from the v0.2.4 GitHub release metadata (re-verified against the API on 2026-10-06). */
export const OBSCURA_RELEASE: ReleaseSpec = {
  version: OBSCURA_VERSION,
  baseUrl: OBSCURA_RELEASE_BASE_URL,
  assets: {
    'win32-x64': { name: 'obscura-x86_64-windows.zip', sha256: '8e5428bf8c101f1439c53a9dcb52d7d09bb22599206b49f6420028d93d01189b', kind: 'zip' },
    'linux-x64': { name: 'obscura-x86_64-linux.tar.gz', sha256: '757e7b597ba5cdd53af9fc701e0a9b80f0a8d788f545d4f82ec9ad32db77f000', kind: 'tar.gz' },
    'linux-arm64': { name: 'obscura-aarch64-linux.tar.gz', sha256: 'd9ba3719c2442a227567d7664b5505b38ab68236f3f5388884eee2e27f55db28', kind: 'tar.gz' },
    'darwin-x64': { name: 'obscura-x86_64-macos.tar.gz', sha256: '91b1b5e1f581e7572bdffd289195ad112cd5cf33069019e892b251c099bef015', kind: 'tar.gz' },
    'darwin-arm64': { name: 'obscura-aarch64-macos.tar.gz', sha256: '456210fe48e77324a064477fe450452a58709940a50e71678ae6638a3e5095ec', kind: 'tar.gz' },
  },
}

/**
 * File name of the executable inside the unpacked release.
 * @param os - operating-system facts to apply.
 * @returns the executable file name.
 */
export function executableName(os: string = platform()): string {
  return os === 'win32' ? 'obscura.exe' : 'obscura'
}

/**
 * The asset key for this machine, e.g. `win32-x64`.
 * @param os - operating-system facts to apply.
 * @param cpu - processor architecture.
 * @returns the asset key for this machine.
 */
export function platformKey(os: string = platform(), cpu: string = arch()): string {
  return `${os}-${cpu}`
}

/**
 * Install directory for one version under the harness home: `<home>/bin/obscura/<version>`.
 * @param home - TraceAgent home directory.
 * @param version - version to compare.
 * @returns the install directory for this version.
 */
export function versionDir(home: string, version: string): string {
  return join(home, 'bin', 'obscura', version)
}

/** Progress reported while a binary is being prepared. */
export type InstallProgress = 'downloading' | 'verifying' | 'extracting'

/** Inputs for {@link ensureObscura}. */
export interface EnsureOptions {
  /** Harness home (`~/.ta` or `$TA_HOME`); the binary lives under `bin/obscura/<version>/`. */
  readonly home: string
  /** Pinned release table; defaults to the compiled-in one. */
  readonly release?: ReleaseSpec
  /** Explicit executable path; wins over the install directory when it exists. */
  readonly configuredPath?: string
  readonly signal?: AbortSignal
  /** Never download: only a configured path or an existing verified install qualifies. */
  readonly noDownload?: boolean
  readonly onProgress?: (stage: InstallProgress) => void
  /** Test seam: override the platform key. */
  readonly key?: string
}

/** Result of {@link ensureObscura}. */
export interface EnsuredBinary {
  readonly path: string
  readonly version: string
  readonly source: 'configured' | 'installed' | 'downloaded'
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Resolve a usable Obscura executable: the configured path, then the pinned install
 * directory, otherwise download + verify + extract the pinned asset for this machine.
 * @param options - home, release table, and cancellation.
 * @returns the executable's absolute path and where it came from.
 * @throws {@link WebError} `WEB_PROVIDER_ERROR` when the platform is unsupported, the download
 * fails, the digest mismatches, or extraction yields no executable.
 */
export async function ensureObscura(options: EnsureOptions): Promise<EnsuredBinary> {
  const release = options.release ?? OBSCURA_RELEASE
  if (options.configuredPath !== undefined && options.configuredPath.length > 0) {
    if (await exists(options.configuredPath)) {
      return { path: options.configuredPath, version: 'configured', source: 'configured' }
    }
    throw new WebError(`configured Obscura path does not exist: ${options.configuredPath}`, 'WEB_PROVIDER_ERROR')
  }
  const dir = versionDir(options.home, release.version)
  const installed = await installedExecutable(dir)
  if (installed !== undefined) return { path: installed, version: release.version, source: 'installed' }
  if (options.noDownload === true) {
    throw new WebError('Obscura is not installed and automatic download is disabled', 'WEB_PROVIDER_ERROR')
  }
  const key = options.key ?? platformKey()
  const asset = release.assets[key]
  if (asset === undefined) {
    throw new WebError(`no pinned Obscura build for ${key}; set the plugin's executable path to your own build`, 'WEB_PROVIDER_ERROR')
  }
  const scratch = `${dir}.partial-${randomBytes(4).toString('hex')}`
  await mkdir(scratch, { recursive: true })
  try {
    const archive = join(scratch, asset.name)
    options.onProgress?.('downloading')
    const digest = await download(`${release.baseUrl}/${asset.name}`, archive, options.signal)
    options.onProgress?.('verifying')
    if (digest !== asset.sha256.toLowerCase()) {
      await rm(archive, { force: true })
      throw new WebError(
        `Obscura download failed SHA-256 verification (expected ${asset.sha256}, got ${digest}); nothing was extracted`,
        'WEB_PROVIDER_ERROR',
      )
    }
    options.onProgress?.('extracting')
    const unpacked = join(scratch, 'unpacked')
    await mkdir(unpacked, { recursive: true })
    await extract(archive, unpacked, asset.kind)
    const found = await findFile(unpacked, executableName())
    if (found === undefined) {
      throw new WebError(`the verified archive did not contain ${executableName()}`, 'WEB_PROVIDER_ERROR')
    }
    await rm(dir, { recursive: true, force: true })
    await mkdir(join(dir, '..'), { recursive: true })
    await rename(unpacked, dir)
    const exe = join(dir, relativeFrom(unpacked, found))
    if (process.platform !== 'win32') await chmod(exe, 0o755)
    await writeFile(join(dir, '.verified'), JSON.stringify({ asset: asset.name, sha256: asset.sha256, exe: relativeFrom(unpacked, found) }), 'utf8')
    return { path: exe, version: release.version, source: 'downloaded' }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The executable recorded by a completed install, or undefined when the directory is absent or incomplete. */
async function installedExecutable(dir: string): Promise<string | undefined> {
  try {
    const marker = JSON.parse(await readFile(join(dir, '.verified'), 'utf8')) as { exe?: unknown }
    if (typeof marker.exe !== 'string') return undefined
    const path = join(dir, marker.exe)
    return await exists(path) ? path : undefined
  } catch {
    return undefined
  }
}

function relativeFrom(root: string, file: string): string {
  return file.slice(root.length + 1)
}

/** Stream a URL to disk while hashing; returns the lowercase hex SHA-256. Redirects are followed by fetch. */
async function download(url: string, to: string, signal: AbortSignal | undefined): Promise<string> {
  const response = await fetch(url, { redirect: 'follow', ...signal === undefined ? {} : { signal } })
  if (!response.ok || response.body === null) {
    throw new WebError(`Obscura download failed: HTTP ${String(response.status)} from ${url}`, 'WEB_PROVIDER_ERROR')
  }
  const hash = createHash('sha256')
  const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>)
  body.on('data', (chunk: Buffer) => { hash.update(chunk) })
  await pipeline(body, createWriteStream(to))
  return hash.digest('hex')
}

function run(command: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, ...env === undefined ? {} : { env } })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new WebError(`${command} exited with ${String(code)}: ${stderr.trim().slice(0, 400)}`, 'WEB_PROVIDER_ERROR'))
    })
  })
}

async function extract(archive: string, into: string, kind: ReleaseAsset['kind']): Promise<void> {
  if (kind === 'zip') {
    // Paths are passed as argv entries into a single-quoted PowerShell literal; quotes are doubled.
    // Expand-Archive reports many failures as non-terminating errors, after which
    // `-Command` still exits 0 and leaves an empty folder. Stop on the first error so
    // the caller sees PowerShell's own reason instead of a missing executable.
    const q = (value: string): string => `'${value.replaceAll("'", "''")}'`
    // Started from PowerShell 7, the child inherits a PSModulePath that loads
    // PowerShell 7's Archive module into Windows PowerShell, where its
    // Expand-Archive fails ("Cannot find an overload for ExtractToDirectory").
    // Without the variable, Windows PowerShell rebuilds its own default path.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'))
    await run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath ${q(archive)} -DestinationPath ${q(into)} -Force`,
    ], env)
    return
  }
  await run('tar', ['-xzf', archive, '-C', into])
}

async function findFile(root: string, name: string): Promise<string | undefined> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = join(root, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (entry.isDirectory()) {
      const nested = await findFile(full, name)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}
