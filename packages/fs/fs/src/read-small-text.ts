/**
 * Bounded optional text read for tools that look for a file in several places.
 * @module @eddym06/traceagent-fs/read-small-text
 */

import type { FileSystem } from './index.ts'

/**
 * Read a file as text when it exists, is a regular file, and is no bigger than `maxBytes`.
 * A missing, oversized, or unreadable file, or a folder, gives undefined, so the caller tries its next place.
 * @param fs - the filesystem to read.
 * @param path - the path, relative to `cwd` or absolute.
 * @param options - the folder relative paths start from, the size limit in bytes, and the abort signal.
 * @returns the file's text, or undefined.
 */
export async function readSmallText(
  fs: Pick<FileSystem, 'resolve' | 'stat' | 'readText'>,
  path: string,
  options: { readonly cwd: string; readonly maxBytes: number; readonly signal?: AbortSignal },
): Promise<string | undefined> {
  try {
    const target = await fs.resolve(path, { cwd: options.cwd, ...options.signal === undefined ? {} : { signal: options.signal } })
    const info = await fs.stat(target, options.signal)
    if (info?.type !== 'file' || (info.size !== undefined && info.size > options.maxBytes)) return undefined
    return await fs.readText(target, options.signal)
  } catch {
    // A file that cannot be resolved or read counts as missing.
    return undefined
  }
}
