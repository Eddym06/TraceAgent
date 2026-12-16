/**
 * Shared filesystem path helpers for TraceAgent user data.
 *
 * @module @eddym06/traceagent-home-paths
 */

import { opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Directory name for the default TraceAgent home under the OS home. */
export const TA_HOME_DIR_NAME = '.ta'

/** Stable user-facing display form for the default TraceAgent home. */
export const DEFAULT_TA_HOME_DISPLAY = `~/${TA_HOME_DIR_NAME}`

/** Environment variable that overrides the default TraceAgent home. */
export const LEGACY_DSH_HOME_ENV = 'DSH_HOME'

/** Preferred spelling of the override; it wins over {@link LEGACY_DSH_HOME_ENV} when both are set. */
export const TA_HOME_ENV = 'TA_HOME'

/**
 * Resolve legacy DSH_* variables once into the preferred TA_* names.
 * @param env - environment variables to read.
 */
export function resolveTaEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  for (const [legacyName, value] of Object.entries(env)) {
    if (!legacyName.startsWith('DSH_') || value === undefined) continue
    const preferredName = `TA_${legacyName.slice('DSH_'.length)}`
    if (env[preferredName] === undefined) env[preferredName] = value
  }
}

/**
 * Give a native filesystem watcher one canonical spelling of a path, even
 * when its final components do not exist yet. The deepest existing ancestor
 * is resolved through {@link realpath}; when a suffix is missing, that
 * ancestor is also proved to be an enumerable directory before the suffix is
 * restored. This prevents Windows from treating a regular-file ancestor as
 * ordinary absence, and prevents short-name aliases from being mixed with
 * long paths emitted by the native watcher backend.
 * @param path - Watch target or root, resolved against the current directory.
 * @returns the target with its existing ancestor canonicalized.
 * @throws when ancestor traversal encounters an error other than absence, or
 * the existing ancestor of a missing suffix is not an enumerable directory.
 */
export async function canonicalizeWatchPath(path: string): Promise<string> {
  let current = resolve(path)
  const missing: string[] = []
  while (true) {
    try {
      const canonical = await realpath(current)
      if (missing.length > 0) {
        // A Windows file-as-parent probe reports ENOENT. Opening the resolved
        // ancestor preserves the cross-platform directory requirement.
        const directory = await opendir(canonical)
        await directory.close()
      }
      return join(canonical, ...missing.reverse())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      /* v8 ignore next -- a filesystem root exists, so traversal resolves before this guard */
      if (parent === current) throw error
      missing.push(basename(current))
      current = parent
    }
  }
}

/**
 * Resolve the default TraceAgent home using Node's platform path rules.
 * @returns the absolute default harness home path.
 */
export function defaultTaHome(): string {
  return join(homedir(), TA_HOME_DIR_NAME)
}

/**
 * Expand supported tilde prefixes against the operating-system home.
 * @param path - configured path that may begin with `~`, `~/`, or `~\`.
 * @returns the expanded path, or the original value when no supported prefix is present.
 */
export function expandHomePath(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

/**
 * Resolve the single-root TraceAgent home.
 *
 * Precedence, highest first: an explicit configured path, `$TA_HOME`, `$TA_HOME`, then
 * `~/.ta`. The harness keeps all user data under one root. An empty or
 * whitespace-only `$TA_HOME` is treated as unset, so a blank override never
 * resolves the home to the current working directory.
 * @param configured - explicit harness-home override, which has highest precedence.
 * @param env - environment mapping used to read `TA_HOME`.
 * @returns the normalized absolute harness home path.
 */
export function resolveTaHome(configured?: string, env: Record<string, string | undefined> = process.env): string {
  const fromEnv = [env[TA_HOME_ENV], env[LEGACY_DSH_HOME_ENV]].find(value => value !== undefined && value.trim().length > 0)
  const selected = configured ?? (fromEnv !== undefined && fromEnv.trim().length > 0 ? fromEnv : defaultTaHome())
  return resolve(expandHomePath(selected))
}

/**
 * Join path segments onto the resolved TraceAgent home.
 * @param segments - path segments appended to the Harness home; an empty list returns the home itself.
 * @returns the normalized absolute joined path.
 */
export function taHomePath(...segments: string[]): string {
  return join(resolveTaHome(), ...segments)
}

/**
 * Join path segments onto the resolved Harness home's `cache` directory without creating it; no arguments returns the directory itself.
 * @param optionsOrSegment - explicit home override, or the first path segment; omission uses the default home resolution.
 * @param segments - additional path segments after the first child, if any.
 * @returns the normalized absolute cache path.
 */
export function taCachePath(optionsOrSegment: { taHome?: string } | string = {}, ...segments: string[]): string {
  if (typeof optionsOrSegment === 'string') return taHomePath('cache', optionsOrSegment, ...segments)
  return join(resolveTaHome(optionsOrSegment.taHome), 'cache', ...segments)
}

/**
 * Describe a resolved harness home symbolically for user-facing display.
 *
 * It never returns an absolute machine path: the default home is labelled
 * `~/.ta`, and any configured home is labelled `$TA_HOME`.
 * @param resolvedHome - the absolute path returned by {@link resolveTaHome}.
 * @returns `~/.ta` for the default home, otherwise `$TA_HOME`.
 */
export function taHomeDisplay(resolvedHome: string): string {
  return resolvedHome === resolve(defaultTaHome()) ? DEFAULT_TA_HOME_DISPLAY : `$${TA_HOME_ENV}`
}
