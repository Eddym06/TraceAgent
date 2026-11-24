/**
 * Comparison key for workspace-relative paths. A file tool types a path, the
 * watcher reports it as stored, and the default filesystems of Windows and
 * macOS do not distinguish case, so both spellings must meet at one key.
 * @module @eddym06/traceagent-session-checkpoint-policy/path-key
 */

/** Whether the default filesystem of this platform ignores case. */
export const FILESYSTEM_IGNORES_CASE: boolean = ['win32', 'darwin'].includes(process.platform)

/**
 * Normalize a path for comparison.
 * @param path - workspace-relative path with `/` separators.
 * @param ignoreCase - fold case; defaults to the platform's filesystem behavior.
 * @returns the key: Unicode-normalized (NFC) and case-folded when `ignoreCase` is set.
 */
export function pathKey(path: string, ignoreCase: boolean = FILESYSTEM_IGNORES_CASE): string {
  const normalized = path.normalize('NFC')
  return ignoreCase ? normalized.toLowerCase() : normalized
}
